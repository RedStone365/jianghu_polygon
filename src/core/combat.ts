import * as THREE from "three";
import type { Game } from "./game";
import { C } from "./palette";
import { clamp, rand, TAU } from "./mathx";
import { modelYaw, poseEnemy, strideAt } from "./enemyMotion";
import { createMinionRig, createBoss, type MinionKind, type EnemyRig, type BossRig } from "./meshFactory";
import type { ZoneDef } from "./scene";
import { loadWolf, playWolf, type WolfAnim, type WolfProto, type WolfUnit } from "./wolfModel";
import { StatusManager, type StatusType } from "./status";
import { bleedKillQi, bleedLifesteal, poiseDmgMul, statusDurMul, thunderCritDmg } from "./xinfa";
import { rpgStore, addCopper, addCultivation, addExp, addMaterial } from "./rpg";
import {
  JILEGU_CRIT_BURST, JILEGU_LIFESTEAL, JINYIWEI_KILL_HEAL, SHAOLIN_POISE, TANGMEN_BLEED_BONUS, WUDANG_HIT_QI,
  activeInternal, internalCritDmgMul, internalHeavyMul, internalVsStateMul, tangmenRefreshChance,
} from "./InternalArtsConfig";
import { makeItem } from "./items";
import { codexKill } from "./codex";
import { bountyEvent } from "./bounty";

export type BossMove = "quake" | "sweep" | "charge" | "sonic";

// 几何范围同时供预警和命中判定使用。冲锋沿 0.28 秒的轨迹扫出胶囊。
const quakeRadius = 5, sweepRadius = 4.9, sweepAngle = Math.PI * 1.1, sonicRadius = 12;
const chargeRadius = 2.2, chargeSpeed = 14, attackTime = 0.28;
const sonicDelay = 0.55, minionAttack = 0.2, pounceTime = 0.26;
const windup = { charge: 0.62, quake: 1.05, sweep: 1.05, sonic: 1.2 };

