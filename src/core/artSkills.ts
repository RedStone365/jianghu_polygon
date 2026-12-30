/**
 * 武学套路执行器
 *
 * 数据全在 SchoolsAndArtsConfig.ts，这里只负责把「招式数据」翻译成：
 * 冷却 / 真气扣除 / 伤害与状态结算 / 位移 / 程序化特效（沿用 PR #1 的 SDF 笔触池）。
 * 纯 ARPG 判定：没有虚招/架招克制。
 */
import * as THREE from "three";
import type { Game } from "./game";
import type { Enemy, HitOpts } from "./combat";
import { clamp, inRect, inSector, pointToSegmentDist, rand, TAU } from "./mathx";
import { createStroke } from "./effects";
import { T } from "./skills";
import {
  artCdLeft, artCdMul, artCritBonus, artDmgMul, artForSlot, artKey, artLevelOf, artQiCost, artStatusMul,
  reduceArtCds, setArtCd,
} from "./arts";
import { gameStore } from "./items";
import { rpgStore } from "./rpg";
import { JUNZITANG_CD_CUT, JUNZITANG_SWAP_MUL, activeInternal } from "./InternalArtsConfig";
import {
  activeMoves, basicMove, ultimateMove,
  type ArtDef, type ArtMove, type HitShape,
} from "./SchoolsAndArtsConfig";

/* =======================================================================
 *  通用工具
 * ===================================================================== */
const groundY = (game: Game, x: number, z: number): number =>
  game.scenes?.groundAt ? game.scenes.groundAt(x, z) : 0;

const enemyY = (game: Game, e: Enemy): number =>
  groundY(game, e.pos.x, e.pos.z) + (e.y ?? 0);

const facingDir = (facing: number) => new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing));

interface HitFlags {
  allowControl: boolean;
  knockDir: THREE.Vector3;
  pullTo?: THREE.Vector3;
  colorOverride?: number;
  /** 额外倍率（对浮空/流血增伤等） */
  extraMul?: number;
  /** 套路 9 重：暴击率额外加成 */
  artCrit?: number;
  /** 套路 6 重：状态持续 / 削韧倍率 */
  statusMul?: number;
}

/* ---------------- 单次伤害结算 ---------------- */
function applyDamage(game: Game, move: ArtMove, e: Enemy, mult: number, snowMul: number, flags: HitFlags): void {
  const p = game.player;
  const st = e.status;
  const venom = (p.artVenomT ?? 0) > 0;
  let dmg = T(game, mult * snowMul);
  if (flags.extraMul && flags.extraMul !== 1) dmg *= flags.extraMul;
  if (move.bonusVsBleed && st?.has?.("BLEED")) dmg *= move.bonusVsBleed;
  if (move.bonusVsAir && st?.airborne) dmg *= move.bonusVsAir;
  if (move.bonusVsControl && (st?.has?.("STUN") || st?.has?.("PULL") || st?.has?.("KNOCKUP"))) {
    dmg *= move.bonusVsControl;
  }

  // 引爆流血：额外伤害在命中后结算，并清除流血
  const bleeding = Boolean(st?.has?.("BLEED"));
  const detonate = move.detonateBleed && bleeding ? T(game, move.detonateBleed * snowMul) * (flags.extraMul ?? 1) : 0;

  // 淬毒（千蛛万毒）：所有攻击附加流血；暴击率加成在 game.rollCrit 里结算
  const moveBleed =
    move.bleed && (move.bleedChance === undefined || Math.random() < move.bleedChance) ? move.bleed : undefined;
  const bleed = moveBleed ?? (venom ? 1 : undefined);
  const critBonus = (venom ? p.artVenomCrit ?? 0.2 : 0) + (flags.artCrit ?? 0);
  const crit = move.forceCrit || (game.rollCrit ? game.rollCrit(e, critBonus) : false);
  const sm = flags.statusMul ?? 1;

  game.enemies.damage(e, dmg, {
    crit,
    knock: move.knock ?? 3,
    knockDir: flags.knockDir,
    stun: flags.allowControl ? move.stun : undefined,
    knockup: flags.allowControl ? move.knockup : undefined,
    slow: move.slow,
    bleed,
    armorBreak: move.armorBreak,
    poise: move.poise,
    // 6 重：状态持续 +20%、削韧 +20%；降龙心法需要知道是否「重击/击飞技」
    statusMul: sm !== 1 ? sm : undefined,
    heavy: Boolean(move.knockup) || (move.poise ?? 0) >= 30,
    pull: flags.pullTo && move.pull ? { to: flags.pullTo, force: move.pull } : undefined,
    color: flags.colorOverride ?? move.color,
    shake: move.shake,
    hitstop: move.hitstop,
  });

  // 命中回气（三环套月）
  if (move.qiOnHit && p.qi !== undefined) {
    p.qi = Math.min(p.maxQi ?? p.qi + move.qiOnHit, p.qi + move.qiOnHit);
  }

  if (detonate > 0 && e.state !== "dead") {
    if (st?.fx) delete (st.fx as Record<string, unknown>).BLEED;
    if (e.bleedStacks !== undefined) e.bleedStacks = 0;
    const hp = e.pos.clone().setY(enemyY(game, e) + 1.25);
    game.effects?.ring?.(hp, 0.5, 2.8, 0xff4a6a, 0.5);
    game.effects?.spark?.(hp, 18, 0xff4a6a, 9, 0.8, 1.4);
    game.effects?.cross?.(hp, flags.knockDir.x * Math.PI, 0xffe0e6, 1.5);
    game.enemies.damage(e, detonate, {
      crit: false,
      knock: Math.max(6, move.knock ?? 6),
      knockDir: flags.knockDir,
      color: 0xff4a6a,
      shake: 0.35,
      hitstop: 0.05,
    });
  }
}

/* ---------------- 形状命中 ---------------- */
function inShape(e: Enemy, shape: HitShape, ox: number, oz: number, dx: number, dz: number): boolean {
  if (shape.kind === "circle") {
    const off = shape.offset ?? 0;
    const cx = ox + dx * off, cz = oz + dz * off;
    return Math.hypot(e.pos.x - cx, e.pos.z - cz) <= shape.range + e.radius;
  }
  if (shape.kind === "rect") {
    return inRect(e.pos.x, e.pos.z, ox, oz, dx, dz, shape.range, shape.width ?? 0.6, e.radius);
  }
  return inSector(e.pos.x, e.pos.z, ox, oz, dx, dz, shape.range, shape.arc ?? 1.6, e.radius);
}

