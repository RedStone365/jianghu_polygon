import * as THREE from "three";
import type { Game } from "./game";
import { WEAPONS, type WeaponId } from "./palette";
import { clamp, inRect, inSector, isBehind, pointToSegmentDist, rand, TAU } from "./mathx";
import type { Enemy } from "./combat";
import { createStroke } from "./effects";
import { activeWeapon, gameStore } from "./items";

/** 单次伤害 = (兵器基础 × 强化 × 招式倍率 × 词缀加成) + 力量固定攻击 */
export const T = (game: Game, mul: number) => {
  const st = game.player.stats;
  const base = WEAPONS[game.weaponId].dmg * game.weaponAtkMul;
  return (base * mul * (1 + st.atkMul) + st.flatAtk * mul) * game.dmgMul * rand(0.94, 1.06);
};

const arcOf = (game: Game) => 1 + game.player.stats.area;
/** 全局近战射程系数（+20%），再叠加「山崩 / 长驱」词缀 */
const RANGE_BASE = 1.2;
const rangeOf = (game: Game) =>
  RANGE_BASE * (1 + (game.player.stats.area + game.player.stats.range) * 0.6);

/* =======================================================================
 *  通用命中工具
 * ===================================================================== */
interface HitExtra {
  knock?: number;
  lift?: number;
  bleed?: number;
  stun?: number;
  knockup?: number;
  armorBreak?: number;
  slow?: number;
  poise?: number;
  color?: number;
  shake?: number;
  forceCrit?: boolean;
  hitstop?: number;
}

function hitSector(
  game: Game,
  range: number, arc: number, mul: number,
  opts: HitExtra = {}
): number {
  const p = game.player;
  const dx = Math.sin(p.facing), dz = Math.cos(p.facing);
  const snow = game.consumeSnowStrike();     // 踏雪无痕：本击附迟缓 + 增伤
  const dmg = T(game, mul * (snow ? p.snowDmg : 1));
  let n = 0;
  for (const e of game.enemies.alive()) {
    if (inSector(e.pos.x, e.pos.z, p.pos.x, p.pos.z, dx, dz, range, arc, e.radius)) {
      game.enemies.damage(e, dmg, {
        crit: opts.forceCrit || game.rollCrit(e),
        knock: opts.knock ?? 3,
        knockDir: new THREE.Vector3(dx, 0, dz),
        lift: opts.lift, bleed: opts.bleed, stun: opts.stun,
        knockup: opts.knockup, armorBreak: opts.armorBreak, poise: opts.poise,
        slow: opts.slow ?? (snow ? 2.0 : undefined),
        color: opts.color, shake: opts.shake, hitstop: opts.hitstop,
      });
      n++;
    }
  }
  return n;
}

function hitCircle(
  game: Game, center: THREE.Vector3, radius: number, mul: number,
  opts: HitExtra & { pushOut?: number } = {}
): number {
  const p = game.player;
  const snow = game.consumeSnowStrike();
  const dmg = T(game, mul * (snow ? p.snowDmg : 1));
  let n = 0;
  for (const e of game.enemies.alive()) {
    const d = Math.hypot(e.pos.x - center.x, e.pos.z - center.z);
    if (d <= radius + e.radius) {
      const away = new THREE.Vector3(e.pos.x - center.x, 0, e.pos.z - center.z).normalize();
      game.enemies.damage(e, dmg, {
        crit: opts.forceCrit || game.rollCrit(e),
        knock: opts.knock ?? 4,
        knockDir: away,
        lift: opts.lift, stun: opts.stun, knockup: opts.knockup,
        armorBreak: opts.armorBreak, poise: opts.poise, bleed: opts.bleed,
        slow: opts.slow ?? (snow ? 2.0 : undefined),
        color: opts.color, shake: opts.shake, hitstop: opts.hitstop,
      });
      if (opts.pushOut) {
        const dir = away.lengthSq() > 0 ? away : new THREE.Vector3(1, 0, 0);
        e.pos.copy(center.clone().addScaledVector(dir, opts.pushOut));
      }
      n++;
    }
  }
  return n;
}

function hitRect(
  game: Game, length: number, halfWidth: number, mul: number,
  opts: HitExtra & { sweetSpot?: [number, number]; sweetMul?: number } = {}
): number {
  const p = game.player;
  const dx = Math.sin(p.facing), dz = Math.cos(p.facing);
  const snow = game.consumeSnowStrike();
  const dmg = T(game, mul * (snow ? p.snowDmg : 1));
  let n = 0;
  for (const e of game.enemies.alive()) {
    if (inRect(e.pos.x, e.pos.z, p.pos.x, p.pos.z, dx, dz, length, halfWidth, e.radius)) {
      let d = dmg;
      let crit = opts.forceCrit || game.rollCrit(e);
      if (opts.sweetSpot) {
        const dist = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
        if (dist >= opts.sweetSpot[0] && dist <= opts.sweetSpot[1]) {
          d *= opts.sweetMul ?? 1.5;
          crit = true;
        }
      }
      game.enemies.damage(e, d, {
        crit, knock: opts.knock ?? 4, knockDir: new THREE.Vector3(dx, 0, dz),
        color: opts.color, shake: opts.shake, bleed: opts.bleed,
        stun: opts.stun, knockup: opts.knockup, armorBreak: opts.armorBreak,
        poise: opts.poise, slow: opts.slow ?? (snow ? 2.0 : undefined),
      });
      n++;
    }
  }
  return n;
}