function createWarning() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      radius: { value: 1 }, reach: { value: 0 }, angle: { value: 0 }, yaw: { value: 0 }, progress: { value: 0 },
    },
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 ground;
      uniform float yaw;
      void main() {
        float c = cos(yaw), s = sin(yaw);
        ground = mat2(c,s,-s,c) * vec2(position.x, -position.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 ground;
      uniform float radius, reach, angle, progress;
      void main() {
        vec2 p = ground;
        p.y -= clamp(p.y, 0., reach);
        float r = length(p);
        float a = atan(p.x, p.y);
        float edge = radius - r;
        if (angle > 0.) edge = min(edge, (angle - abs(a)) * r);
        if (edge < 0.) discard;
        float rim = 1. - smoothstep(0.045, 0.096, edge);
        float marks = (1. - smoothstep(.016,.042,abs(edge-.23))) * step(0.,cos(a*28.));
        float front = 1. - smoothstep(.02,.14,abs(r-radius*progress));
        float fill = .14 + progress*.15 + .1*step(r, radius*progress);
        float ink = rim + .68*marks + .79*front;
        gl_FragColor = vec4(mix(vec3(1.,.035,.018),vec3(3.,.79,.16),ink*.64), min(.96,fill+ink));
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2 * sonicRadius, 2 * sonicRadius, 80, 80), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.visible = false;
  mesh.renderOrder = 1;
  return mesh;
}

export type EnemyKind = MinionKind | "boss";

export interface Enemy {
  id: number;
  kind: EnemyKind;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  y: number;
  vy: number;
  yaw: number;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  dmg: number;
  atkRange: number;
  state: "idle" | "chase" | "windup" | "attack" | "recover" | "stun" | "dead";
  stateT: number;
  cd: number;
  slot: number;
  flash: number;
  bleedStacks: number;
  bleedT: number;
  aggro: boolean;
  /** 仇恨记忆剩余时间（秒）：脱离视野后仍会追一小段 */
  aggroT: number;
  /** 索敌半径 */
  detect: number;
  /** 侧向游走方向（±1）与换向计时 */
  strafe: number;
  strafeT: number;
  /** 被地形卡住的累计时间与脱困绕行方向 */
  blockedT: number;
  tangent: number;
  /** 本帧期望位移（用于判断是否被地形顶住） */
  wantMove: number;
  stride: ReturnType<typeof strideAt>;
  /** 状态异常 */
  status: StatusManager;
  /** 韧性（精英 / 头目）：未破防时免疫硬控 */
  poise: number;
  maxPoise: number;
  /** 破防眩晕剩余时间 */
  poiseBreakT: number;
  /** 韧性恢复延迟 */
  poiseRegenT: number;
  elite?: boolean;
  boss?: boolean;
  /** 首领当前读的招式（预警用） */
  bossMove?: BossMove;
  /** 首领变体：铁面判官 / 枯荣禅师 */
  bossVariant?: "judge" | "zen";
  /** 枯荣禅师阶段（1 / 2） */
  phase?: number;
  /** 破防虚弱剩余时间（禅宗师：双倍连携伤害） */
  weakT?: number;
  /** 练功木桩：不移动、不反击、不掉血，只吃伤害并累计 */
  dummy?: boolean;
  /** 木桩累计承伤 / 命中次数 */
  dummyTotal?: number;
  dummyHits?: number;
  /** 试炼木桩类型：普通 / 重甲铁木 / 轻身浮空 */
  dummyKind?: "normal" | "armor" | "light";
  lungeDir?: THREE.Vector3;
  baseColor: THREE.Color;
  timer: number;
  level: number;
  zoneId?: string;
  home: THREE.Vector3;
}

export interface HitOpts {
  crit?: boolean;
  forceCrit?: boolean;
  knock?: number;
  knockDir?: THREE.Vector3;
  lift?: number;
  /** 眩晕秒数 */
  stun?: number;
  /** 击飞初速（米/秒） */
  knockup?: number;
  /** 破甲时长 */
  armorBreak?: number;
  /** 迟缓时长 */
  slow?: number;
  /** 流血层数（每层提供 5% 攻击的每跳伤害） */
  bleed?: number;
  /** 削韧值（重击 / 破甲技专用） */
  poise?: number;
  /** 状态持续时间倍率（套路 6 重 +20% 等，与心法/被动相乘） */
  statusMul?: number;
  /** 是否重击 / 击飞技（降龙心法判定用） */
  heavy?: boolean;
  /** 牵引：朝某点的速度冲量 */
  pull?: { to: THREE.Vector3; force: number };
  color?: number;
  forceBackstab?: boolean;
  hitstop?: number;
  shake?: number;
}

interface Pool {
  kind: MinionKind;
  rig: EnemyRig;
  parts: { node: THREE.Mesh; mesh: THREE.InstancedMesh }[];
  enemies: Enemy[];
}

/**
 * 小怪基础数值
 * detect —— 索敌半径（米）。只认视野内的玩家，不会再出现「一进荒郊全图扑过来」
 * range  —— 攻击距离
 */
const KIND_STATS: Record<MinionKind, {
  hp: number; speed: number; dmg: number; range: number; detect: number;
  radius: number; scale: number; color: number;
  /** 韧性（0 = 无霸体） */
  poise?: number;
}> = {
  bandit: { hp: 56, speed: 3.5, dmg: 6, range: 1.9, detect: 6.2, radius: 0.5, scale: 1.0, color: 0xffffff },
  wolf: { hp: 42, speed: 4.9, dmg: 5, range: 1.8, detect: 7.6, radius: 0.55, scale: 1.0, color: 0xcfc9bd },
  archer: { hp: 46, speed: 3.1, dmg: 7, range: 9, detect: 9.4, radius: 0.45, scale: 1.0, color: 0xd8d2c0 },
  elite: { hp: 310, speed: 3.2, dmg: 13, range: 2.6, detect: 7.0, radius: 0.8, scale: 1.55, color: 0xffd0b0, poise: 90 },
  // ---- 黑风峡谷 ----
  brigand: { hp: 82, speed: 3.8, dmg: 9, range: 2.0, detect: 7.2, radius: 0.5, scale: 1.05, color: 0xffcfc0 },
  crossbow: { hp: 64, speed: 3.0, dmg: 10, range: 10.5, detect: 10.8, radius: 0.45, scale: 1.0, color: 0xd9d3c2 },
  judge: { hp: 520, speed: 2.9, dmg: 17, range: 2.9, detect: 8.6, radius: 0.9, scale: 1.62, color: 0xffc4a8, poise: 130 },
  // ---- 幽冥古刹 ----
  monk: { hp: 158, speed: 3.0, dmg: 12, range: 2.7, detect: 8.2, radius: 0.55, scale: 1.08, color: 0xe8d0a8, poise: 45 },
  taoist: { hp: 92, speed: 3.2, dmg: 11, range: 11.5, detect: 11.8, radius: 0.45, scale: 1.0, color: 0xc8c4e8, poise: 12 },
  bronze: { hp: 430, speed: 2.4, dmg: 18, range: 2.9, detect: 8.4, radius: 0.88, scale: 1.72, color: 0xffd88a, poise: 190 },
};

/** 远程类小怪 */
const isRanged = (k: MinionKind) => k === "archer" || k === "crossbow" || k === "taoist";

function minionWindup(e: Enemy) {
  return isRanged(e.kind as MinionKind) ? 0.62 : e.elite ? 0.56 : 0.46;
}

/** 脱战记忆：玩家跑出索敌圈后仍会继续追这么久 */
const AGGRO_HOLD = 6;

export class EnemyManager {
  game: Game;
  pools: Pool[] = [];
  list: Enemy[] = [];
  boss: Enemy | null = null;
  zones: { def: ZoneDef; timer: number }[] = [];
  bossRig: BossRig | null = null;
  /** 首领重生倒计时（秒） */
  private respawn = { judge: 0, zen: 0 };
  get bossRespawnT() {
    return this.respawn[this.game.scenes.current === "temple" ? "zen" : "judge"];
  }
  private readonly rigs = new Map<"judge" | "zen", BossRig>();
  private readonly warning = createWarning();
  private nextId = 1;
  private flashColor = new THREE.Color(0xffb0a0);
  private whiteColor = new THREE.Color(0xffffff);
  private warnColor = new THREE.Color(0xff4a3a);
  private stunColor = new THREE.Color(0xffd166);
  private slowColor = new THREE.Color(0x8fc8ff);
  private breakColor = new THREE.Color(0xff8a5a);

  // 狼：glTF 骨骼模型（每个实例独立克隆 + 动画混合器）
  private wolfProto: WolfProto | null = null;
  private wolfUnits = new Map<number, WolfUnit>();

  constructor(game: Game) {
    this.game = game;
    const caps: Record<string, number> = {
      bandit: 56, wolf: 56, archer: 40, elite: 12, brigand: 40, crossbow: 28, judge: 4,
    };
    const kinds: MinionKind[] = ["bandit", "wolf", "archer", "elite", "brigand", "crossbow", "judge", "monk", "taoist", "bronze"];
    for (const kind of kinds) {
      const cap = caps[kind] ?? 32;
      const rig = createMinionRig(kind);
      rig.root.scale.setScalar(KIND_STATS[kind].scale);
      const parts: Pool["parts"] = [];
      const colors = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      rig.root.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const mesh = new THREE.InstancedMesh(node.geometry, node.material, cap);
        mesh.count = 0;
        mesh.castShadow = true;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor = colors;
        mesh.frustumCulled = false;
        this.game.scene.add(mesh);
        parts.push({ node, mesh });
      });
      this.pools.push({ kind, rig, parts, enemies: [] });
    }

    // 异步载入恶狼模型；失败则继续用程序化低模狼
    loadWolf()
      .then((proto) => {
        this.wolfProto = proto;
        for (const e of this.list) if (e.kind === "wolf") this.ensureWolf(e);
      })
      .catch((err) => console.warn("[wolf] 模型加载失败，回退程序化低模", err));

    game.scene.add(this.warning);
  }

  private updateWarning(e: Enemy, move: BossMove, wind: number) {
    const mesh = this.warning, u = mesh.material.uniforms;
    // 预警铺在世界坐标的地形上，转向只旋转着色器内的判定图案。
    if (!mesh.visible || mesh.position.x !== e.pos.x || mesh.position.z !== e.pos.z) {
      mesh.position.set(e.pos.x, 0.18, e.pos.z);
      const v = mesh.geometry.attributes.position;
      for (let i = 0; i < v.count; i++) {
        v.setZ(i, this.game.scenes.groundAt(e.pos.x + v.getX(i), e.pos.z - v.getY(i)));
      }
      v.needsUpdate = true;
    }
    mesh.visible = true;
    u.yaw.value = e.yaw;
    u.radius.value = move === "sonic" ? sonicRadius : move === "sweep" ? sweepRadius :
      move === "charge" ? chargeRadius : quakeRadius;
    u.reach.value = move === "charge" ? chargeSpeed * attackTime : 0;
    u.angle.value = move === "sweep" ? sweepAngle / 2 : 0;
    u.progress.value = wind;
  }

  /* ---------------- 狼模型 ---------------- */
  private ensureWolf(e: Enemy) {
    if (!this.wolfProto) return null;
    let u = this.wolfUnits.get(e.id);
    if (u) return u;
    u = this.wolfProto.build();
    u.root.position.set(e.pos.x, this.game.scenes.groundAt(e.pos.x, e.pos.z), e.pos.z);
    u.root.rotation.y = e.yaw;
    this.wolfUnits.set(e.id, u);
    this.game.scene.add(u.root);
    return u;
  }

  private releaseWolf(id: number) {
    const u = this.wolfUnits.get(id);
    if (!u) return;
    this.wolfUnits.delete(id);
    this.game.scene.remove(u.root);
    u.mixer.stopAllAction();
    for (const m of u.mats) m.dispose();
  }

  private poseWolf(root: THREE.Group, e: Enemy, dt: number) {
    const leap = e.state === "attack" ? 1 - clamp(e.stateT / pounceTime, 0, 1) : 0;
    const y = this.game.scenes.groundAt(e.pos.x, e.pos.z) + e.y;
    root.position.set(e.pos.x, y + 0.43 * Math.sin(Math.PI * leap), e.pos.z);
    root.rotation.set(-0.23 * Math.sin(TAU * leap), modelYaw(e, dt), 0, "YXZ");
  }

  private syncWolves(dt: number) {
    if (!this.wolfProto) return;
    const p = this.game.player;
    for (const e of this.list) {
      if (e.kind !== "wolf" || e.state === "dead") continue;
      const u = this.ensureWolf(e);
      if (!u) continue;
      this.poseWolf(u.root, e, dt);

      const dist = Math.hypot(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
      let anim: WolfAnim = "idle";
      let rate = 1;
      if (e.state === "windup") { anim = "creep"; rate = 1.15; }
      else if (e.state === "attack") { anim = "run"; rate = 1.7; }
      else if (e.state === "stun") { anim = "idle"; rate = 1; }
      else if (e.aggro && dist > e.atkRange) { anim = "run"; rate = 1.05; }
      else if (e.aggro) { anim = "walk"; rate = 1.2; }
      playWolf(u, anim, e.state === "attack" ? 0.06 : 0.16, rate * e.status.speedMul);

      // 受击闪红 / 起手预警
      let er = 0, eg = 0, eb = 0;
      if (e.flash > 0) {
        er = e.flash * 0.34; eg = e.flash * 0.06; eb = e.flash * 0.04;
      } else if (e.state === "windup") {
        const total = minionWindup(e);
        const k = 1 - clamp(e.stateT / total, 0, 1);
        er = 0.03 + k * 0.13;
      }
      for (const m of u.mats) m.emissive.setRGB(er, eg, eb);

      u.mixer.update(dt);
    }
  }

  private poolOf(kind: MinionKind) {
    return this.pools.find((p) => p.kind === kind)!;
  }

  spawn(kind: MinionKind, pos: THREE.Vector3, level = 1, zoneId?: string): Enemy | null {
    const pool = this.poolOf(kind);
    const cap = pool.parts[0].mesh.instanceMatrix.count;
    if (pool.enemies.length >= cap) return null;
    let slot = 0;
    while (pool.enemies.some((e) => e.slot === slot)) slot++;
    const st = KIND_STATS[kind];
    const hpScale = 1 + (level - 1) * 0.45;
    const dmgScale = 1 + (level - 1) * 0.22;
    const e: Enemy = {
      id: this.nextId++,
      kind,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      y: 0, vy: 0,
      yaw: rand(0, TAU),
      radius: st.radius * (kind === "elite" || kind === "judge" ? 1.05 : 1),
      hp: st.hp * hpScale,
      maxHp: st.hp * hpScale,
      speed: st.speed * (kind === "elite" ? 0.85 : kind === "judge" ? 0.9 : 1),
      dmg: st.dmg * dmgScale,
      atkRange: st.range,
      detect: st.detect,
      state: "chase",
      stateT: 0,
      cd: rand(0.2, 1.2),
      slot,
      flash: 0,
      bleedStacks: 0,
      bleedT: 0,
      aggro: false,
      aggroT: 0,
      strafe: Math.random() < 0.5 ? -1 : 1,
      strafeT: rand(0.8, 2.2),
      blockedT: 0,
      tangent: Math.random() < 0.5 ? -1 : 1,
      wantMove: 0, stride: strideAt(pos.x, pos.z),
      status: new StatusManager(),
      poise: st.poise ?? 0,
      maxPoise: st.poise ?? 0,
      poiseBreakT: 0,
      poiseRegenT: 0,
      elite: kind === "elite" || kind === "judge",
      baseColor: new THREE.Color(st.color),
      timer: rand(0, 6),
      level,
      zoneId,
      home: pos.clone(),
    };
    pool.enemies.push(e);
    this.list.push(e);
    return e;
  }

  spawnBoss(pos: THREE.Vector3, hpScale = 1, variant: "judge" | "zen" = "judge") {
    if (this.bossRig) this.bossRig.root.visible = false;
    let rig = this.rigs.get(variant);
    if (!rig) {
      rig = createBoss(variant);
      this.rigs.set(variant, rig);
      this.game.scene.add(rig.root);
    }
    this.bossRig = rig;
    rig.root.visible = true;
    rig.crest.rotation.z = 0;
    const e: Enemy = {
      id: this.nextId++,
      kind: "boss",
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      y: 0, vy: 0,
      yaw: 0,
      radius: 1.4,
      hp: (variant === "zen" ? 2600 : 1800) * hpScale,
      maxHp: (variant === "zen" ? 2600 : 1800) * hpScale,
      bossVariant: variant,
      phase: 1,
      weakT: 0,
      speed: variant === "zen" ? 2.7 : 2.9,
      dmg: variant === "zen" ? 26 : 22,
      atkRange: 3.2,
      detect: 40,
      state: "chase",
      stateT: 0,
      cd: 1.4,
      slot: 0,
      flash: 0,
      bleedStacks: 0,
      bleedT: 0,
      aggro: true,
      aggroT: AGGRO_HOLD,
      strafe: 1,
      strafeT: 2,
      blockedT: 0,
      tangent: 1,
      wantMove: 0, stride: strideAt(pos.x, pos.z),
      status: new StatusManager(),
      poise: 220,
      maxPoise: 220,
      poiseBreakT: 0,
      poiseRegenT: 0,
      boss: true,
      baseColor: new THREE.Color(0xffffff),
      timer: 0,
      level: 5,
      home: pos.clone(),
    };
    this.boss = e;
    this.syncBoss(e, 0);
    this.list.push(e);
    this.respawn[variant] = 0;
    this.game.ui.bossHp(1);
    this.game.audio.roar();
    return e;
  }

  alive(): Enemy[] {
    return this.list.filter((e) => e.state !== "dead");
  }

  /** 练功木桩：不可见的受击靶（外观由场景单独搭建），只吃伤害、不掉血、不还手 */
  spawnDummy(pos: THREE.Vector3, radius = 0.62, variant: "normal" | "armor" | "light" = "normal"): Enemy | null {
    const e = this.spawn("bandit", pos, 1, "dummy");
    if (!e) return null;
    e.dummy = true;
    e.dummyKind = variant;
    e.dummyTotal = 0;
    e.dummyHits = 0;
    if (variant === "armor") {
      // 重甲铁木桩：极高韧性，破韧测试用
      e.maxPoise = 900;
      e.poise = 900;
    }
    if (variant === "light") {
      // 轻身浮空桩：受击极易击飞
      e.poise = 1;
      e.maxPoise = 1;
    }
    e.hp = e.maxHp = 9_999_999;
    e.aggro = false;
    e.aggroT = 0;
    e.state = "idle";
    e.radius = radius;
    e.speed = 0;
    e.dmg = 0;
    e.pos.copy(pos);
    e.home.copy(pos);
    return e;
  }

  /** 清掉所有练功木桩（切场景时重建） */
  removeDummies() {
    this.list = this.list.filter((e) => !e.dummy);
    for (const pool of this.pools) pool.enemies = pool.enemies.filter((e) => !e.dummy);
  }

  /** 载入生态刷新点：立即铺满，清空后 15 秒重生 */
  setZones(zones: ZoneDef[]) {
    this.clear();
    this.zones = zones.map((def) => ({ def, timer: 0 }));
    for (const z of this.zones) {
      for (let i = 0; i < z.def.count; i++) this.spawnInZone(z.def, true);
    }
  }

  private spawnInZone(def: ZoneDef, immediate = false) {
    const a = rand(0, Math.PI * 2);
    const r = rand(0.6, def.radius);
    const pos = new THREE.Vector3(def.pos.x + Math.cos(a) * r, 0, def.pos.z + Math.sin(a) * r);
    // 别卡在石头/竹子里
    this.game.scenes.collision.resolve(pos, 0.7, false);
    const x = pos.x, z = pos.z;
    const e = this.spawn(def.kind, pos, def.level, def.id);
    if (e && !immediate) {
      this.game.effects.ring(new THREE.Vector3(x, 0, z), 0.2, 1.5, 0x8f2f37, 0.55);
      this.game.effects.spark(new THREE.Vector3(x, 0.3, z), 6, 0x8f2f37, 3, 0.6);
    }
  }

  private updateZones(dt: number) {
    for (const z of this.zones) {
      const alive = this.list.filter((e) => e.zoneId === z.def.id && e.state !== "dead").length;
      if (alive <= 0) {
        z.timer += dt;
        if (z.timer >= 15) {
          z.timer = 0;
          for (let i = 0; i < z.def.count; i++) this.spawnInZone(z.def);
        }
      } else {
        z.timer = 0;
      }
    }
  }

  /** 已加载的狼模型实例数（调试用） */
  wolfCount() {
    return this.wolfUnits.size;
  }

  /** 当前处于仇恨状态的敌人数（调试用：验证索敌半径） */
  aggroCount() {
    return this.list.filter((e) => e.aggro && e.state !== "dead").length;
  }

  /** 最近精英/头目的状态（调试用） */
  eliteDebug(): string {
    const p = this.game.player.pos;
    let best: Enemy | null = null;
    let bd = 1e9;
    for (const e of this.list) {
      if (!e.elite && !e.boss) continue;
      const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) return "elite -";
    const e = best;
    const st = Object.keys(e.status.fx).join(",") || "-";
    return `elite ${e.kind} ${e.state} d=${bd.toFixed(1)} pos=${e.pos.x.toFixed(1)},${e.pos.z.toFixed(1)} sp=${e.speed.toFixed(1)} cd=${e.cd.toFixed(1)} agg=${e.aggro?1:0} y=${e.y.toFixed(2)} blk=${e.blockedT.toFixed(1)} poise=${e.poise.toFixed(0)}/${e.maxPoise} st=${st}`;
  }

  /** 最近敌人的状态（调试用） */
  nearDebug(): string {
    const p = this.game.player.pos;
    let best: Enemy | null = null;
    let bd = 1e9;
    for (const e of this.list) {
      if (e.state === "dead") continue;
      const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) return "near -";
    const e = best;
    const st = Object.keys(e.status.fx).join(",") || "-";
    return `near ${e.kind} ${e.state} d=${bd.toFixed(1)} y=${e.y.toFixed(2)} hp=${Math.round(e.hp)} st=${st}`;
  }

  /** 最近敌人的距离（调试用） */
  nearestDist() {
    const p = this.game.player.pos;
    let best = Infinity;
    for (const e of this.list) {
      if (e.state === "dead") continue;
      best = Math.min(best, Math.hypot(e.pos.x - p.x, e.pos.z - p.z));
    }
    return best;
  }

  /** 模型预览时隐藏全部敌兵 */
  setVisible(v: boolean) {
    for (const p of this.pools) for (const part of p.parts) part.mesh.visible = v;
    for (const u of this.wolfUnits.values()) u.root.visible = v;
    if (this.bossRig) this.bossRig.root.visible = v && !!this.boss;
    if (!v) this.warning.visible = false;
  }

  clear() {
    for (const id of [...this.wolfUnits.keys()]) this.releaseWolf(id);
    this.list.length = 0;
    this.zones.length = 0;
    for (const p of this.pools) {
      p.enemies.length = 0;
      for (const part of p.parts) part.mesh.count = 0;
    }
    if (this.bossRig) this.bossRig.root.visible = false;
    this.boss = null;
    this.warning.visible = false;
  }

  /* ---------------- 伤害 ---------------- */
  damage(e: Enemy, amount: number, opts: HitOpts = {}) {
    if (e.state === "dead") return;
    this.game.hits++;
    const s = rpgStore.getState();
    const ps = this.game.player.stats;
    // 当前运行的内功（InternalArtsConfig）：被动效果统一在此结算
    const ia = activeInternal(s);
    const iid = ia?.def.id ?? null;

    const isBackstab = opts.forceBackstab;
    const crit = opts.crit || opts.forceCrit || isBackstab;
    /** 目标是否处于僵直（惊雷诀的触发条件） */
    const staggered = e.status.stunned || e.status.airborne;

    // 追击词缀：对眩晕 / 击飞目标增伤
    if (staggered && ps.chaseBonus > 0) amount *= 1 + ps.chaseBonus;
    // 降龙心法：重击 / 击飞技伤害额外 +15%
    if (opts.heavy) amount *= internalHeavyMul(iid);
    // 玄冥血功：对拉扯 / 眩晕 / 破甲目标伤害 +25%
    amount *= internalVsStateMul(iid, {
      stunned: e.status.has("STUN"), pulled: e.status.has("PULL"), armorBroken: e.status.has("ARMOR_BREAK"),
    });

    // ---- 练功木桩：只结算数字，不减血、不还手 ----
    if (e.dummy) {
      let d = amount * e.status.dmgTakenMul;
      if (crit) d *= ps.critDmg;
      // 重甲铁木桩：削减韧性更快（便于观察破韧）
      if (e.dummyKind === "armor") {
        e.poise = Math.max(0, e.poise - 24);
        if (e.poise <= 0) {
          e.poise = e.maxPoise;
          this.game.showDamage(e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 2.1), "破 韧", "crit");
          this.game.audio.hit(true);
        }
      }
      if (e.dummyKind === "light") {
        e.y = Math.min(2.2, e.y + 0.32);
        e.flash = 1;
        this.game.showDamage(e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 2.4), "击 飞", "chain");
      }
      const dmg = Math.max(1, Math.round(d));
      e.flash = 1;
      e.dummyTotal = (e.dummyTotal ?? 0) + dmg;
      e.dummyHits = (e.dummyHits ?? 0) + 1;
      this.game.onDummyHit(e); // 木桩练功：每命中 10 次给予少量修为（带短时防刷）
      const hp = e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 1.35);
      this.game.effects.spark(hp, crit ? 10 : 5, 0xffe6b0, crit ? 7 : 5);
      this.game.showDamage(hp, `${dmg}`, crit ? "crit" : "");
      if (e.dummyHits % 5 === 0) {
        this.game.showDamage(hp.clone().setY(hp.y + 0.45), `累计 ${e.dummyTotal}`, "chain");
      }
      this.game.addHitstop(0.02);
      this.game.audio.hit(false);
      return;
    }

    // 执棍武僧架势格挡：正面减伤 50%（绕背 / 破韧 / 控制可破）
    if (e.kind === "monk" && e.state === "windup" && !staggered) {
      const vx = this.game.player.pos.x - e.pos.x;
      const vz = this.game.player.pos.z - e.pos.z;
      const len = Math.hypot(vx, vz) || 1;
      const dot = (vx / len) * Math.sin(e.yaw) + (vz / len) * Math.cos(e.yaw);
      if (dot > 0.35) {
        amount *= 0.5;
        this.game.showDamage(e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 2.0), "格挡", "");
      }
    }

    // 枯荣禅师破防虚弱：双倍承受
    if (e.weakT && e.weakT > 0) amount *= 2;

    // 破甲增伤 + Boss 减伤
    amount *= e.status.dmgTakenMul;
    // 命中积累战意
    this.game.addRage(crit ? 3 : 2);
    if (e.boss) amount *= 0.85;
    if (crit) {
      let cm = this.game.player.stats.critDmg
        + (isBackstab ? 0.6 : 0)
        + (staggered ? thunderCritDmg(s) : 0);
      // 玉女心经：对迟缓 / 流血目标的暴击伤害提升 25%
      cm *= internalCritDmgMul(iid, { slowed: e.status.has("SLOW"), bleeding: e.status.has("BLEED") });
      amount *= cm;
    }

    const dmg = Math.max(1, Math.round(amount));
    e.hp -= dmg;
    e.flash = 1;
    // 挨打必然记仇：即便玩家超出索敌圈，也会追一段
    e.aggro = true;
    e.aggroT = AGGRO_HOLD;

    // ---- 韧性：未破防时免疫硬控 ----
    if (e.maxPoise > 0 && e.poiseBreakT <= 0) {
      // 易筋经：对敌人韧性削减 +20%；套路 6 重：削韧 +20%（statusMul）
      e.poise -= (opts.poise ?? (crit ? 14 : 5)) * poiseDmgMul(s) * (opts.statusMul ?? 1)
        * (1 + ps.poiseBonus + (iid === "internal_shaolin" ? SHAOLIN_POISE : 0));
      e.poiseRegenT = 4;
      if (e.poise <= 0) this.breakPoise(e);
    }
    const guarded = e.maxPoise > 0 && e.poise > 0 && e.poiseBreakT <= 0;
    e.status.guarded = guarded;

    // ---- 状态异常 ----
    // 撼山功 × 套路 6 重（statusMul）
    const durMul = statusDurMul(s) * (opts.statusMul ?? 1);
    let resisted = false;
    if (opts.stun) {
      const dur = opts.stun * durMul;
      if (e.status.apply("STUN", { dur, ignoreGuard: !guarded })) {
        e.state = "stun";
        e.stateT = Math.max(e.stateT, dur);
      } else resisted = true;
    }
    if (opts.knockup) {
      const up = opts.knockup;
      if (e.status.apply("KNOCKUP", { dur: Math.max(0.65, up * 0.12) * durMul, vy: up, ignoreGuard: !guarded })) {
        e.vy = Math.max(e.vy, up);
        e.y = Math.max(e.y, 0.05);
        e.state = "stun";
        e.stateT = Math.max(e.stateT, 0.5);
      } else resisted = true;
    }
    if (opts.armorBreak) {
      e.status.apply("ARMOR_BREAK", { dur: opts.armorBreak * durMul, power: 0.3 });
    }
    if (opts.slow) e.status.apply("SLOW", { dur: opts.slow * durMul });
    if (opts.bleed) {
      // 毒经秘录：流血伤害 +35%（与装备词缀「流血锋芒」叠加）
      const bleedAmp = 1 + ps.bleedBonus + (iid === "internal_tangmen" ? TANGMEN_BLEED_BONUS : 0);
      const perTick = Math.max(2, amount * 0.12 * opts.bleed * bleedAmp);
      e.status.apply("BLEED", { dur: 4.5 * durMul, atk: perTick });
    }
    if (opts.pull) {
      e.status.apply("PULL", {
        dur: 0.5,
        dir: opts.pull.to.clone().sub(e.pos).setY(0),
        force: opts.pull.force,
      });
    }
    // 毒经秘录：攻击流血目标时有概率刷新其持续时间
    if (!opts.bleed && iid === "internal_tangmen" && e.status.has("BLEED")) {
      if (Math.random() < tangmenRefreshChance(ia?.layer ?? 1)) {
        const b = e.status.fx.BLEED;
        if (b) b.t = Math.max(b.t, 4.5 * durMul);
        this.game.effects.spark(
          e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 1.2), 4, 0x8fd66a, 3, 0.6, 0.9
        );
      }
    }
    void (opts.lift && !opts.knockup);

    // ---- 击退 / 浮空位移 ----
    if (e.y < 0.05) {
      const kd = opts.knockDir ?? this.game.player.dir;
      const k = (opts.knock ?? 0) * (e.boss ? 0.18 : e.elite ? 0.55 : 1);
      e.vel.addScaledVector(kd, k);
    } else if (opts.knock) {
      const kd = opts.knockDir ?? this.game.player.dir;
      e.vel.addScaledVector(kd, opts.knock * 0.5);
    }

    const isElite = e.elite || e.boss;
    const hitPos = e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + e.y + (e.boss ? 2.2 : isElite ? 1.6 : 1.05));
    this.game.effects.spark(hitPos, crit ? 12 : 6, opts.color ?? (isBackstab ? 0xffd166 : C.paperDim), crit ? 8 : 5.5);
    this.game.showDamage(hitPos, `${dmg}`, crit ? (isBackstab ? "backstab" : "crit") : "");
    // 修罗灭世功：暴击时额外爆发一次小额暗红真气伤害
    if (crit && iid === "internal_jilegu" && e.hp > 0) {
      const burst = Math.max(1, Math.round(dmg * JILEGU_CRIT_BURST));
      e.hp -= burst;
      const bp = hitPos.clone().setY(hitPos.y + 0.42);
      this.game.showDamage(bp, `${burst}`, "crit");
      this.game.effects.spark(bp, 8, 0xb01818, 6, 0.7, 1.1);
    }
    if (resisted) this.game.showDamage(hitPos.clone().setY(hitPos.y + 0.42), "霸体·免疫", "resist");
    this.game.audio.hit(crit || isElite);
    this.game.addHitstop(opts.hitstop ?? (crit ? 0.055 : 0.028));
    if (opts.shake) this.game.screenShake(opts.shake);

    // 吸血：装备词缀 + 修罗灭世功（8%）+ 饮血经（目标流血时生效）
    const ls = this.game.player.stats.lifesteal
      + (iid === "internal_jilegu" ? JILEGU_LIFESTEAL : 0)
      + (e.status.has("BLEED") ? bleedLifesteal(s) : 0);
    if (ls > 0) this.game.player.heal(dmg * ls, hitPos);
    // 嗜血夺魄：命中回气（静默，不刷屏）
    if (ps.hitQi > 0) {
      const p = this.game.player;
      if (p.qi < p.maxQi) p.qi = Math.min(p.maxQi, p.qi + ps.hitQi);
    }
    // 太极神功：每次命中敌人回复 2 点真气
    if (iid === "internal_wudang") {
      const p = this.game.player;
      if (p.qi < p.maxQi) p.qi = Math.min(p.maxQi, p.qi + WUDANG_HIT_QI);
    }

    if (e.hp <= 0) this.kill(e, s);
    else if (e.boss) this.game.onBossHp(e.hp / e.maxHp);
  }

  /** 韧性归零：3 秒破防眩晕 + 光环 */
  private breakPoise(e: Enemy) {
    const zen = e.bossVariant === "zen";
    const dur = zen ? 4 : 3;
    e.poise = 0;
    e.poiseBreakT = dur;
    e.poiseRegenT = 0;
    e.status.guarded = false;
    e.status.apply("STUN", { dur, ignoreGuard: true });
    e.state = "stun";
    e.stateT = dur;
    if (zen) e.weakT = dur;
    const y = e.elite ? 2.2 : 1.6;
    this.game.effects.ring(e.pos, 0.4, 3.4, 0xffd166, 0.7);
    this.game.effects.spark(e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + y), 22, 0xffd166, 8, 0.8, 1.2);
    this.game.showDamage(e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + y + 0.5), "破 防", "crit");
    this.game.audio.metal();
    this.game.screenShake(0.45);
  }

  /** 流血等持续伤害（不触发受击特效链） */
  private applyDot(e: Enemy, dmg: number) {
    if (e.state === "dead") return;
    e.hp -= dmg;
    this.game.showDamage(
      e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 1.2),
      `${Math.round(dmg)}`,
      "bleed"
    );
    this.game.effects.spark(e.pos.clone().setY(this.game.scenes.groundAt(e.pos.x, e.pos.z) + 0.9), 2, 0x8f2f37, 2, 1, 0.7);
    if (e.hp <= 0) this.kill(e, rpgStore.getState());
  }

  kill(e: Enemy, s = rpgStore.getState()) {
    e.state = "dead";
    e.hp = 0;
    // 图鉴 / 悬赏
    const killKind = e.boss ? "boss" : e.kind;
    codexKill(killKind);
    bountyEvent(e.boss ? "boss" : "kill", killKind);
    // 饮血经：击败带异常状态的敌人回气
    const hadStatus = Object.keys(e.status.fx).length > 0;
    if (hadStatus && bleedKillQi(s) > 0) {
      this.game.player.qi = Math.min(this.game.player.maxQi, this.game.player.qi + bleedKillQi(s));
      this.game.showDamage(e.pos.clone().setY(2.1), `+${bleedKillQi(s)} 真气`, "qi");
    }
    e.status.clear();
    const pos = e.pos.clone();
    this.game.effects.spark(pos.clone().setY(1.1), e.boss ? 40 : 16, e.boss ? 0xff9a3c : 0xc04851, 8, 0.8, e.boss ? 2 : 1);
    this.game.effects.ring(pos, 0.5, e.boss ? 4 : 1.6, e.boss ? 0xffb35a : 0x8f2f37, 0.5);
    if (e.boss) {
      this.game.screenShake(1.2);
      this.game.audio.roar();
      this.bossRig!.root.visible = false;
      this.boss = null;
      this.warning.visible = false;
      this.respawn[e.bossVariant ?? "judge"] = 90;
      this.dropBossLoot(pos);
      this.game.onBossHp(0);
    }
    // 玄冥血功：击败敌人回复 10% 气血
    if (activeInternal(s)?.def.id === "internal_jinyiwei" && !e.dummy) {
      const p = this.game.player;
      if (p.hp < p.maxHp) p.heal(p.maxHp * JINYIWEI_KILL_HEAL, pos.clone().setY(2.0));
    }
    this.game.onEnemyKilled(e);
    this.releaseWolf(e.id);
    this.list = this.list.filter((x) => x !== e);
    const pool = this.pools.find((p) => p.enemies.includes(e));
    if (pool) pool.enemies = pool.enemies.filter((x) => x !== e);
  }

  /** 黑风寨主掉落：史诗兵器 + 玄铁 + 铜钱 + 经验 */
  private dropBossLoot(pos: THREE.Vector3) {
    const g = this.game;
    const a = rand(0, TAU), r = rand(0.9, 1.9);
    const drop = pos.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    g.loot.spawn(drop, makeItem(undefined, 3, 6));
    addMaterial(12);
    addCopper(320);
    addExp(1200);
    addCultivation(Math.round(1200 * 0.6));
    g.toast("黑风寨主伏诛 · 玄铁 +12　铜钱 +320　修为 +720");
    g.showBanner("黑 风 寨 主 · 伏 诛");
  }

  /** 妖道法阵：玩家脚下预警 → 延迟爆发（减速 + 掉血） */
  private taoistSeal(e: Enemy) {
    const p = this.game.player;
    const at = p.pos.clone();
    this.game.effects.ring(at, 0.6, 3.0, 0xff3a22, 1.0);
    this.game.scheduler.after(0.95, () => {
      this.game.effects.ring(at, 0.4, 3.0, 0x8a6aff, 0.5);
      this.game.effects.spark(at.clone().setY(0.25), 18, 0x9a7aff, 7, 0.9);
      this.game.audio.slash(0.35, 2.2);
      if (Math.hypot(p.pos.x - at.x, p.pos.z - at.z) < 3.0 && !p.dead) {
        this.game.hurtPlayer(e.dmg * 0.8, at);
        p.status.apply("SLOW", { dur: 2.0 });
      }
    });
  }

  /* ---------------- 每帧更新 ---------------- */
  update(dt: number) {
    const p = this.game.player;
    const alive = this.list;
    const col = this.game.scenes.collision;

    this.respawn.judge = Math.max(0, this.respawn.judge - dt);
    this.respawn.zen = Math.max(0, this.respawn.zen - dt);

    // 把敌兵同步进碰撞世界，供玩家推挤（圆形身体）
    col.dynamic.length = 0;
    for (const e of alive) {
      if (e.state === "dead" || e.boss || e.dummy || e.y > 0.4) continue;
      col.dynamic.push({ x: e.pos.x, z: e.pos.z, r: e.radius });
    }

    // 分离（避免叠成一层）
    for (let i = 0; i < alive.length; i++) {
      const a = alive[i];
      if (a.boss) continue;
      for (let j = i + 1; j < alive.length; j++) {
        const b = alive[j];
        if (b.boss) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        const r = a.radius + b.radius;
        if (d2 < r * r && d2 > 1e-5) {
          const d = Math.sqrt(d2);
          const push = (r - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          a.pos.x -= nx * push; a.pos.z -= nz * push;
          b.pos.x += nx * push; b.pos.z += nz * push;
        }
      }
    }

    const halos = this.game.stunHalos;

    for (const e of alive) {
      if (e.state === "dead") continue;
      e.timer += dt;
      if (e.flash > 0) e.flash = Math.max(0, e.flash - dt * 5);
      // 木桩：不跑 AI、不吃状态、不衰减
      if (e.dummy) continue;

      // ---- 状态异常计时 / 流血跳伤 ----
      e.status.update(
        dt,
        (d) => this.applyDot(e, d),
        (type) => {
          if (type === "STUN" && e.state === "stun") e.state = "chase";
          if (type === "KNOCKUP" && e.y <= 0.02) e.state = "chase";
        }
      );
      if (e.hp <= 0) continue;
      const launch = e.status.consumeLaunch();
      if (launch > 0) {
        e.vy = Math.max(e.vy, launch);
        e.y = Math.max(e.y, 0.05);
      }
      const imp = e.status.consumeImpulse();
      if (imp) e.vel.addScaledVector(imp.dir, imp.force);

      // ---- 韧性恢复 ----
      if (e.maxPoise > 0) {
        if (e.poiseBreakT > 0) {
          e.poiseBreakT -= dt;
          if (e.poiseBreakT <= 0) {
            e.poise = Math.max(e.poise, e.maxPoise * 0.35);
            e.poiseRegenT = 0;
          }
        } else if (e.poise < e.maxPoise) {
          if (e.poiseRegenT > 0) e.poiseRegenT -= dt;
          else e.poise = Math.min(e.maxPoise, e.poise + e.maxPoise * 0.12 * dt);
        }
        e.status.guarded = e.poise > 0 && e.poiseBreakT <= 0;
      }

      if (e.status.stunned || e.status.airborne) {
        halos.show(e.id, e.pos, e.elite ? 2.4 : 1.85);
      }

      if (e.boss) {
        this.updateBoss(e, dt);
        this.syncBoss(e, dt);
        continue;
      }

      // 物理
      e.pos.addScaledVector(e.vel, dt);
      e.vel.multiplyScalar(Math.exp(-7 * dt));
      if (e.y > 0 || e.vy !== 0) {
        e.vy -= 30 * dt;
        e.y += e.vy * dt;
        if (e.y <= 0) {
          e.y = 0; e.vy = 0;
          this.game.effects.spark(e.pos.clone().setY(0.15), 5, 0xbbb5a6, 3, 0.5);
        }
      }
      e.pos.x = clamp(e.pos.x, -36, 36);
      e.pos.z = clamp(e.pos.z, -36, 36);
      const lim = this.game.scenes.playRadius;
      const rr = Math.hypot(e.pos.x, e.pos.z);
      if (rr > lim) {
        e.pos.x *= lim / rr;
        e.pos.z *= lim / rr;
      }

      const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z;
      const dist = Math.hypot(dx, dz);
      // 迟缓：动作与冷却都变慢
      const actMul = e.status.speedMul;
      e.cd -= dt * actMul;

      if (e.state === "stun") {
        e.stateT -= dt * actMul;
        if (e.stateT <= 0 && !e.status.stunned && !e.status.airborne) e.state = "chase";
        continue;
      }
      if (e.y > 0.4) continue;
      if (!e.status.canAct) continue;

      e.yaw = Math.atan2(dx, dz);

      if (e.state === "windup") {
        e.stateT -= dt * actMul;
        if (e.kind === "judge" && Math.random() < dt * 9) {
          // 红色地面预警圈
          this.game.effects.ring(e.pos, 4.6, 4.7, 0xff3a22, 0.55, 0, 0.1);
        }
        if (e.stateT <= 0) {
          e.state = "attack";
          e.stateT = e.kind === "wolf" ? pounceTime : minionAttack;
          if (isRanged(e.kind as MinionKind)) {
            const speed = e.kind === "crossbow" ? 22 : 16;
            this.game.projectiles.spawnArrow(
              e.pos.clone().setY(1.15), new THREE.Vector3(Math.sin(e.yaw), 0, Math.cos(e.yaw)),
              speed, e.dmg, "enemy"
            );
            this.game.audio.slash(0.5, e.kind === "crossbow" ? 1.8 : 1.5);
            e.cd = e.kind === "crossbow" ? rand(1.7, 2.3) : rand(1.45, 2.0);
          } else if (e.kind === "taoist") {
            // 幽蓝符箓 + 脚下法阵
            this.game.projectiles.spawnArrow(
              e.pos.clone().setY(1.18),
              new THREE.Vector3(Math.sin(e.yaw), 0, Math.cos(e.yaw)),
              15, e.dmg, "enemy", 0, undefined, { slow: 1.4 }
            );
            this.taoistSeal(e);
            this.game.audio.slash(0.4, 2.0);
            e.cd = rand(2.2, 2.9);
          } else if (e.kind === "monk") {
            // 执棍横扫：范围大
            if (dist < e.atkRange + 1.0) this.game.hurtPlayer(e.dmg, e.pos);
            this.game.effects.sweep(e.pos, e.yaw, e.atkRange + 0.6, Math.PI * 0.95, 0xc9a04e, 0.26);
            this.game.audio.slash(0.55, 1.0);
            e.cd = rand(1.0, 1.45);
          } else if (e.kind === "bronze") {
            // 重拳砸地：附带眩晕
            this.game.effects.ring(e.pos, 0.5, 3.4, 0xffc04a, 0.42);
            this.game.effects.spark(e.pos.clone().setY(0.2), 20, 0xffd88a, 8, 0.9, 1.4);
            this.game.screenShake(0.55);
            this.game.audio.ultimate("blast");
            if (dist < 3.5) {
              this.game.hurtPlayer(e.dmg * 1.2, e.pos);
              this.game.player.status.apply("STUN", { dur: 0.85, ignoreGuard: true });
              const away = new THREE.Vector3(dx, 0, dz).normalize();
              this.game.player.status.apply("KNOCKBACK", { dur: 0.3, dir: away, force: 10 });
            }
            e.cd = rand(2.2, 2.9);
          } else if (e.kind === "judge") {
            // 铁面判官：范围震地（起手时已给红色预警圈）
            const R = 4.6;
            this.game.effects.ring(e.pos, 0.6, R, 0xff3a22, 0.5);
            this.game.effects.spark(e.pos.clone().setY(0.2), 26, 0xffb35a, 9, 0.9, 1.6);
            this.game.screenShake(0.8);
            this.game.audio.ultimate("blast");
            if (dist < R) {
              this.game.hurtPlayer(e.dmg * 1.25, e.pos);
              const away = new THREE.Vector3(dx, 0, dz).normalize();
              this.game.player.status.apply("KNOCKBACK", { dur: 0.4, dir: away, force: 14 });
            }
            e.cd = rand(2.6, 3.4);
          } else if (e.kind === "wolf") {
            e.lungeDir = new THREE.Vector3(dx, 0, dz).normalize();
            e.cd = rand(0.7, 1.05);
            this.game.audio.slash(0.7, 1.4);
          } else {
            // 近战挥击
            if (dist < e.atkRange + 0.9) {
              this.game.hurtPlayer(e.dmg, e.pos);
              if (e.elite || e.boss) {
                // 精英贴身一击附带短控
                const away = new THREE.Vector3(-dx, 0, -dz).normalize();
                this.game.player.status.apply("STUN", { dur: 0.45, ignoreGuard: true });
                this.game.player.status.apply("KNOCKBACK", { dur: 0.3, dir: away, force: 8 });
                void away;
              }
            }
            this.game.effects.sweep(e.pos, e.yaw, e.atkRange + 0.4, Math.PI * 0.7, 0x8f2f37, 0.22);
            this.game.audio.slash(0.5, 0.9);
            if (e.elite) {
              this.game.effects.ring(e.pos, 0.4, 2.6, 0xc04851, 0.4);
            }
            e.cd = e.elite ? rand(1.25, 1.75) : rand(0.85, 1.3);
          }
        }
        continue;
      }

      if (e.state === "attack") {
        e.stateT -= dt * actMul;
        if (e.kind === "wolf" && e.lungeDir) {
          e.pos.addScaledVector(e.lungeDir, 16 * dt);
          if (dist < 1.5) this.game.hurtPlayer(e.dmg, e.pos);
        }
        if (e.stateT <= 0) e.state = "chase";
        continue;
      }

      // ---------- 感知：只有踏进索敌圈才会仇恨 ----------
      if (p.dead) {
        e.aggro = false;
      } else if (dist <= e.detect) {
        if (!e.aggro) {
          // 刚发现玩家：起手前给一点反馈，避免「无声贴脸」
          e.aggro = true;
          if (e.elite) this.game.effects.ring(e.pos, 0.2, 1.6, 0xc04851, 0.45);
        }
        e.aggroT = AGGRO_HOLD;
      } else if (e.aggro) {
        e.aggroT -= dt;
        // 追出两倍索敌圈，或记忆耗尽 → 脱战
        if (e.aggroT <= 0 || dist > e.detect * 2) e.aggro = false;
      }

      // 拴绳：被拖得离巢太远就强制脱战回防，避免整图怪被拉成一串
      const homeDist = Math.hypot(e.pos.x - e.home.x, e.pos.z - e.home.z);
      if (e.aggro && homeDist > e.detect * 1.7) e.aggro = false;

      // ---------- 行为决策 ----------
      let move = 0;        // 1 前压 / -1 后撤
      let strafe = 0;      // ±1 侧向绕圈
      if (e.aggro) {
        if (isRanged(e.kind as MinionKind)) {
          // 弩手被贴近会后跳拉开距离
          if (e.kind === "crossbow" && dist < 4.2 && e.cd <= 0 && e.y <= 0.05) {
            const away = new THREE.Vector3(-dx, 0, -dz).normalize();
            e.vel.addScaledVector(away, 13);
            e.vy = 4.6;
            e.y = Math.max(e.y, 0.05);
            e.cd = 1.5;
            this.game.effects.spark(e.pos.clone().setY(0.2), 6, 0xc9b48a, 4, 0.8);
            this.game.audio.dash();
            continue;
          }
          if (dist < 4.6) move = -1;              // 被贴近就拉开
          else if (dist > e.detect * 0.92) move = 1;
          else strafe = e.strafe;                 // 射程内保持游走，不停在原地
          if (e.cd <= 0 && dist < e.detect) {
            e.state = "windup"; e.stateT = minionWindup(e);
          }
        } else {
          if (dist > e.atkRange * 0.9) move = 1;
          else if (e.cd > 0.18) strafe = e.strafe; // 冷却中绕圈找角度，而不是站着挨打
          if (e.cd <= 0 && dist < e.atkRange + 0.5) {
            e.state = "windup"; e.stateT = minionWindup(e);
          }
        }
      } else if (homeDist > 1.2) {
        move = 1;                                  // 脱战后归位
      }

      // 走位向量：追击方向 / 回巢方向 + 侧移 + 卡墙绕行
      let dirX = 0, dirZ = 0;
      if (move !== 0) {
        if (e.aggro) {
          dirX = dx / (dist || 1);
          dirZ = dz / (dist || 1);
          if (move < 0) { dirX = -dirX; dirZ = -dirZ; }
        } else {
          const hx = e.home.x - e.pos.x, hz = e.home.z - e.pos.z;
          const hd = Math.hypot(hx, hz) || 1;
          dirX = hx / hd; dirZ = hz / hd;
        }
      }
      if (strafe !== 0 && dist > 0.001) {
        // 以「指向玩家的方向」为基准，取切向
        dirX += (-dz / dist) * strafe * 0.85;
        dirZ += (dx / dist) * strafe * 0.85;
      }

      // 卡墙脱困：连续被地形顶住时，沿切线绕过去
      e.strafeT -= dt;
      if (e.strafeT <= 0) {
        e.strafeT = rand(1.1, 2.4);
        if (Math.random() < 0.55) e.strafe = -e.strafe;
      }
      if (e.blockedT > 0.28 && dist > 0.001) {
        const k = Math.min(1, e.blockedT);
        dirX += (-dz / dist) * e.tangent * 1.5 * k;
        dirZ += (dx / dist) * e.tangent * 1.5 * k;
      }

      const len = Math.hypot(dirX, dirZ);
      if (len > 0.001 && !p.dead) {
        const sp = e.speed * (e.aggro ? 1 : 0.62) * e.status.speedMul;
        e.wantMove = sp * dt;
        e.pos.x += (dirX / len) * sp * dt;
        e.pos.z += (dirZ / len) * sp * dt;
      } else {
        e.wantMove = 0;
      }
      // 与玩家不重叠
      if (dist < p.radius + e.radius && dist > 0.001) {
        const push = (p.radius + e.radius - dist);
        e.pos.x -= (dx / dist) * push * 0.6;
        e.pos.z -= (dz / dist) * push * 0.6;
      }
    }

    // 统一解算静态障碍（石块 / 竹竿 / 建筑），避免穿模
    // 同时记录「想走却没走动」的情况，下一帧改用切线绕行
    for (const e of alive) {
      if (e.state === "dead" || e.boss || e.y > 0.35) continue;
      const px = e.pos.x, pz = e.pos.z;
      const want = e.wantMove;
      e.wantMove = 0;
      col.resolve(e.pos, e.radius, false);
      const moved = Math.hypot(e.pos.x - px, e.pos.z - pz);
      // 想走却几乎没挪动 → 判定被地形卡住，下一帧转切线绕行
      if (want > 0 && moved < want * 0.35) {
        e.blockedT = Math.min(1.6, e.blockedT + dt);
        if (e.blockedT > 0.9 && Math.random() < dt * 1.2) {
          e.tangent = -e.tangent;               // 死胡同就换个方向绕
        }
      } else {
        e.blockedT = Math.max(0, e.blockedT - dt * 3);
      }
    }

    this.syncWolves(dt);
    this.updateZones(dt);
    this.syncInstances(dt);
  }

  private syncBoss(e: Enemy, dt: number) {
    const rig = this.bossRig!;
    const zen = e.bossVariant === "zen", charged = e.state === "windup";
    const power = e.phase === 2 ? 1 : 0;
    if (zen) {
      rig.crest.rotation.z += dt * (0.24 + power * 0.58 + (charged ? 0.86 : 0));
      rig.crest.scale.setScalar(1 + 0.16 * power + 0.035 * Math.sin(e.timer * 4));
      rig.crest.material.emissive.setHex(power ? 0xff5420 : 0xffaa31);
      rig.crest.material.emissiveIntensity = 0.48 + power + (charged ? 1.1 : 0);
    } else {
      rig.crest.material.emissive.setHex(0xff4422);
      rig.crest.material.emissiveIntensity = charged ? 0.6 : 0;
    }
    rig.eyes.material.color.setHex(zen && !power ? 0xffb335 : 0xff3818).multiplyScalar(charged ? 7 : 3);
    const move = e.bossMove ?? "sweep";
    const sonic = move === "sonic";
    const elapsed = attackTime - e.stateT;
    const active = e.state === "attack" || (sonic && e.state === "chase" && elapsed < sonicDelay * 1.65);
    const wind = charged ? clamp(1 - e.stateT / windup[move], 0, 1) : active ? 1 : 0;
    const release = active ? elapsed / (sonic ? sonicDelay : attackTime) : 0;
    poseEnemy(rig, e, this.game.scenes.groundAt(e.pos.x, e.pos.z), dt, wind, release);
    rig.glow.material.opacity = charged ? 0.12 + wind * 0.28 : 0;
    if (charged) this.updateWarning(e, move, wind);
    else this.warning.visible = false;
  }

  private updateBoss(e: Enemy, dt: number) {
    const p = this.game.player;
    e.pos.addScaledVector(e.vel, dt);
    const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z;
    const dist = Math.hypot(dx, dz);
    if (e.state !== "attack") e.lungeDir = undefined;
    if (!e.lungeDir) e.yaw = Math.atan2(dx, dz);
    e.pos.y = this.game.scenes.groundAt(e.pos.x, e.pos.z);
    e.vel.multiplyScalar(Math.exp(-6 * dt));
    e.cd -= dt;
    e.stateT -= dt;
    if (e.weakT && e.weakT > 0) e.weakT = Math.max(0, e.weakT - dt);

    // 枯荣禅师：半血进二阶段
    if (e.bossVariant === "zen" && e.phase === 1 && e.hp < e.maxHp * 0.5) {
      e.phase = 2;
      e.poise = e.maxPoise;
      this.game.showBanner("枯 荣 之 怒");
      this.game.screenShake(1.0);
      this.game.effects.ring(e.pos, 1.0, 8.5, 0xff5a3c, 0.9);
      this.game.effects.spark(e.pos.clone().setY(2.4), 34, 0xffb35a, 10, 1.2, 1.6);
      this.game.audio.roar();
    }

    const zen = e.bossVariant === "zen";
    if (e.state === "stun") {
      e.bossMove = undefined;
      if (e.stateT <= 0) e.state = "chase";
      return;
    }

    // 首领招式：蓄力 → 地面预警涨满 → 落招
    if (e.state === "windup") {
      const move = e.bossMove ?? "sweep";
      if (e.stateT <= 0) {
        e.state = "attack";
        e.stateT = attackTime;
        if (move === "sonic") {
          // 全屏环形音波：靠闪避无敌帧 / 掠影步硬躲
          this.game.effects.seal(e.pos, sonicRadius, 0xff783d, 0.84);
          this.game.effects.ring(e.pos, 0.6, sonicRadius, 0xd84a3a, 0.9);
          this.game.audio.roar();
          this.game.screenShake(0.7);
          const pp = this.game.player;
          const origin = e.pos.clone(), dmg = e.dmg;
          this.game.scheduler.after(sonicDelay, () => {
            if (this.boss !== e || e.state === "dead") return;
            this.game.effects.ring(origin, 0.5, sonicRadius, 0xffcf87, 0.7);
            this.game.effects.spark(origin.clone().setY(origin.y + 1.4), 30, 0xffcf87, 8, 1.0, 1.5);
            const away = pp.pos.clone().sub(origin).setY(0);
            if (away.length() < sonicRadius) {
              this.game.hurtPlayer(dmg * 1.1, origin);
              if (away.lengthSq() > 1e-4) {
                pp.status.apply("KNOCKBACK", { dur: 0.4, dir: away.normalize(), force: 12 });
              }
            }
          });
          e.cd = 5.8;
        } else if (move === "quake") {
          // 震地：圆形范围
          this.game.effects.fracture(e.pos, quakeRadius, 0xff631d);
          this.game.effects.ring(e.pos, 0.6, quakeRadius, 0xff5a3c, 0.6);
          this.game.effects.spark(e.pos.clone().setY(e.pos.y + 0.2), 26, 0xd8a657, 9, 0.9, 1.6);
          this.game.screenShake(0.9);
          this.game.audio.ultimate("blast");
          if (dist < quakeRadius) this.game.hurtPlayer(e.dmg * 1.3, e.pos);
          e.cd = 2.4;
        } else if (move === "sweep") {
          // 横扫：前方扇形
          this.game.effects.sweep(e.pos, e.yaw, sweepRadius, sweepAngle, 0xff5a3c, 0.4);
          this.game.audio.slash(1.4, 0.7);
          const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
          const dot = dist > 0.01 ? ((p.pos.x - e.pos.x) / dist) * fx + ((p.pos.z - e.pos.z) / dist) * fz : 1;
          if (dist < sweepRadius && dot > Math.cos(sweepAngle / 2)) this.game.hurtPlayer(e.dmg, e.pos);
          e.cd = 1.9;
        } else {
          // 冲锋
          e.lungeDir = new THREE.Vector3(dx, 0, dz).normalize();
          e.cd = 2.6;
        }
      }
      return;
    }
    if (e.state === "attack") {
      if (e.lungeDir) {
        e.pos.addScaledVector(e.lungeDir, chargeSpeed * Math.min(dt, e.stateT + dt));
        if (Math.min(dist, Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z)) < chargeRadius) {
          this.game.hurtPlayer(e.dmg * 1.1, e.pos);
          e.lungeDir = undefined;
        }
      }
      if (e.stateT <= 0) { e.state = "chase"; e.lungeDir = undefined; }
      return;
    }

    if (e.aggro) {
      if (dist > 3.4) {
        e.pos.x += (dx / (dist || 1)) * e.speed * dt;
        e.pos.z += (dz / (dist || 1)) * e.speed * dt;
      } else if (e.cd <= 0) {
        if (zen && e.phase === 2 && Math.random() < 0.42) {
          e.bossMove = "sonic";
          e.state = "windup";
        } else {
          const roll = Math.random();
          e.bossMove = zen
            ? (roll < 0.3 ? "sweep" : roll < 0.72 ? "charge" : "quake")
            : (roll < 0.4 ? "quake" : roll < 0.78 ? "sweep" : "charge");
          e.state = "windup";
        }
        e.stateT = windup[e.bossMove];
      }
    }
  }

  private syncInstances(dt: number) {
    for (const { kind, rig, parts, enemies } of this.pools) {
      // 同一槽位的各个部件共用颜色，木桩和已有骨骼模型的狼不占绘制槽位。
      const batch = parts[0].mesh;
      let n = 0;
      for (const e of enemies) {
        if (e.dummy || (kind === "wolf" && this.wolfProto)) continue;
        const i = n++;
        const wind = e.state === "windup" ? 1 - e.stateT / minionWindup(e) : e.state === "attack" ? 1 : 0;
        if (kind === "wolf") {
          this.poseWolf(rig.root, e, dt);
        } else {
          const release = e.state === "attack" ? 1 - e.stateT / minionAttack : 0;
          poseEnemy(rig, e, this.game.scenes.groundAt(e.pos.x, e.pos.z), dt, wind, release);
        }
        rig.root.updateMatrixWorld(true);
        for (const { node, mesh } of parts) mesh.setMatrixAt(i, node.matrixWorld);

        const col = this.flashColor;
        if (e.flash > 0) {
          col.copy(this.whiteColor).lerp(this.warnColor, e.flash * 0.85);
          batch.setColorAt(i, col);
        } else if (e.status.stunned) {
          // 眩晕：泛金
          col.copy(e.baseColor).lerp(this.stunColor, 0.55);
          batch.setColorAt(i, col);
        } else if (e.status.has("SLOW")) {
          // 迟缓：泛青蓝
          col.copy(e.baseColor).lerp(this.slowColor, 0.35);
          batch.setColorAt(i, col);
        } else if (e.status.has("ARMOR_BREAK")) {
          // 破甲：泛赤
          col.copy(e.baseColor).lerp(this.breakColor, 0.3);
          batch.setColorAt(i, col);
        } else if (e.state === "windup") {
          col.copy(e.baseColor).lerp(this.warnColor, 0.3 + wind * 0.55);
          batch.setColorAt(i, col);
        } else {
          batch.setColorAt(i, e.baseColor);
        }
      }
      for (const { mesh } of parts) {
        mesh.count = n;
        if (n) mesh.instanceMatrix.needsUpdate = true;
      }
      if (n && batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }
  }
}