function hitByShape(
  game: Game, move: ArtMove, origin: THREE.Vector3, facing: number, shape: HitShape,
  o: {
    snowMul: number; allowControl: boolean; pullTo?: THREE.Vector3; extraMul?: number; once?: Set<Enemy>;
    artCrit?: number; statusMul?: number;
  }
): Enemy[] {
  const dx = Math.sin(facing), dz = Math.cos(facing);
  const cx = origin.x + dx * (shape.offset ?? 0), cz = origin.z + dz * (shape.offset ?? 0);
  const out: Enemy[] = [];
  for (const e of game.enemies.alive()) {
    if (o.once?.has(e)) continue;
    if (!inShape(e, shape, origin.x, origin.z, dx, dz)) continue;
    o.once?.add(e);
    let dir: THREE.Vector3;
    if (shape.kind === "circle") {
      dir = new THREE.Vector3(e.pos.x - cx, 0, e.pos.z - cz);
      if (dir.lengthSq() < 1e-4) dir.set(dx, 0, dz);
      dir.normalize();
    } else {
      dir = new THREE.Vector3(dx, 0, dz);
    }
    applyDamage(game, move, e, move.mult, o.snowMul, {
      allowControl: o.allowControl, knockDir: dir, pullTo: o.pullTo, extraMul: o.extraMul,
      artCrit: o.artCrit, statusMul: o.statusMul,
    });
    out.push(e);
  }
  return out;
}

function hitSegment(
  game: Game, move: ArtMove, a: THREE.Vector3, b: THREE.Vector3, halfWidth: number,
  snowMul: number, facing: number, mods?: { artCrit?: number; statusMul?: number }
): number {
  const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
  if (dir.lengthSq() < 1e-6) dir.copy(facingDir(facing));
  dir.normalize();
  let n = 0;
  for (const e of game.enemies.alive()) {
    if (pointToSegmentDist(e.pos, a, b) <= halfWidth + e.radius) {
      applyDamage(game, move, e, move.mult, snowMul, {
        allowControl: true, knockDir: dir, artCrit: mods?.artCrit, statusMul: mods?.statusMul,
      });
      n++;
    }
  }
  return n;
}

/* =======================================================================
 *  程序化特效（沿用 SDF 笔触池）
 * ===================================================================== */
function fxSector(game: Game, move: ArtMove, origin: THREE.Vector3, facing: number, hitIdx: number): void {
  const fx = game.effects;
  if (!fx) return;
  const s = move.shape;
  const color = move.color, accent = move.accent ?? 0xffffff;
  const alt = hitIdx % 2 === 0 ? 1 : -1;
  const ult = move.kind === "ultimate";
  const dur = ult ? 0.46 : 0.3;
  const dx = Math.sin(facing), dz = Math.cos(facing);
  const oy = origin.y ?? 0;
  const light = !ult && (move.hits ?? 1) > 2;
  const heavy = !light || hitIdx === 0;

  fx.sweep(origin, facing + alt * 0.1, s.range, s.arc ?? 1.6, color, dur, 0.2 * alt);
  if (heavy) {
    fx.sweep(origin, facing - alt * 0.06, s.range * 0.88, (s.arc ?? 1.6) * 0.86, accent, dur * 0.85, -0.15 * alt);
    fx.ring(origin, 0.25, Math.min(2.0, s.range * 0.42), color, 0.26);
  }

  const tip = new THREE.Vector3(origin.x + dx * s.range * 0.62, oy + 1.05, origin.z + dz * s.range * 0.62);
  if (move.style === "claw" || move.style === "dagger") {
    fx.cross(tip, facing, accent, move.style === "dagger" ? 0.9 : 1.15);
    if (move.style === "claw" && heavy && (ult || move.mult >= 1.6)) {
      // 三道并行爪痕
      for (let k = -1; k <= 1; k++) {
        const off = k * 0.32;
        const a = new THREE.Vector3(
          origin.x + dx * s.range * 0.18 + dz * off, oy + 1.05,
          origin.z + dz * s.range * 0.18 - dx * off
        );
        const b = new THREE.Vector3(
          origin.x + dx * s.range * 0.96 + dz * off, oy + 1.05 + k * 0.14,
          origin.z + dz * s.range * 0.96 - dx * off
        );
        fx.slashLine(a, b, k === 0 ? accent : color, dur * 0.9);
      }
    }
  } else if ((move.style === "lotus" || move.style === "taiji" || move.style === "ice") && heavy) {
    fx.seal(origin, Math.min(3.0, s.range * 0.62), accent, ult ? 0.6 : 0.4);
  } else if ((move.style === "bamboo" || move.style === "staff") && heavy && (ult || (s.arc ?? 0) > 2.4)) {
    fx.ring(origin, 0.3, s.range * 0.8, accent, 0.36);
  }
  if (ult) fx.spark(tip, 18, color, 8, 0.7, 1.4);
}

function fxCircle(game: Game, move: ArtMove, center: THREE.Vector3, facing: number, hitIdx: number): void {
  const fx = game.effects;
  if (!fx) return;
  const s = move.shape;
  const color = move.color, accent = move.accent ?? 0xffffff;
  const ult = move.kind === "ultimate";
  const dur = ult ? 0.48 : 0.36;
  const oy = center.y ?? 0;
  const light = !ult && (move.hits ?? 1) > 2;
  const heavy = !light || hitIdx === 0;

  fx.ring(center, 0.35, s.range, color, ult ? 0.58 : 0.4);
  if (heavy) {
    const turns = ult ? 3 : 2;
    for (let k = 0; k < turns; k++) {
      fx.sweep(center, facing + k * (TAU / turns) + hitIdx * 0.4, s.range, TAU * 0.78, k % 2 ? accent : color, dur, 0.14 + k * 0.1);
    }
    if (move.style === "taiji" || move.style === "lotus" || move.style === "ice" || ult) {
      fx.seal(center, s.range * (ult ? 0.95 : 0.7), accent, ult ? 0.65 : 0.42);
    }
    fx.spark(center.clone().setY(oy + 1.0), ult ? 26 : 10, color, ult ? 9 : 6, 0.8, 1.2);
  }
  if (move.style === "petal") {
    fx.spark(center.clone().setY(oy + 1.0), 16, 0xffc0d8, 5, 1.4, 1.0, 6);
    if (heavy) fx.ring(center, 0.4, s.range * 0.8, 0xffd6e6, 0.5);
  }
  if (move.style === "wind") {
    // 腿风：两道交错回旋的青白气弧
    for (let k = 0; k < 2; k++) {
      fx.sweep(center, facing + k * Math.PI + hitIdx * 0.5, s.range * 0.92, 2.6, k % 2 ? accent : color, dur * 0.9, k % 2 ? -0.18 : 0.18);
    }
  }
}

function fxRect(game: Game, move: ArtMove, origin: THREE.Vector3, facing: number): void {
  const fx = game.effects;
  if (!fx) return;
  const s = move.shape;
  const color = move.color, accent = move.accent ?? 0xffffff;
  const ult = move.kind === "ultimate";
  const dur = ult ? 0.42 : 0.28;
  const dx = Math.sin(facing), dz = Math.cos(facing);
  const oy = origin.y ?? 0;
  const a = new THREE.Vector3(origin.x + dx * 0.3, oy + 1.0, origin.z + dz * 0.3);
  const b = new THREE.Vector3(origin.x + dx * s.range, oy + 1.0, origin.z + dz * s.range);
  fx.slashLine(a, b, color, dur);
  fx.sweep(origin, facing, s.range, 0.18, accent, dur * 0.8, (move.hits ?? 1) > 1 ? 0.12 : 0);
  fx.spark(b, ult ? 16 : 7, color, 6, 0.5, 1.1);
  if (move.style === "claw" || move.style === "lotus" || ult) {
    fx.cross(new THREE.Vector3(origin.x + dx * s.range * 0.7, oy + 1.0, origin.z + dz * s.range * 0.7), facing, accent, ult ? 1.5 : 1.0);
  }
}