function hitSegment(game: Game, a: THREE.Vector3, b: THREE.Vector3, width: number, mul: number, opts: { knock?: number; color?: number; lift?: number; forceCrit?: boolean } = {}) {
  const dmg = T(game, mul);
  const dir = b.clone().sub(a).setY(0).normalize();
  for (const e of game.enemies.alive()) {
    if (pointToSegmentDist(e.pos, a, b) <= width + e.radius) {
      game.enemies.damage(e, dmg, {
        crit: opts.forceCrit || game.rollCrit(e),
        knock: opts.knock ?? 5, knockDir: dir, color: opts.color, lift: opts.lift,
      });
    }
  }
}

/** 背刺判定（敌人背后 120°） */
function backstabTargets(game: Game, range: number, arc: number) {
  const p = game.player;
  const dx = Math.sin(p.facing), dz = Math.cos(p.facing);
  const out: Enemy[] = [];
  for (const e of game.enemies.alive()) {
    if (!inSector(e.pos.x, e.pos.z, p.pos.x, p.pos.z, dx, dz, range, arc, e.radius)) continue;
    const edx = Math.sin(e.yaw), edz = Math.cos(e.yaw);
    if (isBehind(p.pos.x, p.pos.z, e.pos.x, e.pos.z, edx, edz, 0.5)) out.push(e);
  }
  return out;
}

/* =======================================================================
 *  普攻 —— 兵器即武学
 * ===================================================================== */