/* =======================================================================
 *  弹道系统（全部实例化）
 * ===================================================================== */
type ProjKind = "arrow" | "shuriken" | "orb" | "spear";

interface Projectile {
  kind: ProjKind;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  radius: number;
  dmg: number;
  owner: "player" | "enemy";
  slot: number;
  hit: Set<number>;
  pierce: number;
  gravity: number;
  spin: number;
  color: THREE.Color;
  /** 命中时附加的状态（击飞 / 迟缓 / 流血…） */
  extra?: HitOpts;
  /** 套路 9 重：投射物命中时的额外暴击率 */
  critBonus?: number;
  onHit?: (enemy: Enemy) => void;
  onExpire?: () => void;
}

export class ProjectileSystem {
  game: Game;
  private pools: Record<ProjKind, { mesh: THREE.InstancedMesh; items: Projectile[] }>;
  private tails: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  constructor(game: Game, arrowGeo: THREE.BufferGeometry, shurikenGeo: THREE.BufferGeometry) {
    this.game = game;
    const mk = (geo: THREE.BufferGeometry, cap: number, color: number, additive = false) => {
      const mat = new THREE.MeshStandardMaterial({
        color, vertexColors: !!geo.attributes.color, flatShading: true, metalness: 0.32, roughness: 0.4,
        emissive: additive ? new THREE.Color(color) : new THREE.Color(0x000000),
        emissiveIntensity: additive ? 1.2 : 0,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      this.game.scene.add(mesh);
      mesh.count = 0;
      return { mesh, items: [] as Projectile[] };
    };
    this.pools = {
      arrow: mk(arrowGeo, 72, 0xe8e2d2),
      shuriken: mk(shurikenGeo, 64, 0xd6dde3),
      orb: mk(new THREE.IcosahedronGeometry(0.18, 0), 32, 0xffd28a, true),
      spear: mk(new THREE.ConeGeometry(0.14, 1.18, 4), 8, 0xff9b69, true),
    };
    // 所有弹道共用一批渐隐的梭形轨迹，头部跟随弹道而非飞镖的自转。
    const tail = new THREE.ConeGeometry(1, 1, 5).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    const fade: number[] = [];
    for (let i = 0; i < tail.attributes.position.count; i++) {
      const k = 1 + tail.attributes.position.getZ(i);
      fade.push(k, k, k);
    }
    tail.setAttribute("color", new THREE.Float32BufferAttribute(fade, 3));
    const slots = Object.values(this.pools).reduce((sum, pool) => sum + pool.mesh.instanceMatrix.count, 0);
    this.tails = new THREE.InstancedMesh(tail, new THREE.MeshBasicMaterial({
      transparent: true, vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }), slots);
    this.tails.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tails.count = 0;
    this.tails.frustumCulled = false;
    game.scene.add(this.tails);
  }

  private add(kind: ProjKind, p: Omit<Projectile, "slot" | "hit"> & { hit?: Set<number> }) {
    const pool = this.pools[kind];
    if (pool.items.length >= pool.mesh.instanceMatrix.count) return null;
    let slot = 0;
    while (pool.items.some((i) => i.slot === slot)) slot++;
    const item: Projectile = { ...p, slot, hit: p.hit ?? new Set() };
    pool.items.push(item);
    return item;
  }

  spawnArrow(pos: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number, owner: "player" | "enemy", pierce = 0, onHit?: (e: Enemy) => void, extra?: HitOpts) {
    return this.add("arrow", {
      kind: "arrow", pos, vel: dir.clone().normalize().multiplyScalar(speed),
      life: 2.4, radius: 0.24, dmg, owner, pierce, gravity: 0, spin: 0,
      color: new THREE.Color(owner === "enemy" ? 0xff513b : 0xffcd67).multiplyScalar(1.95), onHit, extra,
    });
  }

  spawnShuriken(
    pos: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number,
    onHit?: (e: Enemy) => void, extra?: HitOpts, critBonus = 0
  ) {
    return this.add("shuriken", {
      kind: "shuriken", pos: pos.clone(), vel: dir.clone().normalize().multiplyScalar(speed),
      life: 1.8, radius: 0.3, dmg, owner: "player", pierce: 0, gravity: 0, spin: 26,
      color: new THREE.Color(0x28d9ff).multiplyScalar(2.5), onHit, extra, critBonus,
    });
  }

  spawnSpear(pos: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number, onHit?: (e: Enemy) => void, extra?: HitOpts) {
    return this.add("spear", {
      kind: "spear", pos: pos.clone(), vel: dir.clone().normalize().multiplyScalar(speed),
      life: 1.4, radius: 0.4, dmg, owner: "player", pierce: 3, gravity: 0, spin: 0,
      color: new THREE.Color(0xff481c).multiplyScalar(3), onHit, extra,
    });
  }

  spawnOrb(pos: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number) {
    return this.add("orb", {
      kind: "orb", pos: pos.clone(), vel: dir.clone().normalize().multiplyScalar(speed),
      life: 1.2, radius: 0.3, dmg, owner: "enemy", pierce: 0, gravity: 0, spin: 0,
      color: new THREE.Color(0xff9a3c),
    });
  }

  clear() {
    this.tails.count = 0;
    for (const k of Object.keys(this.pools) as ProjKind[]) {
      this.pools[k].items.length = 0;
      this.pools[k].mesh.count = 0;
    }
  }

  update(dt: number) {
    const enemies = this.game.enemies.alive();
    let tailIndex = 0;
    for (const k of Object.keys(this.pools) as ProjKind[]) {
      const pool = this.pools[k];
      for (let i = pool.items.length - 1; i >= 0; i--) {
        const p = pool.items[i];
        p.life -= dt;
        p.pos.addScaledVector(p.vel, dt);
        if (p.gravity) p.vel.y -= p.gravity * dt;

        let dead = p.life <= 0;
        if (!dead) {
          if (p.owner === "enemy") {
            const pl = this.game.player;
            if (Math.hypot(p.pos.x - pl.pos.x, p.pos.z - pl.pos.z) < pl.radius + p.radius && !pl.dead) {
              this.game.hurtPlayer(p.dmg, p.pos);
              dead = true;
            }
          } else {
            for (const e of enemies) {
              if (p.hit.has(e.id) || e.state === "dead") continue;
              const d = Math.hypot(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
              if (d < e.radius + p.radius) {
                p.hit.add(e.id);
                const dir = p.vel.clone().normalize();
                const venomBonus =
                  this.game.player.artVenomT > 0 ? this.game.player.artVenomCrit ?? 0.2 : 0;
                this.game.enemies.damage(e, p.dmg, {
                  knock: 4, knockDir: dir, color: p.color.getHex(),
                  crit: this.game.rollCrit(e, venomBonus + (p.critBonus ?? 0)),
                  ...(p.extra ?? {}),
                });
                if (p.onHit) p.onHit(e);
                if (p.pierce > 0) p.pierce--; else dead = true;
                break;
              }
            }
          }
        }
        if (p.pos.y < this.game.scenes.groundAt(p.pos.x, p.pos.z) + 0.1) {
          if (p.kind === "arrow" || p.kind === "shuriken") {
            this.game.effects.spark(p.pos, 4, 0xbfb8a6, 3);
            dead = true;
          }
        }
        if (dead) {
          if (p.onExpire) p.onExpire();
          pool.items.splice(i, 1);
        }
      }

      // 写实例矩阵
      let n = 0;
      for (const p of pool.items) {
        const d = this.dummy;
        d.position.copy(p.pos);
        const yaw = Math.atan2(p.vel.x, p.vel.z);
        const pitch = -Math.atan2(p.vel.y, Math.hypot(p.vel.x, p.vel.z));
        d.rotation.set(pitch, yaw, 0, "YXZ");
        const width = k === "spear" ? 0.18 : k === "arrow" ? 0.066 : 0.098;
        d.scale.set(width, width, k === "spear" ? 3.9 : k === "orb" ? 1 : 1.78);
        d.updateMatrix();
        this.tails.setMatrixAt(tailIndex, d.matrix);
        this.tails.setColorAt(tailIndex++, p.color);
        if (k === "shuriken") d.rotation.set(0.32, p.life * p.spin, 0);
        else if (k === "spear") d.rotation.x += Math.PI / 2;
        else if (k === "orb") d.rotation.set(p.life * 6, p.life * 8, 0);
        d.scale.setScalar(1);
        d.updateMatrix();
        pool.mesh.setMatrixAt(n, d.matrix);
        n++;
      }
      pool.mesh.count = n;
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
    this.tails.count = tailIndex;
    if (tailIndex) {
      this.tails.instanceMatrix.needsUpdate = true;
      this.tails.instanceColor!.needsUpdate = true;
    }
  }
}