/** 通用命中点特效（按形状分派） */
function emitStrikeFx(game: Game, move: ArtMove, origin: THREE.Vector3, facing: number, hitIdx: number): void {
  const s = move.shape;
  if (s.kind === "rect") fxRect(game, move, origin, facing);
  else if (s.kind === "circle") fxCircle(game, move, origin, facing, hitIdx);
  else fxSector(game, move, origin, facing, hitIdx);
}

/** 范围重击（砸地 / 近身 360 / 延迟爆发） */
function fxBurst(game: Game, move: ArtMove, center: THREE.Vector3, facing: number, big: boolean): void {
  const fx = game.effects;
  if (!fx) return;
  const s = move.shape;
  const color = move.color, accent = move.accent ?? 0xffffff;
  const oy = center.y ?? 0;
  fx.fracture(center, s.range * 1.08, color);
  fx.ring(center, 0.4, s.range, color, 0.55);
  if (big) fx.ring(center, 0.5, s.range * 1.25, accent, 0.78, 0.06);
  fx.sweep(center, facing, s.range, 2.4, color, 0.42, 0.2);
  fx.sweep(center, facing + Math.PI, s.range * 0.9, 2.2, accent, 0.36, -0.16);
  fx.seal(center, s.range * 0.9, accent, 0.58);
  fx.spark(center.clone().setY(oy + 0.4), 22, color, 9, 1.0, 1.4);
  if (move.style === "lotus") {
    // 多朵金色莲花气波
    for (const [ox, oz] of [[0.55, 0.2], [-0.5, 0.3], [0.1, -0.55]] as const) {
      fx.seal(new THREE.Vector3(center.x + ox * s.range * 0.6, center.y, center.z + oz * s.range * 0.6), s.range * 0.36, 0xffe08a, 0.62);
    }
  }
}

function fxField(game: Game, move: ArtMove, origin: THREE.Vector3, facing: number, idx: number, total: number): void {
  const fx = game.effects;
  if (!fx) return;
  const s = move.shape;
  const color = move.color, accent = move.accent ?? 0xffffff;
  const oy = origin.y ?? 0;
  const ang = facing + idx * (TAU / Math.max(3, total));

  if (move.style === "ice") {
    // 剑雨：三道自天而降的细剑
    for (let k = 0; k < 3; k++) {
      const a = rand(0, TAU), r = Math.sqrt(Math.random()) * s.range;
      const x = origin.x + Math.cos(a) * r, z = origin.z + Math.sin(a) * r;
      const gy = groundY(game, x, z);
      fx.slashLine(new THREE.Vector3(x, gy + 6.5, z), new THREE.Vector3(x, gy + 0.1, z), k === 0 ? accent : color, 0.26);
    }
    fx.ring(origin, 0.4, s.range, color, 0.42);
    fx.sweep(origin, ang, s.range, 2.2, accent, 0.3, 0.1);
  } else if (move.style === "bamboo") {
    fx.ring(origin, 0.5, s.range, color, 0.4);
    fx.sweep(origin, ang, s.range, 2.4, color, 0.32, 0.14);
    fx.sweep(origin, ang + Math.PI, s.range * 0.92, 2.3, accent, 0.3, -0.12);
    fx.spark(origin.clone().setY(oy + 1.1), 10, color, 6, 0.8, 1.1);
  } else if (move.style === "staff") {
    fx.ring(origin, 0.4, s.range, color, 0.38);
    fx.sweep(origin, ang, s.range, TAU * 0.8, color, 0.3, 0.16);
    fx.sweep(origin, ang + 1.6, s.range * 0.82, TAU * 0.7, accent, 0.28, -0.12);
    fx.spark(origin.clone().setY(oy + 1.0), 8, accent, 6, 0.6, 1.0);
  } else if (move.style === "taiji") {
    fx.ring(origin, 0.5, s.range, color, 0.45);
    fx.sweep(origin, ang, s.range, TAU * 0.8, color, 0.38, 0.18);
    fx.seal(origin, s.range * 0.55, accent, 0.4);
  } else if (move.style === "dart") {
    // 暗器雨：自上方坠落的细针 + 落点涟漪
    for (let k = 0; k < 4; k++) {
      const a = facing + idx * 1.7 + k * (TAU / 4);
      const r = (0.3 + 0.18 * k) * s.range * 0.8;
      const x = origin.x + Math.cos(a) * r, z = origin.z + Math.sin(a) * r;
      const gy = groundY(game, x, z);
      fx.slashLine(new THREE.Vector3(x, gy + 4.6, z), new THREE.Vector3(x, gy + 0.1, z), k % 2 ? color : accent, 0.22);
    }
    fx.ring(origin, 0.3, s.range, color, 0.34);
    fx.seal(origin, s.range * 0.55, accent, 0.4);
    fx.spark(origin.clone().setY(oy + 0.6), 8, accent, 5, 0.5, 1.0);
  } else {
    fx.ring(origin, 0.4, s.range, color, 0.4);
    fx.seal(origin, s.range * (0.45 + 0.12 * (idx % 2)), accent, 0.45);
    fx.sweep(origin, ang, s.range * 0.9, 2.6, color, 0.3, 0.1);
  }
}