export function basicAttack(game: Game): boolean {
  const p = game.player;
  // 收招未结束时不出手 —— 返回 false，让调用方不要空转冷却
  if (p.dead || p.anim === "thrust" || p.anim === "slam") return false;

  const id = game.weaponId;
  const def = WEAPONS[id];
  const atkSpeed = 1 + p.stats.haste;

  // 先转向鼠标，再判定换兵式（突进方向才不会偏）
  p.facing = game.aimAngle;
  const chain = game.combo.onAttack(game, false);
  if (chain.chained) game.applyChainMul(chain.mul + chain.stacks * 0.08);
  const dur = (def.interval / atkSpeed) * chain.fast;

  game.comboTimer = 1.2;
  game.armSnow();

  switch (id) {
    /* ------------- 双手剑：150° 慢速横扫，高削韧 ------------- */
    case "greatsword": {
      const impact = dur * 0.42;
      p.startAnim("slash", dur * 0.92, game.comboSide, impact);
      game.comboSide *= -1;
      game.scheduler.after(impact, () => {
        const range = def.range * rangeOf(game);
        hitSector(game, range, (150 * Math.PI) / 180, 1.05, { knock: 9, shake: 0.24, color: 0xd6e6ff, hitstop: 0.05, poise: 18 });
        game.effects.sweep(p.pos, p.facing, range, (150 * Math.PI) / 180, 0x39bfff, 0.32, 0.18);
        game.effects.spark(p.pos.clone().addScaledVector(p.dir, range * 0.7).setY(p.pos.y + 1), 10, 0xfff0cc, 5);
        game.audio.slash(1.3, 0.8);
      });
      break;
    }

    /* ------------- 单手剑：连环三式（斜劈×2 + 突刺） ------------- */
    case "sword": {
      if (game.comboIdx === 2) {
        const impact = dur * 0.34;
        p.startAnim("thrust", dur * 1.05, 1, impact);
        game.comboIdx = 0;
        game.trailTimer = dur * 0.6;
        game.scheduler.after(impact, () => {
          const len = 3.1 * rangeOf(game);
          hitRect(game, len, 0.55, 1.6, { knock: 5, color: 0xe8f2ff, shake: 0.14 });
          game.effects.sweep(p.pos, p.facing, len, 0.22, 0xe8f2ff, 0.2);
          game.audio.slash(1.05, 1.2);
        });
      } else {
        const side = game.comboIdx === 0 ? 1 : -1;
        const impact = dur * 0.4;
        p.startAnim("slash", dur * 0.92, side, impact);
        const arc = (100 * Math.PI) / 180;
        game.scheduler.after(impact, () => {
          hitSector(game, def.range * rangeOf(game), arc, 0.82, { knock: 4, color: 0xe8f2ff });
          game.effects.sweep(p.pos, p.facing, def.range * rangeOf(game), arc, 0x48e7e2, 0.24, 0.29);
          game.audio.slash(0.9, 1.15);
        });
        game.comboIdx = (game.comboIdx + 1) % 3;
      }
      break;
    }

    /* ------------- 双手刀：大开大合 ------------- */
    case "odachi": {
      const impact = dur * 0.38;
      p.startAnim("slash", dur * 0.94, game.comboSide, impact);
      game.comboSide *= -1;
      game.scheduler.after(impact, () => {
        const range = def.range * rangeOf(game);
        hitSector(game, range, (160 * Math.PI) / 180, 1.02, { knock: 7, color: 0xffe0c0, shake: 0.18 });
        game.effects.sweep(p.pos, p.facing, range, (160 * Math.PI) / 180, 0xff6029, 0.3, 0.18);
        game.audio.slash(1.15, 0.85);
      });
      break;
    }

    /* ------------- 单手刀：疾风快刀 + 流血 ------------- */
    case "katana": {
      const impact = dur * 0.32;
      p.startAnim("slash", dur * 0.85, game.comboSide, impact);
      game.comboSide *= -1;
      game.scheduler.after(impact, () => {
        const arc = (100 * Math.PI) / 180;
        hitSector(game, def.range * rangeOf(game), arc, 0.88, { knock: 2, bleed: 1, color: 0xffe6b0 });
        game.effects.sweep(p.pos, p.facing, def.range * rangeOf(game), arc, 0xffa332, 0.2, 0.29);
        game.audio.slash(0.75, 1.4);
      });
      break;
    }

    /* ------------- 长枪：中平枪 + 枪尖甜区暴击 ------------- */
    case "spear": {
      // 三段：中平枪 ×2，第三式「上挑」击飞
      const rise = game.comboIdx === 2;
      const impact = dur * 0.3;
      p.startAnim(rise ? "slam" : "thrust", dur * (rise ? 1.14 : 1.02), 1, impact);
      game.trailTimer = dur * 0.55;
      game.scheduler.after(impact, () => {
        const len = def.range * rangeOf(game);
        hitRect(game, len, rise ? 0.56 : 0.42, rise ? 1.12 : 0.98, {
          knock: rise ? 3 : 5, color: 0xffd0a0,
          sweetSpot: [3.0, len], sweetMul: 1.55,
          knockup: rise ? 9.6 : undefined,
          poise: rise ? 26 : 10,
        });
        if (rise) {
          game.effects.ring(p.pos, 0.4, len * 0.72, 0xffe6b0, 0.4);
          game.effects.spark(p.pos.clone().addScaledVector(p.dir, len * 0.6).setY(1.2), 14, 0xffe6b0, 6, 0.9);
        }
        game.effects.sweep(p.pos, p.facing, len, rise ? 0.4 : 0.26, 0xffe0b0, rise ? 0.32 : 0.2);
        game.audio.slash(1.0, rise ? 1.9 : 1.55);
      });
      game.comboIdx = (game.comboIdx + 1) % 3;
      break;
    }

    /* ------------- 弓：蓄力箭（在 Game 中由按住触发） ------------- */
    case "bow": {
      p.startAnim("shoot", 0.4);
      game.audio.slash(0.6, 1.7);
      break;
    }

    /* ------------- 飞爪：半径 3.8 圆周横扫 ------------- */
    case "claw": {
      const impact = dur * 0.3;
      p.startAnim("swipe", dur, 1, impact);
      game.chainSwing = 0.32;
      game.trailTimer = dur * 0.8;
      game.scheduler.after(impact, () => {
        const range = def.range * rangeOf(game);
        const dmg = T(game, 0.95);
        let n = 0;
        for (const e of game.enemies.alive()) {
          const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
          if (d <= range + e.radius && d > 1.2) {
            const away = new THREE.Vector3(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z).normalize();
            game.enemies.damage(e, dmg, { crit: Math.random() < game.critChance, knock: 5, knockDir: away, color: 0xffb0a0 });
            n++;
          }
        }
        void n;
        game.effects.ring(p.pos, 1.2, range, 0xb06a5a, 0.36);
        game.audio.slash(1.0, 1.0);
      });
      break;
    }

    /* ------------- 飞镖：连珠镖 ------------- */
    case "shuriken": {
      p.startAnim("cast", dur * 0.8);
      game.trailTimer = 0;
      const extra = Math.round(p.stats.extraShuriken);
      const count = 1 + extra;
      const from = game.handPos();
      for (let i = 0; i < count; i++) {
        const spread = count > 1 ? (i - (count - 1) / 2) * 0.11 : 0;
        const ang = p.facing + spread;
        const dir = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
        game.projectiles.spawnShuriken(from.clone(), dir, 34, T(game, 0.92));
      }
      game.audio.slash(0.55, 1.9);
      break;
    }

    /* ------------- 指虎：寸拳 + 吸附 ------------- */
    case "knuckles": {
      const impact = dur * 0.24;
      p.startAnim("thrust", dur * 0.8, 1, impact);
      game.trailTimer = dur * 0.4;
      // 软锁定滑步
      let nearest: Enemy | null = null;
      let bd = def.range * rangeOf(game) + 0.9;
      for (const e of game.enemies.alive()) {
        const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
        if (d < bd) { bd = d; nearest = e; }
      }
      if (nearest) {
        const dir = new THREE.Vector3(nearest.pos.x - p.pos.x, 0, nearest.pos.z - p.pos.z).normalize();
        p.facing = Math.atan2(dir.x, dir.z);
        p.pos.addScaledVector(dir, Math.min(0.55, bd - 0.9 > 0 ? bd - 0.9 : 0));
      }
      game.scheduler.after(impact, () => {
        const arc = (95 * Math.PI) / 180;
        hitSector(game, def.range * rangeOf(game), arc, 0.95, { knock: 3, color: 0xffe0a0, poise: 14 });
        game.effects.sweep(p.pos, p.facing, def.range, arc, 0xffd28a, 0.16);
        game.audio.hit(true);
      });
      break;
    }

    /* ------------- 匕首：双刺 + 背刺 ------------- */
    case "dagger": {
      const isAssassin = game.stealthActive > 0;
      const impact = dur * 0.26;
      p.startAnim("swipe", dur * 0.85, game.comboSide, impact);
      game.comboSide *= -1;
      game.trailTimer = dur * 0.55;
      game.scheduler.after(impact, () => {
        if (isAssassin) {
          const target = game.nearestEnemy(game.aimPoint, 7);
          if (target) {
            const back = new THREE.Vector3(
              target.pos.x - Math.sin(target.yaw) * 1.1, 0,
              target.pos.z - Math.cos(target.yaw) * 1.1
            );
            back.y = game.scenes.groundAt(back.x, back.z);
            game.effects.slashLine(p.pos, back, 0x9941ff, 0.23);
            game.effects.cross(target.pos, target.yaw, 0xc066ff);
            game.player.pos.copy(back);
            p.facing = Math.atan2(target.pos.x - back.x, target.pos.z - back.z);
            game.effects.afterimage(back, p.facing, 0x2b2b2b, 0.5);
            game.effects.ring(target.pos, 0.4, 2.2, 0xffd166, 0.5);
            game.audio.metal();
            game.endStealth();
            game.enemies.damage(target, T(game, 2.6) * (1 + p.stats.backstabBonus), {
              forceBackstab: true, knock: 6, color: 0xffd166, shake: 0.35,
              bleed: 3, poise: 22,
            });
            game.screenShake(0.3);
            return;
          }
        }
        const arc = (85 * Math.PI) / 180;
        const backs = new Set(backstabTargets(game, def.range * rangeOf(game), arc));
        const dmg = T(game, 0.62);
        for (const e of game.enemies.alive()) {
          if (!inSector(e.pos.x, e.pos.z, p.pos.x, p.pos.z, Math.sin(p.facing), Math.cos(p.facing), def.range * rangeOf(game), arc, e.radius)) continue;
          const bs = backs.has(e);
          game.enemies.damage(e, dmg * (bs ? 2.5 * (1 + p.stats.backstabBonus) : 1), {
            forceBackstab: bs, knock: 2, color: bs ? 0xffd166 : 0xffe6d0,
            bleed: bs ? 2 : 1,
          });
        }
        for (const s of [-1, 1]) game.effects.sweep(p.pos, p.facing + 0.21 * s,
          def.range * (1 + 0.12 * s), arc, s > 0 ? 0x9858ff : 0x38dcec, 0.18);
        game.audio.slash(0.6, 1.6);
      });
      break;
    }
  }
  return true;
}