/** 护体气罩：随玩家移动的半透明低模块 + 光环 */
function showAura(game: Game, dur: number, color: number, radius: number): void {
  if (!game.scene || !game.movers) return;
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.22, wireframe: true,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.frustumCulled = false;
  const ringGeo = new THREE.TorusGeometry(radius * 0.92, 0.055, 5, 24);
  const ringMat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.frustumCulled = false;
  const group = new THREE.Group();
  group.add(dome, ring);
  game.scene.add(group);
  let t = 0;
  game.movers.push({
    obj: group,
    dispose: () => {
      group.removeFromParent();
      geo.dispose();
      mat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
    update: (dt) => {
      t += dt;
      const p = game.player;
      group.position.set(p.pos.x, groundY(game, p.pos.x, p.pos.z) + 1.15, p.pos.z);
      group.rotation.y += dt * 0.9;
      const k = Math.min(1, t / Math.max(0.1, dur));
      mat.opacity = 0.2 * (1 - k * 0.55);
      ringMat.opacity = 0.55 * (1 - k);
      return t < dur;
    },
  });
}

/* =======================================================================
 *  位移小工具
 * ===================================================================== */
function clampToPlay(game: Game, p: THREE.Vector3): void {
  const limit = game.scenes?.playRadius ?? 999;
  const r = Math.hypot(p.x, p.z);
  if (r > limit) {
    p.x *= limit / r;
    p.z *= limit / r;
  }
  p.y = groundY(game, p.x, p.z);
}

function dashMover(game: Game, from: THREE.Vector3, to: THREE.Vector3, dur: number, color: number, facing: number): void {
  const p = game.player;
  let t = 0;
  game.movers?.push({
    obj: p.rig?.root ?? p,
    update: (dt) => {
      t += dt;
      const k = Math.min(1, t / Math.max(0.02, dur));
      p.pos.lerpVectors(from, to, k);
      clampToPlay(game, p.pos);
      if (Math.random() < 0.7) game.effects?.afterimage?.(p.pos.clone(), facing, color, 0.32);
      return k < 1;
    },
  });
}

function pickTarget(game: Game, maxDist = 9): Enemy | null {
  if (game.nearestEnemy) {
    const t = game.nearestEnemy(game.aimPoint, maxDist);
    if (t) return t;
  }
  let best: Enemy | null = null;
  let bd = maxDist;
  for (const e of game.enemies.alive()) {
    const d = Math.hypot(e.pos.x - game.aimPoint.x, e.pos.z - game.aimPoint.z);
    if (d < bd) {
      bd = d;
      best = e;
    }
  }
  return best;
}

/* =======================================================================
 *  招式执行
 * ===================================================================== */
function performMove(game: Game, art: ArtDef, move: ArtMove, opts: { isBasic: boolean; fastMul?: number; side?: number }): void {
  const p = game.player;
  const facing = p.facing;
  const fast = opts.fastMul ?? 1;
  const damaging = move.pattern !== "buff";
  const snow = damaging ? game.consumeSnowStrike?.() ?? false : false;
  // 套路重数（1~9 重）：伤害倍率折进 snowMul（乘区与 T() 同口径），状态/暴击加成通过 mods 传递
  const lv = artLevelOf(art.id);
  const artCrit = artCritBonus(lv);
  const statusMul = artStatusMul(lv);
  const mods = { artCrit, statusMul };
  const snowMul = (snow ? p.snowDmg ?? 1 : 1) * artDmgMul(lv);

  const hits = Math.max(1, move.hits ?? 1);
  const interval = move.interval ?? 0.1;
  const windup = 0.07;
  // 起手时长：按形态估算，保证连招节奏与动作一致
  let total = 0.3;
  if (move.pattern === "strike") total = 0.3 + (hits - 1) * interval;
  else if (move.pattern === "field") total = 0.28 + hits * interval;
  else if (move.pattern === "leap") total = (move.dashDur ?? 0.42) + 0.34;
  else if (move.pattern === "dash") total = (move.dashDur ?? 0.14) + 0.32;
  else if (move.pattern === "blink") total = 0.42;
  else if (move.pattern === "pull") total = 0.46;
  else if (move.pattern === "wave") total = 0.52;
  else if (move.pattern === "buff") total = 0.5 + (move.delay ?? 0);
  else if (move.pattern === "delayed") total = (move.delay ?? 0.55) + 0.45;
  else if (move.pattern === "feint") total = 0.52;
  else if (move.pattern === "swords") total = (move.delay ?? 0.45) + hits * interval + 0.32;
  else if (move.pattern === "shoot") total = 0.28 + (hits - 1) * interval + (move.dashDur ?? 0);
  const dur = Math.max(0.28, total * fast);
  const impact = Math.min(dur * 0.45, 0.1 + (move.pattern === "leap" || move.pattern === "delayed" ? (move.delay ?? move.dashDur ?? 0.4) : 0));
  p.startAnim?.(move.anim, dur, opts.side ?? 1, impact);
  if (move.anim !== "cast" && move.anim !== "shoot") {
    game.trailTimer = Math.max(game.trailTimer ?? 0, dur * 0.55);
  }

  const doStrikeHit = (hitIdx: number, last: boolean) => {
    if (p.dead) return;
    const origin = p.pos.clone();
    const allowControl = !move.endControl || last;
    emitStrikeFx(game, move, origin, facing, hitIdx);
    hitByShape(game, move, origin, facing, move.shape, { snowMul, allowControl, ...mods });
    if (move.style === "petal" && hitIdx > 0) {
      game.effects?.spark?.(origin.clone().addScaledVector(facingDir(facing), 1.4).setY((origin.y ?? 0) + 1.1), 8, 0xffc0d8, 5, 1.2, 1.0, 6);
    }
  };

  switch (move.pattern) {
    /* ---------------- 原地 / 多段 ---------------- */
    case "strike": {
      for (let i = 0; i < hits; i++) {
        const last = i === hits - 1;
        game.scheduler.after(windup + i * interval, () => doStrikeHit(i, last));
      }
      break;
    }

    /* ---------------- 持续气场（跟随自身/身前） ---------------- */
    case "field": {
      // atAim：落点在准星指向的地面区域（夹到 aimRange 内），整段气场固定在落点
      let center: THREE.Vector3 | null = null;
      if (move.atAim) {
        const aim = game.aimPoint ? game.aimPoint.clone() : p.pos.clone().addScaledVector(facingDir(facing), 4);
        const delta = aim.clone().sub(p.pos).setY(0);
        const maxD = move.aimRange ?? 5.5;
        if (delta.length() > maxD) delta.setLength(maxD);
        center = p.pos.clone().add(delta);
        center.y = groundY(game, center.x, center.z);
        game.effects?.seal?.(center, move.shape.range, move.accent ?? move.color, 0.55);
        game.effects?.ring?.(center, 0.4, move.shape.range, move.color, 0.45);
      }
      for (let i = 0; i < hits; i++) {
        game.scheduler.after(windup + i * interval, () => {
          if (p.dead) return;
          const origin = center ? center.clone() : p.pos.clone();
          origin.y = groundY(game, origin.x, origin.z);
          const shape = center ? { ...move.shape, offset: 0 } : move.shape;
          fxField(game, move, origin, facing, i, hits);
          const pullTo = move.pull ? origin.clone() : undefined;
          hitByShape(game, move, origin, facing, shape, { snowMul, allowControl: true, pullTo, ...mods });
        });
      }
      break;
    }

    /* ---------------- 轻功跃击 ---------------- */
    case "leap": {
      const target = game.aimPoint ? game.aimPoint.clone() : p.pos.clone().addScaledVector(facingDir(facing), 4);
      const delta = target.clone().sub(p.pos).setY(0);
      const maxD = move.dash ?? 5;
      if (delta.length() > maxD) delta.setLength(maxD);
      const dest = p.pos.clone().add(delta);
      dest.y = groundY(game, dest.x, dest.z);
      clampToPlay(game, dest);
      const leapDur = move.dashDur ?? 0.42;
      p.leapTo?.(dest, 3.2, leapDur);
      game.effects?.ring?.(p.pos, 0.3, 1.8, move.color, 0.35);
      game.scheduler.after(leapDur, () => {
        if (p.dead) return;
        p.pos.copy(dest);
        p.pos.y = groundY(game, dest.x, dest.z);
        fxBurst(game, move, dest, facing, move.kind === "ultimate");
        hitByShape(game, move, dest, facing, { ...move.shape, kind: "circle", offset: 0 }, { snowMul, allowControl: true, ...mods });
        if (move.shake) game.screenShake?.(move.shake);
        game.audio?.ultimate?.(move.kind === "ultimate" ? "blast" : "slash");
      });
      break;
    }

    /* ---------------- 位移突进 / 后撤 ---------------- */
    case "dash": {
      const dir = facingDir(facing);
      const dist = move.dash ?? 3.2;
      const sign = move.dashMode === "back" ? -1 : 1;
      const from = p.pos.clone();
      const dest = from.clone().addScaledVector(dir, sign * dist);
      clampToPlay(game, dest);
      const dashDur = move.dashDur ?? 0.12;
      p.invuln = Math.max(p.invuln ?? 0, dashDur + 0.08);
      game.effects?.afterimage?.(from.clone(), facing, move.color, 0.4);
      game.effects?.slashLine?.(
        new THREE.Vector3(from.x, (from.y ?? 0) + 0.95, from.z),
        new THREE.Vector3(dest.x, (dest.y ?? 0) + 0.95, dest.z),
        move.color, 0.28
      );
      dashMover(game, from, dest, dashDur, move.color, facing);

      const hitAt = move.hitAt ?? "dest";
      if (hitAt === "path") {
        const a = from.clone();
        const b = dest.clone().addScaledVector(dir, 0.8);
        game.scheduler.after(0.06, () => {
          if (p.dead) return;
          hitSegment(game, move, a, b, move.shape.width ?? 0.8, snowMul, facing, mods);
          fxRect(game, { ...move, shape: { kind: "rect", range: Math.hypot(b.x - a.x, b.z - a.z), width: move.shape.width ?? 0.8 } }, a, facing);
        });
      } else if (hitAt === "origin") {
        const center = from.clone();
        center.y = groundY(game, center.x, center.z);
        game.scheduler.after(0.05, () => {
          if (p.dead) return;
          fxCircle(game, move, center, facing, 0);
          hitByShape(game, move, center, facing, { ...move.shape, kind: "circle", offset: 0 }, { snowMul, allowControl: true, ...mods });
        });
      } else {
        game.scheduler.after(dashDur + 0.02, () => {
          if (p.dead) return;
          const o = dest.clone();
          o.y = groundY(game, dest.x, dest.z);
          emitStrikeFx(game, move, o, facing, 0);
          hitByShape(game, move, o, facing, move.shape, { snowMul, allowControl: true, ...mods });
        });
      }
      game.audio?.slash?.(0.9, 1.5);
      break;
    }

    /* ---------------- 瞬移打击 ---------------- */
    case "blink": {
      const mode = move.dashMode ?? "forward";
      const from = p.pos.clone();
      const target = mode === "forward" ? null : pickTarget(game, 9);
      let dest: THREE.Vector3;
      let face = facing;
      if (mode === "behind" && target) {
        const bd = move.dash ?? 1.2;
        dest = new THREE.Vector3(
          target.pos.x - Math.sin(target.yaw) * bd, 0,
          target.pos.z - Math.cos(target.yaw) * bd
        );
        face = Math.atan2(target.pos.x - dest.x, target.pos.z - dest.z);
      } else if (mode === "side" && target) {
        const sd = move.dash ?? 1.4;
        const side = (Math.random() < 0.5 ? 1 : -1) * sd;
        dest = new THREE.Vector3(
          target.pos.x + Math.cos(target.yaw) * side, 0,
          target.pos.z - Math.sin(target.yaw) * side
        );
        face = Math.atan2(target.pos.x - dest.x, target.pos.z - dest.z);
      } else {
        dest = from.clone().addScaledVector(facingDir(facing), move.dash ?? 4);
      }
      clampToPlay(game, dest);
      game.effects?.afterimage?.(from.clone(), facing, move.color, 0.45);
      game.effects?.slashLine?.(
        new THREE.Vector3(from.x, (from.y ?? 0) + 1.0, from.z),
        new THREE.Vector3(dest.x, (dest.y ?? 0) + 1.0, dest.z),
        move.accent ?? move.color, 0.26
      );
      game.effects?.ring?.(from, 0.3, 1.5, move.color, 0.3);
      p.pos.copy(dest);
      p.pos.y = groundY(game, dest.x, dest.z);
      p.facing = face;
      game.effects?.afterimage?.(dest.clone(), face, move.color, 0.42);
      p.invuln = Math.max(p.invuln ?? 0, 0.2);
      game.scheduler.after(0.04, () => {
        if (p.dead) return;
        const o = p.pos.clone();
        emitStrikeFx(game, move, o, face, 0);
        hitByShape(game, move, o, face, move.shape, { snowMul, allowControl: true, ...mods });
        if (move.forceCrit) game.screenShake?.(0.22);
      });
      game.audio?.slash?.(1.0, 1.6);
      break;
    }

    /* ---------------- 拉扯 ---------------- */
    case "pull": {
      const dir = facingDir(facing);
      if (move.shape.kind === "circle") {
        // 天罗地网：以自身为圆心的多道锁链齐发
        game.effects?.ring?.(p.pos, 0.5, move.shape.range, move.color, 0.5);
        game.effects?.seal?.(p.pos, Math.max(2.6, move.shape.range * 0.45), move.accent ?? move.color, 0.6);
        for (let k = 0; k < 6; k++) {
          const a = facing + k * (TAU / 6);
          game.effects?.sweep?.(p.pos, a, move.shape.range * 0.9, 0.24, k % 2 ? move.accent ?? move.color : move.color, 0.34, 0.1);
        }
      } else {
        game.effects?.seal?.(p.pos, 2.2, move.accent ?? move.color, 0.55);
      }
      if (move.kind === "ultimate") game.screenShake?.(move.shake ?? 0.35);
      game.scheduler.after(0.08, () => {
        if (p.dead) return;
        const origin = p.pos.clone();
        const to = origin.clone().addScaledVector(dir, 2.2);
        const dx = Math.sin(facing), dz = Math.cos(facing);
        // 金色爪影：命中的敌人各牵一道金线
        for (const e of game.enemies.alive()) {
          if (!inShape(e, move.shape, origin.x, origin.z, dx, dz)) continue;
          const ep = new THREE.Vector3(e.pos.x, enemyY(game, e) + 1.15, e.pos.z);
          const pp = new THREE.Vector3(origin.x, (origin.y ?? 0) + 1.15, origin.z);
          game.effects?.slashLine?.(ep, pp, move.color, 0.34);
          game.effects?.slashLine?.(
            new THREE.Vector3(ep.x - dx * 0.5 + dz * 0.3, ep.y + 0.25, ep.z - dz * 0.5 - dx * 0.3),
            new THREE.Vector3(pp.x, pp.y + 0.25, pp.z),
            move.accent ?? 0xffffff, 0.3
          );
          game.effects?.cross?.(ep, facing, move.accent ?? move.color, 1.25);
        }
        hitByShape(game, move, origin, facing, move.shape, { snowMul, allowControl: true, pullTo: to, ...mods });
      });
      game.audio?.slash?.(1.1, 1.0);
      break;
    }

    /* ---------------- 剑气波 ---------------- */
    case "wave": {
      const radius = move.shape.range;
      const travel = move.travel ?? 15;
      const color = move.color, accent = move.accent ?? 0xffffff;
      const dir = facingDir(facing);
      const center = p.pos.clone();
      center.y = groundY(game, center.x, center.z) + 1.05;
      const strokeMesh = createStroke(Math.PI * 0.92, color);
      strokeMesh.rotation.y = facing;
      strokeMesh.scale.setScalar(radius);
      strokeMesh.position.copy(center).addScaledVector(dir, radius * 0.4);
      game.scene?.add(strokeMesh);
      game.effects?.seal?.(p.pos, radius * 0.9, accent, 0.55);
      game.effects?.ring?.(p.pos, 0.5, radius * 1.5, color, 0.45);
      game.effects?.sweep?.(p.pos, facing, radius * 1.25, 2.0, accent, 0.36, 0.1);
      game.effects?.spark?.(center.clone(), 18, color, 7, 0.5, 1.3);
      const once = new Set<Enemy>();
      let travelled = 0;
      game.movers?.push({
        obj: strokeMesh,
        dispose: () => {
          strokeMesh.removeFromParent();
          strokeMesh.material.dispose();
        },
        update: (dt) => {
          const step = 22 * dt;
          centreAdd(center, dir, step);
          travelled += step;
          strokeMesh.position.copy(center).addScaledVector(dir, -radius * 0.42);
          strokeMesh.position.y = groundY(game, center.x, center.z) + 1.05;
          strokeMesh.material.uniforms.age.value = clamp(travelled / travel, 0, 1);
          for (const e of game.enemies.alive()) {
            if (once.has(e)) continue;
            if (Math.hypot(e.pos.x - center.x, e.pos.z - center.z) > radius + e.radius) continue;
            once.add(e);
            applyDamage(game, move, e, move.mult, snowMul, {
              allowControl: true, knockDir: dir, artCrit: mods.artCrit, statusMul: mods.statusMul,
            });
            game.effects?.ring?.(e.pos.clone().setY(enemyY(game, e) + 1.0), 0.3, 2.0, color, 0.35);
          }
          if (Math.random() < dt * 40) game.effects?.spark?.(center.clone(), 2, accent, 4, 0.4, 0.9);
          return travelled < travel;
        },
      });
      break;
    }

    /* ---------------- 飞镖齐射 / 袖箭 ---------------- */
    case "shoot": {
      const shots = Math.max(1, move.hits ?? 1);
      const gap = move.interval ?? 0.05;
      const spread = move.spread ?? 0.1;
      const speed = move.speed ?? 36;
      let startDelay = windup;
      if (move.dash && move.dashMode === "back") {
        const from = p.pos.clone();
        const dest = from.clone().addScaledVector(facingDir(facing), -move.dash);
        clampToPlay(game, dest);
        p.invuln = Math.max(p.invuln ?? 0, (move.dashDur ?? 0.16) + 0.06);
        game.effects?.afterimage?.(from.clone(), facing, move.color, 0.36);
        dashMover(game, from, dest, move.dashDur ?? 0.16, move.color, facing);
        startDelay += 0.1;
      }
      if (move.whirl) game.screenShake?.(0.2);
      for (let i = 0; i < shots; i++) {
        game.scheduler.after(startDelay + i * gap, () => {
          if (p.dead) return;
          const ang = facing + (i - (shots - 1) / 2) * spread;
          const dir = facingDir(ang);
          const from = p.pos.clone().addScaledVector(dir, 0.55);
          from.y = groundY(game, p.pos.x, p.pos.z) + 1.15;
          const dmg = T(game, move.mult * snowMul);
          const extra: HitOpts = { knock: move.knock ?? 3, knockDir: dir, color: move.color };
          if (move.stun) extra.stun = move.stun;
          if (move.knockup) extra.knockup = move.knockup;
          if (move.slow) extra.slow = move.slow;
          if (move.bleed && (move.bleedChance === undefined || Math.random() < move.bleedChance)) extra.bleed = move.bleed;
          else if ((p.artVenomT ?? 0) > 0) extra.bleed = 1; // 淬毒：飞镖同样附加流血
          if (move.armorBreak) extra.armorBreak = move.armorBreak;
          if (move.poise) extra.poise = move.poise;
          if (move.forceCrit) extra.forceCrit = true;
          if (statusMul !== 1) extra.statusMul = statusMul; // 6 重：状态持续 +20%
          // 命中回调：火花 + 滞留旋风镖的多段切割
          const onHit = (e: Enemy) => {
            game.effects?.spark?.(e.pos.clone().setY(enemyY(game, e) + 1.1), 5, move.accent ?? move.color, 5, 0.6, 0.9);
            if (!move.whirl) return;
            const cutGap = move.interval ?? 0.11;
            for (let k = 1; k <= move.whirl; k++) {
              game.scheduler.after(k * cutGap, () => {
                if (p.dead || e.state === "dead") return;
                const c = e.pos.clone();
                c.y = groundY(game, c.x, c.z);
                const cut: HitShape = { kind: "circle", range: 2.4, offset: 0 };
                game.effects?.ring?.(c, 0.3, 2.4, move.color, 0.3);
                game.effects?.sweep?.(c, facing + k * 1.15, 2.4, 3.8, move.accent ?? move.color, 0.24, k % 2 ? 0.16 : -0.16);
                game.effects?.cross?.(c.clone().setY((c.y ?? 0) + 1.15), facing + k * 0.6, move.accent ?? move.color, 1.25);
                hitByShape(game, move, c, facing, cut, { snowMul, allowControl: true, ...mods });
              });
            }
          };
          const proj = game.projectiles?.spawnShuriken(from, dir, speed, dmg, onHit, extra, artCrit);
          if (proj && move.pierce) proj.pierce = Math.max(proj.pierce ?? 0, move.pierce);
          game.effects?.ring?.(new THREE.Vector3(p.pos.x, (p.pos.y ?? 0) + 1.05, p.pos.z), 0.12, move.whirl ? 1.3 : 0.75, move.color, 0.2);
          game.effects?.spark?.(from, move.whirl ? 10 : 4, move.accent ?? move.color, move.whirl ? 6 : 4, 0.3, 0.8);
        });
      }
      game.audio?.slash?.(0.6, 1.9);
      break;
    }

    /* ---------------- 自身增益 ---------------- */
    case "buff": {
      const center = p.pos.clone();
      center.y = groundY(game, center.x, center.z);
      const accent = move.accent ?? 0xffffff;
      const applyBuff = () => {
        if (p.dead) return;
        if (move.shove) {
          const r = move.shape.range;
          const dx = Math.sin(facing), dz = Math.cos(facing);
          for (const e of game.enemies.alive()) {
            const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
            if (d > r + e.radius) continue;
            const away = new THREE.Vector3(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
            if (away.lengthSq() < 1e-4) away.set(dx, 0, dz);
            away.normalize();
            const k = (e.boss ? 0.18 : e.elite ? 0.55 : 1) * move.shove;
            e.vel?.addScaledVector(away, k);
            game.effects?.spark?.(e.pos.clone().setY(enemyY(game, e) + 1.1), 6, move.color, 5, 0.8);
          }
          game.effects?.ring?.(center, 0.6, r, move.color, 0.45);
          game.effects?.sweep?.(center, facing, r, TAU * 0.85, accent, 0.4);
        }
        if (move.healPct) {
          const amt = (p.maxHp ?? 240) * move.healPct;
          if (p.heal) p.heal(amt, center);
          else if (p.hp !== undefined) p.hp = Math.min(p.maxHp ?? 240, p.hp + amt);
        }
        if (move.cleanse) {
          p.status?.clear?.();
          game.effects?.ring?.(center, 0.5, 2.6, 0xbfefff, 0.5);
          game.showDamage?.(center.clone().setY(2.0), "净 化", "qi");
        }
        if (move.guard) {
          p.artGuardT = Math.max(p.artGuardT ?? 0, move.guard.dur);
          p.artGuardDr = move.guard.dr;
          // 「韧性」按减伤同口径同时记一份，便于 HUD 与后续扩展读取
          p.artPoiseT = Math.max(p.artPoiseT ?? 0, move.guard.dur);
          showAura(game, move.guard.dur, move.color, Math.max(1.3, move.shape.range));
        }
        if (move.atkBuff) {
          p.artAtkT = Math.max(p.artAtkT ?? 0, move.atkBuff.dur);
          p.artAtkMul = move.atkBuff.mul;
          p.refreshStats?.();
          showAura(game, Math.min(2.2, move.atkBuff.dur), 0xffc76a, 1.4);
        }
        if (move.envenom) {
          // 淬毒（千蛛万毒）：所有攻击附加流血 + 暴击率提升
          p.artVenomT = Math.max(p.artVenomT ?? 0, move.envenom.dur);
          p.artVenomCrit = move.envenom.crit;
          showAura(game, Math.min(2.4, move.envenom.dur), 0x7fe07a, 1.35);
          game.effects?.ring?.(center, 0.4, 2.2, 0x7fe07a, 0.5);
          game.effects?.spark?.(center.clone().setY((center.y ?? 0) + 1.1), 12, 0x9dff8a, 5, 0.9, 1.1);
        }
        game.effects?.seal?.(center, Math.max(1.8, move.shape.range * 0.9), accent, 0.7);
        game.effects?.ring?.(center, 0.4, Math.max(2.0, move.shape.range), move.color, 0.55);
        game.effects?.spark?.(center.clone().setY((center.y ?? 0) + 1.0), 16, move.color, 5, 1.2, 1.2);
        game.showDamage?.(center.clone().setY(2.0), move.name, "chain");
      };
      if (move.delay && move.delay > 0) {
        // 运功起手（叫花睡梦）：脚下先起气旋，运功完成再结算回血与增攻
        game.effects?.ring?.(center, 0.4, move.shape.range, move.color, move.delay + 0.15);
        game.effects?.sweep?.(center, facing, move.shape.range, TAU * 0.8, move.color, move.delay + 0.15, 0.12);
        game.scheduler.after(move.delay, applyBuff);
      } else {
        applyBuff();
      }
      break;
    }

    /* ---------------- 延迟爆发 ---------------- */
    case "delayed": {
      const center = p.pos.clone();
      center.y = groundY(game, center.x, center.z);
      const delay = move.delay ?? 0.55;
      const color = move.color, accent = move.accent ?? 0xffffff;
      game.effects?.seal?.(center, move.shape.range, accent, delay + 0.3);
      game.effects?.seal?.(center, move.shape.range * 0.62, color, delay + 0.3);
      game.effects?.ring?.(center, 0.6, move.shape.range, color, 0.6);
      game.scheduler.after(delay, () => {
        if (p.dead) return;
        fxBurst(game, move, center, facing, true);
        game.effects?.ring?.(center, 0.3, move.shape.range * 1.45, accent, 0.85, 0.08);
        // 冲天气柱感：自下而上的几道金白气浪
        for (let k = 0; k < 4; k++) {
          const a = facing + k * (TAU / 4);
          const edge = new THREE.Vector3(center.x + Math.cos(a) * move.shape.range * 0.55, center.y, center.z + Math.sin(a) * move.shape.range * 0.55);
          game.effects?.slashLine?.(edge.clone().setY(center.y + 0.1), edge.clone().setY(center.y + 5.2), k % 2 ? accent : color, 0.4);
        }
        hitByShape(game, move, center, facing, { ...move.shape, kind: "circle", offset: 0 }, { snowMul, allowControl: true, ...mods });
        game.screenShake?.(move.shake ?? 0.9);
        game.audio?.ultimate?.("blast");
      });
      break;
    }

    /* ---------------- 后撤再突刺 ---------------- */
    case "feint": {
      const dir = facingDir(facing);
      const start = p.pos.clone();
      const back = start.clone().addScaledVector(dir, -2.4);
      clampToPlay(game, back);
      // 后撤（瞬步 + 残影）
      p.pos.copy(back);
      game.effects?.afterimage?.(start.clone(), facing, move.color, 0.42);
      game.effects?.slashLine?.(
        new THREE.Vector3(start.x, (start.y ?? 0) + 0.95, start.z),
        new THREE.Vector3(back.x, (back.y ?? 0) + 0.95, back.z),
        move.accent ?? move.color, 0.24
      );
      const end = back.clone().addScaledVector(dir, move.dash ?? 5.4);
      clampToPlay(game, end);
      game.scheduler.after(0.16, () => {
        if (p.dead) return;
        const from = p.pos.clone();
        dashMover(game, from, end, 0.1, move.color, facing);
        game.effects?.slashLine?.(
          new THREE.Vector3(from.x, (from.y ?? 0) + 1.0, from.z),
          new THREE.Vector3(end.x, (end.y ?? 0) + 1.0, end.z),
          move.accent ?? move.color, 0.32
        );
        game.effects?.sweep?.(from, facing, Math.hypot(end.x - from.x, end.z - from.z), 0.22, move.color, 0.26);
        hitSegment(game, move, from, end, move.shape.width ?? 0.85, snowMul, facing, mods);
        game.screenShake?.(0.2);
      });
      break;
    }

    /* ---------------- 飞剑环绕齐射 ---------------- */
    case "swords": {
      const color = move.color, accent = move.accent ?? 0xffffff;
      const delay = move.delay ?? 0.45;
      const swords: THREE.Mesh[] = [];
      let group: THREE.Group | null = null;
      if (game.scene) {
        group = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(accent).multiplyScalar(1.5),
          transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
        });
        const geo = new THREE.OctahedronGeometry(1, 0);
        for (let i = 0; i < 7; i++) {
          const blade = new THREE.Mesh(geo, mat);
          blade.frustumCulled = false;
          swords.push(blade);
          group.add(blade);
        }
        game.scene.add(group);
      }
      const center = p.pos.clone();
      const totalT = delay + 0.4;
      let orbitT = 0;
      game.movers?.push({
        obj: group ?? p.rig?.root ?? p,
        dispose: () => {
          group?.removeFromParent();
          if (group) {
            const m = (swords[0]?.material as THREE.Material | undefined);
            swords[0]?.geometry.dispose();
            m?.dispose();
          }
        },
        update: (dt) => {
          orbitT += dt;
          const p2 = game.player;
          const gy = groundY(game, p2.pos.x, p2.pos.z);
          const fade = orbitT > delay ? Math.max(0, 1 - (orbitT - delay) / 0.38) : 1;
          if (group) {
            group.position.set(p2.pos.x, gy + 1.15, p2.pos.z);
            group.rotation.y += dt * 5.2;
          }
          for (let i = 0; i < swords.length; i++) {
            const a = (i / swords.length) * TAU + orbitT * 6;
            const r = 1.7 + Math.sin(orbitT * 4 + i) * 0.18;
            swords[i].position.set(Math.cos(a) * r, Math.sin(orbitT * 3 + i) * 0.32, Math.sin(a) * r);
            swords[i].rotation.set(0.4, -a, 0.2);
            swords[i].scale.set(0.1, 0.62 * fade, 0.1);
          }
          return orbitT < totalT;
        },
      });
      game.effects?.seal?.(center, 2.2, accent, delay + 0.3);

      const dx = Math.sin(facing), dz = Math.cos(facing);
      for (let i = 0; i < hits; i++) {
        const last = i === hits - 1;
        game.scheduler.after(delay + i * interval, () => {
          if (p.dead) return;
          const origin = p.pos.clone();
          const oy = groundY(game, origin.x, origin.z);
          // 三柄飞剑齐射的轨迹
          for (let k = 0; k < 3; k++) {
            const spread = (k - 1) * 0.28;
            const ang = facing + spread;
            const ex = origin.x + Math.sin(ang) * move.shape.range;
            const ez = origin.z + Math.cos(ang) * move.shape.range;
            game.effects?.slashLine?.(
              new THREE.Vector3(origin.x, oy + 1.15, origin.z),
              new THREE.Vector3(ex, groundY(game, ex, ez) + 1.0, ez),
              k === 1 ? accent : color, 0.3
            );
          }
          game.effects?.sweep?.(origin, facing + (i % 2 ? 0.12 : -0.12), move.shape.range, move.shape.arc ?? 0.95, color, 0.34, i % 2 ? -0.14 : 0.18);
          game.effects?.seal?.(origin, 2.6, accent, 0.4);
          game.effects?.spark?.(new THREE.Vector3(origin.x + dx * 4.2, oy + 1.0, origin.z + dz * 4.2), 14, color, 8, 0.6, 1.2);
          hitByShape(game, move, origin, facing, move.shape, { snowMul, allowControl: true, ...mods });
          void last;
        });
      }
      game.audio?.slash?.(1.4, 0.9);
      break;
    }
  }
}

/** 让 wave 的 vector 原地推进（避免每帧 new） */
function centreAdd(v: THREE.Vector3, d: THREE.Vector3, step: number): void {
  v.x += d.x * step;
  v.z += d.z * step;
}

/* =======================================================================
 *  对外接口
 * ===================================================================== */

/** 明玉功：连携 / 换兵式触发时，本次伤害额外 +20%，并缩短全部招式冷却 1 秒 */
function withJunzitang(game: Game, mul: number): number {
  const ia = activeInternal(rpgStore.getState());
  if (ia?.def.id !== "internal_junzitang") return mul;
  reduceArtCds(game, JUNZITANG_CD_CUT);
  game.toast?.("明玉功 · 换兵式");
  return mul * JUNZITANG_SWAP_MUL;
}

/**
 * 普攻入口：当前兵器有生效套路时接管普攻。
 * @returns null 表示没有生效套路（调用方继续跑兵器普攻）；0 表示被套路接管但当前不能出手；>0 为本次普攻冷却
 */
export function castArtBasic(game: Game): number | null {
  const p = game.player;
  const art = artForSlot((p.activeSlot ?? 0) as 0 | 1, game.weaponId);
  if (!art) return null;
  const move = basicMove(art);
  if (!move) return null;
  if (p.dead || p.anim === "thrust" || p.anim === "slam") return 0;
  // 与兵器普攻同一套起手：转向 → 连携判定 → 踏雪窗口
  p.facing = game.aimAngle;
  const chain = game.combo?.onAttack(game, false);
  if (chain?.chained) game.applyChainMul(withJunzitang(game, (chain.mul ?? 1) + (chain.stacks ?? 0) * 0.08));
  game.comboTimer = 1.2;
  game.armSnow?.();
  // 连挥左右交替（延续近战手感）
  const side = game.comboSide ?? 1;
  game.comboSide = -side;
  performMove(game, art, move, { isBasic: true, fastMul: chain?.fast ?? 1, side });
  return move.cd * artCdMul(artLevelOf(art.id));
}