/** 弓：松开蓄力 */
export function releaseArrow(game: Game) {
  const p = game.player;
  const t = clamp(p.drawT, 0, 1);
  p.drawing = false;
  p.drawT = 0;
  if (p.dead) return;
  const speed = 24 + 34 * t;
  const mul = 0.75 + 1.25 * t;
  const pierce = t > 0.97 ? 2 : 0;
  const from = game.handPos().addScaledVector(p.dir, 0.4);
  const charged = t > 0.55;
  const arrow = game.projectiles.spawnArrow(
    from, p.dir, speed, T(game, mul), "player", pierce,
    (target) => { game.effects.spark(target.pos.clone().setY(target.pos.y + 1.2), 6, 0xfff0cc, 4); },
    charged ? { slow: 2.0, poise: 12 } : undefined
  );
  if (arrow) arrow.vel.y = 0;
  game.trailTimer = 0;
  game.basicCd = WEAPONS.bow.interval / (1 + p.stats.haste);
  game.audio.slash(0.9 + t * 0.6, 1.8 - t * 0.4);
  game.effects.spark(from, 8, 0xfff0cc, 6, 0.3);
  if (t > 0.97) game.showBanner("满 蓄 · 穿 云");
}

/* =======================================================================
 *  绝学
 * ===================================================================== */
export function castUltimate(game: Game): boolean {
  const p = game.player;
  const id = game.weaponId;
  const def = WEAPONS[id];
  if (p.dead) return false;
  if (game.ultCd > 0) {
    game.toast("绝学尚在调息");
    return false;
  }
  if (p.qi < def.qi) {
    game.toast("真气不足");
    return false;
  }
  p.qi -= def.qi;
  game.ultCd = def.cd;
  p.invuln = Math.max(p.invuln, 0.28);
  p.facing = game.aimAngle;
  // 换兵窗口内放绝学同样算换兵式
  const chain = game.combo.onAttack(game, true);
  if (chain.chained) game.applyChainMul(chain.mul + chain.stacks * 0.08);
  game.audio.ultimate(id === "bow" || id === "shuriken" ? "arrow" : id === "greatsword" || id === "knuckles" ? "blast" : "slash");
  game.showBanner(`绝 学 · ${def.ultName}`);

  switch (id) {
    /* ---------------- 1. 泰山压顶 ---------------- */
    case "greatsword": {
      const target = game.aimPoint.clone();
      const dist = target.distanceTo(p.pos);
      if (dist > 9) target.sub(p.pos).setLength(9).add(p.pos);
      target.y = game.scenes.groundAt(target.x, target.z);
      const H = 3.2;
      const D = 0.62;
      p.leapTo(target, H, D);
      p.startAnim("slam", D + 0.3, 1, D);
      game.scheduler.after(D, () => {
        const radius = 3.5 * arcOf(game);
        hitCircle(game, target, radius, 2.6, {
          knock: 12, lift: 7, shake: 0.9, forceCrit: true, color: 0xffd166, hitstop: 0.1,
          stun: 1.5, armorBreak: 8, poise: 70,
        });
        game.effects.fracture(target, radius * 1.16, 0xff9228);
        game.effects.ring(target, 0.5, radius, 0xffd166, 0.6);
        game.effects.ring(target, 0.5, radius * 1.4, 0xffb35a, 0.8, 0.08);
        game.effects.spark(target.clone().setY(target.y + 0.3), 34, 0xd8a657, 10, 0.9, 1.5);
        game.screenShake(1.1);
        game.audio.ultimate("blast");
      });
      break;
    }

    /* ---------------- 2. 万剑归宗 ---------------- */
    case "sword": {
      p.startAnim("cast", 0.5);
      const mesh = createStroke(Math.PI * 0.85, 0x17ebc7);
      // 随弯月前行的七道剑影，只是造型，不增加伤害次数。
      const echoes = new THREE.InstancedMesh(
        new THREE.OctahedronGeometry(1),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0x49ffe6).multiplyScalar(1.65),
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
        7
      );
      const echo = new THREE.Object3D();
      for (let i = -3; i <= 3; i++) {
        echo.position.set(i * 0.244, 0.093, 0.085 - i * i * 0.038);
        echo.rotation.y = -i * 0.11;
        echo.scale.set(0.041, 0.024, 0.68 - Math.abs(i) * 0.096);
        echo.updateMatrix();
        echoes.setMatrixAt(i + 3, echo.matrix);
      }
      mesh.add(echoes);
      game.effects.seal(p.pos, 2.34, 0x15c9c0);
      const dir = p.dir;
      const center = p.pos.clone();
      mesh.rotation.y = p.facing;
      mesh.scale.setScalar(1.6);
      game.scene.add(mesh);
      const hits = new Set<number>();
      let life = 1.15;
      game.movers.push({
        obj: mesh,
        dispose: () => {
          mesh.removeFromParent();
          mesh.material.dispose();
          echoes.dispose();
          echoes.geometry.dispose();
          echoes.material.dispose();
        },
        update: (dt) => {
          life -= dt;
          center.addScaledVector(dir, 23 * dt);
          mesh.position.copy(center).addScaledVector(dir, -0.8);
          mesh.position.y = game.scenes.groundAt(center.x, center.z) + 1.1;
          echoes.material.opacity = clamp(life * 2.4, 0, 1);
          mesh.material.uniforms.age.value = 1 - echoes.material.opacity;
          for (const e of game.enemies.alive()) {
            if (hits.has(e.id)) continue;
            if (Math.hypot(e.pos.x - center.x, e.pos.z - center.z) < 1.6 + e.radius) {
              hits.add(e.id);
              game.enemies.damage(e, T(game, 1.9), {
                crit: Math.random() < game.critChance, knock: 6, knockDir: dir, color: 0x9fe8ff,
              });
            }
          }
          if (Math.random() < dt * 30) game.effects.spark(mesh.position.clone(), 2, 0x9fe8ff, 3, 0.4);
          return life > 0;
        },
      });
      game.scheduler.after(0.18, () => game.effects.ring(p.pos, 0.5, 2.4, 0x9fe8ff, 0.5));
      break;
    }

    /* ---------------- 3. 居合 · 瞬步 ---------------- */
    case "odachi": {
      const len = 6.0 * (1 + p.stats.iaiBonus);
      const start = p.pos.clone();
      const end = start.clone().addScaledVector(p.dir, len).setY(0).clampLength(0, game.scenes.playRadius);
      end.y = game.scenes.groundAt(end.x, end.z);
      p.startAnim("thrust", 0.4);
      p.invuln = 0.42;
      const started = game.time;
      game.movers.push({
        obj: p.rig.root,
        update: () => {
          const k = Math.min(1, (game.time - started) / 0.13);
          p.pos.lerpVectors(start, end, k);
          if (Math.random() < 0.7) game.effects.afterimage(p.pos, p.facing, 0xc04851, 0.45);
          return k < 1;
        },
      });
      game.scheduler.after(0.02, () => {
        game.effects.slashLine(start, end, 0xff6a4a);
        game.audio.slash(1.7, 0.65);
      });
      game.scheduler.after(0.2, () => {
        hitSegment(game, start, end, 1.1, 2.4, { knock: 8, color: 0xff8f6a, forceCrit: false });
        game.effects.sweep(end, p.facing, 2.42, Math.PI * 1.32, 0xff3318, 0.32);
        game.effects.ring(end, 0.4, 3.0, 0xff6a4a, 0.5);
        game.effects.spark(end.clone().setY(end.y + 1.2), 22, 0xff8f6a, 8, 0.7, 1.3);
        game.screenShake(0.55);
      });
      break;
    }

    /* ---------------- 4. 燕返 · 幻影连斩 ---------------- */
    case "katana": {
      p.startAnim("swipe", 0.5, 1);
      const origin = p.pos.clone();
      const targets = game.enemies.alive()
        .filter((e) => Math.hypot(e.pos.x - game.aimPoint.x, e.pos.z - game.aimPoint.z) < 4.2 + e.radius)
        .slice(0, 5);
      if (!targets.length) {
        for (const e of game.enemies.alive()) {
          if (Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) < 7 && targets.length < 5) targets.push(e);
        }
      }
      targets.forEach((e, i) => {
        game.scheduler.after(i * 0.1, () => {
          if (e.state === "dead") return;
          const behind = new THREE.Vector3(
            e.pos.x - Math.sin(e.yaw) * 1.2, 0,
            e.pos.z - Math.cos(e.yaw) * 1.2
          );
          behind.y = game.scenes.groundAt(behind.x, behind.z);
          game.effects.afterimage(p.pos, p.facing, 0x1f2a33, 0.4);
          game.effects.slashLine(p.pos, behind, 0xffa521, 0.21);
          game.effects.cross(e.pos, e.yaw, 0xffab34);
          p.pos.copy(behind);
          p.facing = Math.atan2(e.pos.x - behind.x, e.pos.z - behind.z);
          game.effects.afterimage(behind, p.facing, 0x1f2a33, 0.4);
          game.enemies.damage(e, T(game, 1.15), {
            crit: true, knock: 6, color: 0xffe0a0, bleed: 2, shake: 0.12,
          });
          game.effects.spark(e.pos.clone().setY(1.2), 8, 0xffd28a, 5);
          game.audio.slash(0.8, 1.5);
        });
      });
      game.scheduler.after(Math.max(0.2, targets.length * 0.1 + 0.08), () => {
        p.pos.copy(origin);
        game.effects.ring(origin, 0.3, 2.2, 0xffd28a, 0.45);
      });
      break;
    }

    /* ---------------- 5. 梨花暴雨 ---------------- */
    case "spear": {
      p.startAnim("swipe", 0.7, 1);
      const spear = p.weapon;
      game.scheduler.after(0.12, () => {
        hitCircle(game, p.pos, 3.2 * arcOf(game), 1.15, { knock: 9, pushOut: 3.6, color: 0xffb0a0, stun: 0.5, poise: 24 });
        for (let i = 0; i < 3; i++) {
          game.effects.sweep(p.pos, p.facing + i * TAU / 3, 3.2 * arcOf(game), 2.02, 0xff5630, 0.33);
        }
        game.effects.ring(p.pos, 0.6, 3.6, 0xff9a6a, 0.45);
        game.audio.slash(1.3, 0.9);
        game.screenShake(0.4);
      });
      game.scheduler.after(0.34, () => {
        if (spear && spear === p.weapon) spear.group.visible = false;
        const from = game.handPos();
        game.projectiles.spawnSpear(from, p.dir, 44, T(game, 2.5), (e) => {
          game.screenShake(0.25);
          game.effects.ring(e.pos, 0.4, 2.4, 0xffd166, 0.45);
        }, { knock: 8, knockup: 9.0, poise: 45 });
        game.audio.slash(1.5, 0.7);
        game.scheduler.after(0.65, () => {
          if (spear && spear === p.weapon) spear.group.visible = true;
          game.effects.ring(p.pos, 0.2, 1.2, 0xd8a657, 0.3);
        });
      });
      break;
    }

    /* ---------------- 6. 漫天箭雨 ---------------- */
    case "bow": {
      const center = game.aimPoint.clone();
      const radius = 4 * arcOf(game);
      center.y = game.scenes.groundAt(center.x, center.z);
      game.effects.ring(center, radius * 0.35, radius, 0xffcf87, 0.9);
      game.effects.seal(center, radius, 0xff9a3c, 1.26);

      // 三波共用两批实例，落地即从绘制列表移除。
      const arrows = new THREE.InstancedMesh(game.arrowGeo, new THREE.MeshStandardMaterial({
        color: 0xfff1cf, vertexColors: true, flatShading: true, emissive: 0xffa42f, emissiveIntensity: 0.9,
      }), 30);
      const streak = new THREE.PlaneGeometry(0.125, 3.6).translate(0, 1.8, 0).rotateY(Math.PI / 4);
      streak.attributes.position.setX(0, 0);
      streak.attributes.position.setZ(0, 0);
      streak.attributes.position.setX(1, 0);
      streak.attributes.position.setZ(1, 0);
      streak.setAttribute("color", new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 2, 1, 0.25, 2, 1, 0.25], 3));
      const tails = new THREE.InstancedMesh(streak, new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      }), 30);
      arrows.frustumCulled = tails.frustumCulled = false;
      arrows.count = tails.count = 0;
      game.scene.add(arrows, tails);
      const arrowMatrix = new THREE.Matrix4().makeRotationX(Math.PI / 2).scale(new THREE.Vector3(2.3, 2.3, 2.3));
      const tailMatrix = new THREE.Matrix4();
      const falling: { at: THREE.Vector3; fall: number; time: number }[] = [];
      let waves = 3;
      for (let wave = 0; wave < 3; wave++) {
        game.scheduler.after(wave * 0.35, () => {
          waves--;
          for (let i = 0; i < 10; i++) {
            const a = rand(0, TAU), r = Math.sqrt(Math.random()) * radius;
            const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
            const at = new THREE.Vector3(x, game.scenes.groundAt(x, z), z);
            falling.push({ at, fall: rand(0.42, 0.54), time: 0 });
          }
          game.audio.slash(0.7, 1.9);
        });
      }
      game.movers.push({
        obj: arrows,
        dispose: () => {
          game.scene.remove(arrows, tails);
          arrows.dispose();
          arrows.material.dispose();
          tails.dispose();
          tails.material.dispose();
          streak.dispose();
        },
        update: (dt) => {
          let count = 0;
          for (let i = falling.length - 1; i >= 0; i--) {
            const arrow = falling[i];
            const { at } = arrow;
            arrow.time += dt;
            const k = arrow.time / arrow.fall;
            if (k < 1) {
              const y = at.y + 13 * (1 - k * k);
              arrows.setMatrixAt(count, arrowMatrix.setPosition(at.x, y, at.z));
              tails.setMatrixAt(count, tailMatrix.setPosition(at.x, y, at.z));
              count++;
              continue;
            }
            falling.splice(i, 1);
            const dmg = T(game, 0.85);
            for (const e of game.enemies.alive()) {
              if (Math.hypot(e.pos.x - at.x, e.pos.z - at.z) < 1.1 + e.radius) {
                game.enemies.damage(e, dmg, { crit: Math.random() < game.critChance, knock: 3, color: 0xffe6b0 });
              }
            }
            game.effects.ring(at, 0.2, 1.2, 0xffe6b0, 0.28);
            at.y += 0.15;
            game.effects.spark(at, 3, 0xd8cbb0, 3, 0.5);
          }
          arrows.count = tails.count = count;
          arrows.instanceMatrix.needsUpdate = tails.instanceMatrix.needsUpdate = true;
          return waves > 0 || count > 0;
        },
      });
      break;
    }

    /* ---------------- 7. 探囊取物 ---------------- */
    case "claw": {
      p.startAnim("thrust", 0.6);
      const from = game.handPos();
      const dir = p.dir.clone();
      const clawPos = from.clone();
      let state: "fly" | "pull" | "dash" | "done" = "fly";
      let pulled: Enemy | null = null;
      let travelled = 0;
      game.clawVisible = true;
      game.clawGrappleT = 2.8;
      game.clawPos.copy(clawPos);
      game.movers.push({
        obj: game.clawHead,
        update: (dt) => {
          if (state === "fly") {
            const step = 34 * dt;
            clawPos.addScaledVector(dir, step);
            travelled += step;
            game.clawPos.copy(clawPos);
            let hit: Enemy | null = null;
            for (const e of game.enemies.alive()) {
              if (Math.hypot(e.pos.x - clawPos.x, e.pos.z - clawPos.z) < e.radius + 0.55) { hit = e; break; }
            }
            if (hit) {
              game.effects.slashLine(p.pos, hit.pos, 0xff2247, 0.29);
              game.effects.cross(hit.pos, p.facing, 0xf33257, 1.05);
              if (hit.boss || hit.elite) {
                state = "dash";
                const dest = new THREE.Vector3(
                  hit.pos.x - Math.sin(hit.yaw) * 0.4, 0,
                  hit.pos.z - Math.cos(hit.yaw) * 0.4
                );
                const startP = p.pos.clone();
                const k0 = game.time;
                game.movers.push({
                  obj: p.rig.root,
                  update: () => {
                    const k = Math.min(1, (game.time - k0) / 0.18);
                    p.pos.lerpVectors(startP, dest, k);
                    if (k >= 1) return false;
                    return true;
                  },
                });
                game.scheduler.after(0.22, () => {
                  hitCircle(game, p.pos, 3.4 * arcOf(game), 2.0, { knock: 10, lift: 3, forceCrit: true, color: 0xffd166, shake: 0.5 });
                  game.effects.ring(p.pos, 0.5, 3.4, 0xffd166, 0.5);
                  game.effects.spark(p.pos.clone().setY(1.0), 20, 0xffd166, 7);
                  game.audio.hit(true);
                });
                game.clawVisible = false;
                return false;
              }
              pulled = hit;
              state = "pull";
              game.enemies.damage(hit, T(game, 1.4), {
                stun: 0.6, knock: 0, color: 0xffb0a0,
                pull: { to: p.pos.clone(), force: 12 },
              });
              return true;
            }
            if (travelled > 9) {
              state = "done";
              game.clawVisible = false;
              return false;
            }
            return true;
          }
          if (state === "pull" && pulled && pulled.state !== "dead") {
            const toPlayer = p.pos.clone().sub(pulled.pos).setY(0);
            const d = toPlayer.length();
            pulled.pos.addScaledVector(toPlayer.normalize(), 28 * dt);
            game.clawPos.copy(pulled.pos).setY(game.scenes.groundAt(pulled.pos.x, pulled.pos.z) + 1);
            pulled.state = "stun";
            pulled.stateT = 0.35;
            if (d < 1.9) {
              game.enemies.damage(pulled, T(game, 1.3), { stun: 1.2, knock: 6, knockDir: p.dir, color: 0xffd166, shake: 0.3, forceCrit: true });
              game.clawVisible = false;
              return false;
            }
            return true;
          }
          game.clawVisible = false;
          return false;
        },
      });
      break;
    }

    /* ---------------- 8. 天女散花（弹射） ---------------- */
    case "shuriken": {
      p.startAnim("cast", 0.5);
      const from = game.handPos();
      const last = p.pos.clone();
      const proj = game.projectiles.spawnShuriken(from, p.dir, 30, T(game, 1.25), (e) => {
        game.effects.slashLine(last, e.pos, 0x18cfff, 0.32);
        last.copy(e.pos);
        // 弹射：找最近未命中的敌人重定向
        if (bounces >= 4) return;
        let best: Enemy | null = null;
        let bd = 5.0;
        for (const c of game.enemies.alive()) {
          if (proj && proj.hit.has(c.id)) continue;
          if (c === e) continue;
          const d = Math.hypot(c.pos.x - e.pos.x, c.pos.z - e.pos.z);
          if (d < bd) { bd = d; best = c; }
        }
        if (best && proj) {
          bounces++;
          // 命中回调结束后弹道系统消耗一次穿透；只为找到下一目标的弹射续命。
          proj.pierce++;
          const dirv = new THREE.Vector3(best.pos.x - e.pos.x, 0, best.pos.z - e.pos.z).normalize();
          proj.vel.copy(dirv.multiplyScalar(30));
          proj.life = 1.6;
          proj.pos.copy(e.pos).setY(game.scenes.groundAt(e.pos.x, e.pos.z) + 1);
          game.effects.spark(proj.pos, 6, 0x9fe8ff, 4);
          game.audio.metal();
        }
      }, { bleed: 1, poise: 8 });
      let bounces = 0;
      // 额外飞镖散射
      const extra = Math.max(0, Math.round(p.stats.extraShuriken));
      for (let i = 0; i < extra; i++) {
        const ang = p.facing + (i % 2 === 0 ? 1 : -1) * 0.16 * Math.ceil((i + 1) / 2);
        game.projectiles.spawnShuriken(from.clone(), new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang)), 30, T(game, 1.0), undefined, { bleed: 1 });
      }
      break;
    }

    /* ---------------- 9. 崩山劲 ---------------- */
    case "knuckles": {
      p.startAnim("thrust", 0.5);
      const start = p.pos.clone();
      const dest = start.clone().addScaledVector(p.dir, 3.5);
      const k0 = game.time;
      p.invuln = 0.35;
      game.movers.push({
        obj: p.rig.root,
        update: () => {
          const k = Math.min(1, (game.time - k0) / 0.14);
          p.pos.lerpVectors(start, dest, k);
          if (Math.random() < 0.5) game.effects.afterimage(p.pos.clone(), p.facing, 0x5a4a3a, 0.3);
          if (k >= 1) return false;
          return true;
        },
      });
      game.scheduler.after(0.16, () => {
        const dmg = T(game, 2.2);
        const dx = Math.sin(p.facing), dz = Math.cos(p.facing);
        const hits: Enemy[] = [];
        for (const e of game.enemies.alive()) {
          if (inRect(e.pos.x, e.pos.z, start.x, start.z, dx, dz, 4.6, 1.5, e.radius)) {
            game.enemies.damage(e, dmg, {
              crit: true, knock: 10, knockDir: new THREE.Vector3(dx, 0, dz),
              color: 0xffd166, shake: 0.4, hitstop: 0.07,
              stun: 1.5, armorBreak: 8, poise: 52,
            });
            hits.push(e);
          }
        }
        // 隔山打牛：穿透至目标身后的扇形
        for (const h of hits) {
          for (const e of game.enemies.alive()) {
            if (hits.includes(e)) continue;
            const vx = e.pos.x - h.pos.x, vz = e.pos.z - h.pos.z;
            const d = Math.hypot(vx, vz);
            if (d > 4.2 || d < 0.1) continue;
            const dot = (vx / d) * dx + (vz / d) * dz;
            if (dot > 0.55) {
              game.enemies.damage(e, dmg * 0.62, {
                crit: true, knock: 7, knockDir: new THREE.Vector3(vx / d, 0, vz / d),
                color: 0xffcf87, stun: 1.0, armorBreak: 6, poise: 26,
              });
            }
          }
          game.effects.ring(h.pos.clone(), 0.4, 2.6, 0xffcf87, 0.45);
        }
        game.effects.fracture(p.pos, 3.2, 0xffb432);
        game.effects.sweep(p.pos, p.facing, 3.16, 1.78, 0xff8520, 0.34);
        game.effects.spark(p.pos.clone().addScaledVector(p.dir, 2).setY(p.pos.y + 1), 22, 0xffcf87, 7, 0.8);
        game.screenShake(0.6);
      });
      break;
    }

    /* ---------------- 10. 鬼魅身法 ---------------- */
    case "dagger": {
      p.startAnim("cast", 0.45);
      game.beginStealth(3.0);
      game.effects.seal(p.pos, 3.02, 0x9852fc, 0.74);
      for (const side of [-1, 1]) {
        const echo = p.pos.clone().addScaledVector(p.dir, -0.54);
        echo.x += side * Math.cos(p.facing) * 0.9;
        echo.z -= side * Math.sin(p.facing) * 0.9;
        game.effects.afterimage(echo, p.facing, 0x412163, 0.63);
      }
      game.effects.spark(p.pos.clone().setY(p.pos.y + 1.1), 18, 0x9f52ff, 5, 0.6);
      game.toast("隐匿 · 下一击必背刺");
      break;
    }
  }
  return true;
}