/**
 * 套路招式（中间招式 slot = 0..5，对应 Q/E/G/X/Z/V；"ultimate" 为收尾/镇派大招，对应 RMB）
 * @returns false 表示当前兵器没有生效套路（调用方回落到兵器绝学）；true 表示已由套路处理（含冷却/真气不足）
 */
export function castArtSlot(game: Game, slot: "ultimate" | number): boolean {
  const p = game.player;
  const art = artForSlot((p.activeSlot ?? 0) as 0 | 1, game.weaponId);
  if (!art) return false;
  if (p.dead) return true;
  const move = slot === "ultimate" ? ultimateMove(art) : activeMoves(art)[slot];
  if (!move) return false;
  if (p.status && p.status.canAct === false) return true;
  const key = artKey(art, move);
  const left = artCdLeft(game, key);
  if (left > 0) {
    game.toast?.(`${move.name} 调息中 ${left.toFixed(1)}s`);
    return true;
  }
  const lv = artLevelOf(art.id);
  const qiCost = artQiCost(move.qi, lv); // 3 重起真气消耗 -15%
  if ((p.qi ?? 0) < qiCost) {
    game.toast?.("真气不足");
    return true;
  }
  p.qi -= qiCost;
  setArtCd(game, key, move.cd * artCdMul(lv)); // 每重冷却 -2%（最多 -16%）
  p.facing = game.aimAngle ?? p.facing;

  // 换兵窗口内出招同样触发连携（大招按绝学口径，连携倍率更高）
  const isUlt = slot === "ultimate";
  const chain = game.combo?.onAttack(game, isUlt);
  if (chain?.chained) game.applyChainMul(withJunzitang(game, (chain.mul ?? 1) + (chain.stacks ?? 0) * 0.08));

  if (isUlt) {
    p.invuln = Math.max(p.invuln ?? 0, 0.32);
    game.showBanner?.(`${art.name} · ${move.name}`);
    game.toast?.(`${art.name} · ${move.name}`);
    game.audio?.ultimate?.(move.style === "taiji" || move.style === "claw" || move.style === "lotus" ? "blast" : "slash");
  } else {
    p.invuln = Math.max(p.invuln ?? 0, 0.1);
    game.audio?.slash?.(1.0, 1.1);
  }
  performMove(game, art, move, { isBasic: false });
  return true;
}

/** 收尾/镇派大招（RMB） */
export function castArtUltimate(game: Game): boolean {
  return castArtSlot(game, "ultimate");
}

/** 当前生效套路（供 UI / 调试） */
export function currentArtDef(weaponId: Parameters<typeof artForSlot>[1]): ArtDef | null {
  const slot = (gameStore.getState().active ?? 0) as 0 | 1;
  return artForSlot(slot, weaponId);
}