/* =======================================================================
 *  易武技（Tab）
 * ===================================================================== */
export function swapWeapon(game: Game) {
  const st = gameStore.getState();
  const next = (st.active === 0 ? 1 : 0) as 0 | 1;
  if (!st.slots[next]) {
    game.toast("另一兵器槽为空");
    return;
  }
  const p = game.player;
  p.equip(next);
  p.invuln = Math.max(p.invuln, 0.32);
  const def = WEAPONS[activeWeapon()];
  const radius = 3.0 * arcOf(game);
  hitCircle(game, p.pos, radius, 1.25, { knock: 8, stun: 0.35, color: def.accent, shake: 0.4 });
  game.effects.ring(p.pos, 0.4, radius, def.accent, 0.55);
  game.effects.spark(p.pos.clone().setY(p.pos.y + 1), 24, def.accent, 7, 0.9, 1.2);
  const aura = p.rig.aura.material as THREE.MeshBasicMaterial;
  aura.opacity = 1;
  p.rig.aura.scale.setScalar(1);
  game.toast(`易武 · ${def.name}`);
  // 开启 0.45s 换兵窗口
  game.combo.onSwap(game);
}

export const WEAPON_HINT: Record<WeaponId, string> = {
  greatsword: "左键：150°重剑横扫　右键：跳斩泰山压顶",
  sword: "左键：三连（两斩一刺）　右键：穿云剑气",
  odachi: "左键：长刀大劈　右键：居合瞬步 + 延迟爆发",
  katana: "左键：疾风快刀叠流血　右键：燕返连斩五敌",
  spear: "左键：中平枪（枪尖暴击）　右键：扫枪 + 掷枪",
  bow: "按住左键蓄力，松开射出　右键：漫天箭雨",
  claw: "左键：半径 3.8 甩爪　右键：飞索拉扯 / 突进",
  shuriken: "左键：连珠镖　右键：命中弹射四次",
  knuckles: "左键：寸拳吸附　右键：崩山劲隔山打牛",
  dagger: "左键：双刺（背刺暴击）　右键：隐匿突袭",
};
