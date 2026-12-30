import * as THREE from "three";
import type { Game } from "./game";
import { attachUpgradeAura, createWeapon, type WeaponModel } from "./meshFactory";
import { WuxiaCharacterBuilder, type HeroRig, type PaletteKey } from "./WuxiaCharacterBuilder";
import { activeWeapon, gameStore, type Stats } from "./items";
import { maxHpOf, maxQiOf, playerStats, regenFactor, rpgStore } from "./rpg";
import { StatusManager } from "./status";
import { snowDmgMul, snowRank, snowWindow } from "./xinfa";
import { codexSeeAffixes, codexSeeWeapon } from "./codex";
import { buffBonus } from "./buff";
import { WEAPONS, type WeaponId } from "./palette";
import { angleLerp, clamp, damp, lerp, smoothstep, TAU } from "./mathx";
import {
  EMEI_HEAL_CD, EMEI_HEAL_PCT, EMEI_LOW_HP, JUNZITANG_MSPEED, SHAOLIN_DR,
  WUDANG_SHIELD_DR, WUDANG_SHIELD_DUR, activeInternal, wudangShieldChance,
} from "./InternalArtsConfig";

type AnimKind = "none" | "slash" | "swipe" | "thrust" | "shoot" | "slam" | "cast";

const GRIP: Record<WeaponId, { rot: [number, number, number]; pos: [number, number, number]; scale?: number }> = {
  greatsword: { rot: [1.62, 0, 0.12], pos: [0, -0.02, 0] },
  sword: { rot: [1.68, 0, 0.1], pos: [0, 0, 0] },
  odachi: { rot: [1.58, 0, 0.16], pos: [0, 0, 0] },
  katana: { rot: [1.72, 0, 0.1], pos: [0, 0, 0] },
  spear: { rot: [1.74, 0, 0], pos: [0, 0.05, 0] },
  // 弓：弓身平面垂直、弓弦朝身体一侧（+Z → 手背侧即内侧）
  bow: { rot: [Math.PI / 2, Math.PI, 0], pos: [0, 0.02, 0.02] },
  claw: { rot: [1.78, 0, 0], pos: [0, 0.05, 0] },
  shuriken: { rot: [0, 0, 0], pos: [0, 0, 0.12] },
  knuckles: { rot: [1.88, 0, 0], pos: [0, 0, 0.1] },
  dagger: { rot: [2.05, 0, 0], pos: [0, 0, 0] },
};

// 按脚踝目标反解两段腿骨。腿与髋是同级节点，屈膝时要同步降低腿根。
function placeFoot(
  thigh: THREE.Group, shin: THREE.Group, foot: THREE.Group,
  hip: number, x: number, z: number, lift: number, pivot: number
) {
  // 支撑脚反向补偿髋部的旋转，保持脚踝在地面上的位置。
  x += thigh.position.x * (Math.cos(pivot) - 1);
  z -= thigh.position.x * Math.sin(pivot);
  const a = -shin.position.y, b = -foot.position.y;
  const down = hip - 0.04 - lift;
  const d2 = x * x + down * down + z * z;
  const knee = Math.acos(clamp((d2 - a * a - b * b) / (2 * a * b), -1, 1));
  const bend = Math.atan2(b * Math.sin(knee), a + b * Math.cos(knee));
  thigh.position.y = hip;
  thigh.rotation.set(-Math.atan2(z, Math.hypot(x, down)) - bend, 0, Math.atan2(x, down), "ZXY");
  shin.rotation.x = knee;
  foot.rotation.set(-thigh.rotation.x - knee + lift * 0.9, 0, -thigh.rotation.z);
  if (pivot) foot.rotateY(pivot);
}

export class Player {
  game: Game;
  rig: HeroRig;
  pos = new THREE.Vector3(0, 0, 0);
  facing = 0;
  radius = 0.42;
  baseSpeed = 6.6;

  hp = 240;
  maxHp = 240;
  qi = 100;
  maxQi = 100;

  stats: Stats = playerStats(null);
  private offhand: WeaponModel | null = null;
  private gripPoint = new THREE.Vector3();
  private bowRotation = new THREE.Quaternion();
  weapons: [WeaponModel | null, WeaponModel | null] = [null, null];
  activeSlot: 0 | 1 = 0;

  dead = false;
  invuln = 0;
  hurtT = 99;

  // 轻功
  dashing = 0;
  dashCd = 0;
  dashDir = new THREE.Vector3(0, 0, 1);
  dashSpeed = 30;
  /** 掠影步后的移速加成剩余时间 */
  boostT = 0;
  afterT = 0;

  /** 武学套路临时增益：增攻 / 护体减伤 / 韧性 / 淬毒 */
  artAtkT = 0;
  artAtkMul = 0;
  artGuardT = 0;
  artGuardDr = 0;
  artPoiseT = 0;
  artVenomT = 0;
  artVenomCrit = 0.2;
  /** 内功临时状态：太极神功真气护盾剩余时间 / 玉女心经回春冷却 */
  internalShieldT = 0;
  emeiHealCd = 0;

  // 攻击动画
  anim: AnimKind = "none";
  animT = 0;
  animDur = 0.4;
  animSide = 1;
  jumpY = 0;
  private guard = 0;
  private impactPhase = 0.35;
  private stepPhase = 0;
  private stepZ = 0;
  private stepX = 0;
  private dashPose = 0;
  private pivot: { from: number; arc: number; t: number } | null = null;
  private turn = 0;
  private shoulderTurn = 0;

  // 弓蓄力
  drawing = false;
  drawT = 0;

  // 跳斩 / 冲锋等位移
  leap: { from: THREE.Vector3; to: THREE.Vector3; H: number; t: number; dur: number } | null = null;

  /** 状态异常（眩晕 / 迟缓 / 流血 / 破甲 …） */
  readonly status = new StatusManager();
  /** 踏雪无痕：闪避后可用窗口（秒） */
  snowT = 0;

  // 隐匿
  stealthT = 0;
  private savedOpacity: { mat: THREE.Material; op: number; tr: boolean; depthWrite: boolean }[] = [];

  // 速度（供二级动画使用）
  readonly velocity = new THREE.Vector3();
  private prevPos = new THREE.Vector3();
  palette: PaletteKey = "wanderer";
  /** 调试预览：原地环绕 + 模拟奔跑飘动 */
  preview = false;

  constructor(game: Game) {
    this.game = game;
    this.rig = new WuxiaCharacterBuilder(this.palette).build();
    this.rig.armR.rotation.order = this.rig.armL.rotation.order = "YXZ";
    game.scene.add(this.rig.root);
    this.equip(this.activeSlot, true);
    this.pos.set(0, this.game.scenes.groundAt(0, 0), 0);
    this.prevPos.copy(this.pos);
  }

  /** 一键换肤 */
  setPalette(key: PaletteKey) {
    this.palette = key;
    this.rig.setPalette(key);
  }

  setOutline(on: boolean) {
    this.rig.setOutline(on);
  }

  get dir() {
    return new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
  }

  get cutting() {
    if (this.anim !== "slash") return false;
    const t = (1 - this.animT / this.animDur) / this.impactPhase;
    return t >= 0.64 && t <= 1.38;
  }

  get weapon(): WeaponModel | null {
    return this.weapons[this.activeSlot];
  }

  /* ---------------- 装备 / 易武 ---------------- */
  equip(slot: 0 | 1, silent = false, makeActive = true) {
    const st = gameStore.getState();
    const item = st.slots[slot];
    const prevSlot = this.activeSlot;
    if (makeActive) {
      gameStore.setState({ active: slot });
      this.activeSlot = slot;
    }

    if (slot !== this.activeSlot) {
      this.refreshStats();
      return;
    }
    const hidden = this.savedOpacity.length > 0;
    if (hidden) this.setStealth(false);
    const previous = this.weapons[prevSlot];
    if (previous) this.disposeModel(previous);
    if (this.offhand) this.disposeModel(this.offhand);
    this.weapons[prevSlot] = this.offhand = null;

    const id: WeaponId = item?.weaponId ?? "greatsword";
    this.guard = 0;
    if (this.anim === "slash") this.anim = "swipe";
    this.game.trailTimer = 0;
    this.game.trail.clear();
    this.game.trail.color.set(WEAPONS[id].accent);
    this.drawing = false;
    this.drawT = 0;
    const mount = (leftHand: boolean) => {
      const model = createWeapon(id, { leftHand });
      const grip = GRIP[id];
      model.group.rotation.set(...grip.rot);
      model.group.position.set(...grip.pos);
      if (grip.scale) model.group.scale.multiplyScalar(grip.scale);
      const socket = leftHand ? this.rig.sockets.handL : this.rig.sockets.handR;
      socket.add(model.group);
      attachUpgradeAura(model, item?.plus ?? 0);
      return model;
    };
    this.weapons[slot] = mount(false);
    if (id === "dagger" || id === "knuckles") this.offhand = mount(true);
    if (hidden) this.setStealth(true);
    this.refreshStats();
    // 图鉴：兵器与词缀
    if (item) {
      codexSeeWeapon(item.weaponId);
      codexSeeAffixes(item.affixes.map((a) => a.key));
    }
    if (!silent) {
      this.game.onWeaponSwapped();
    }
  }

  private disposeModel(m: WeaponModel) {
    m.group.removeFromParent();
    m.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh || (o as THREE.Line).isLine) {
        mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((x) => x.dispose());
      }
    });
  }

  private tintBlade(rarity: number) {
    const colors = [0xd8dde3, 0xd6e8d2, 0xcadcff, 0xe3ccff, 0xffd6a0];
    for (const w of [this.weapon, this.offhand]) {
      w?.bladeMats.forEach((m) => {
        m.emissive = new THREE.Color(colors[rarity]).multiplyScalar(0.05 + rarity * 0.1);
      });
    }
  }

  /** 重新计算装备词缀 + 四维加点带来的属性，并同步气血 / 真气上限 */
  refreshStats() {
    const item = gameStore.getState().slots[this.activeSlot] ?? null;
    this.stats = playerStats(item);
    // 双兵共鸣的常驻加成（初始化早期可能尚未就绪）
    const rs = this.game.resonance;
    if (rs) {
      this.stats.mspeed += rs.mspeed;
      this.stats.crit = Math.min(0.95, this.stats.crit + rs.crit);
      this.stats.qiregen += rs.qiRegen;
    }
    // 丹药临时增益
    const bb = buffBonus();
    this.stats.atkMul += bb.atkMul;
    this.stats.crit = Math.min(0.95, this.stats.crit + bb.crit);
    this.stats.defense += bb.defense;
    this.stats.mspeed += bb.mspeed;
    // 武学套路增攻（叫花睡梦等）
    if (this.artAtkT > 0) this.stats.atkMul += this.artAtkMul;
    // 内功被动：明玉功移速 +15%（其余常驻属性在 playerStats → augmentStats 结算；毒经流血加成在暴击/流血结算处）
    const ia = activeInternal(rpgStore.getState());
    if (ia?.def.id === "internal_junzitang") this.stats.mspeed += JUNZITANG_MSPEED;
    const mh = maxHpOf();
    const mq = maxQiOf();
    const dh = mh - this.maxHp;
    this.maxHp = mh;
    this.maxQi = mq;
    if (dh > 0) this.hp += dh;
    this.hp = Math.min(this.hp, this.maxHp);
    this.qi = Math.min(this.qi, this.maxQi);
    this.tintBlade(item?.rarity ?? 0);
  }

  /* ---------------- 轻功 ---------------- */
  /**
   * 位移：power = 1 普通轻功闪避；power = 2 掠影步（耗真气更多、更远、无敌更久 + 移速加成）
   */
  tryDash(dir: THREE.Vector3, power = 1) {
    if (this.dashCd > 0 || this.dead) return false;
    const qiCost = power > 1 ? 22 : 8;
    if (this.qi < qiCost) return false;
    this.dashing = power > 1 ? 0.32 : 0.17;
    this.dashSpeed = power > 1 ? 24 : 30;
    this.dashCd = power > 1 ? 3.2 : 1.05;
    this.invuln = power > 1 ? 0.55 : 0.34;
    this.qi -= qiCost;
    this.dashDir.copy(dir.lengthSq() > 0.01 ? dir.clone().normalize() : this.dir);
    this.afterT = 0;
    this.anim = "none";
    this.game.audio.dash();
    this.game.effects.ring(this.pos, 0.4, power > 1 ? 2.8 : 1.9, power > 1 ? 0x9ad0ff : 0xdfe8e4, 0.45);
    if (power > 1) {
      this.boostT = 2.5;
      this.game.effects.spark(this.pos.clone().setY(1.0), 18, 0x9ad0ff, 6, 0.8, 1.3);
      this.game.toast("掠影步");
    }
    if (snowRank(rpgStore.getState()) > 0) this.snowT = snowWindow(rpgStore.getState());
    return true;
  }

  startAnim(kind: AnimKind, dur: number, side = 1, impact = dur * 0.35) {
    if (kind === "slash") this.game.trail.clear();
    this.anim = kind;
    this.animDur = dur;
    this.animT = dur;
    this.animSide = side;
    this.impactPhase = impact / dur;
  }

  /** 抛物线跃向目标点（y(t) = 4H·t(1-t)） */
  leapTo(target: THREE.Vector3, H: number, dur: number) {
    this.leap = {
      from: new THREE.Vector3(this.pos.x, 0, this.pos.z),
      to: new THREE.Vector3(target.x, 0, target.z),
      H, t: 0, dur,
    };
    this.invuln = Math.max(this.invuln, dur + 0.12);
    this.game.effects.ring(this.pos, 0.3, 1.8, 0xffd166, 0.35);
  }

  heal(v: number, at?: THREE.Vector3) {
    if (this.dead) return;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + v);
    if (at && this.hp - before >= 1) {
      this.game.showDamage(at.clone().setY(1.9), `+${Math.round(this.hp - before)}`, "heal");
    }
  }

  takeDamage(amount: number, from?: THREE.Vector3) {
    if (this.dead || this.invuln > 0) return;
    const def = this.stats.defense;
    // 武学套路护体（揽雀尾 / 如封似闭）：按比例减伤
    const guarded = this.artGuardT > 0 ? amount * (1 - this.artGuardDr) : amount;
    // 内功减伤：易筋经恒定 -15%；太极神功受击概率凝成 4 秒真气护盾（护盾期间 -15%）
    const ia = activeInternal(rpgStore.getState());
    let inc = 1;
    if (ia?.def.id === "internal_wudang") {
      if (this.internalShieldT <= 0 && Math.random() < wudangShieldChance(ia.layer)) {
        this.internalShieldT = WUDANG_SHIELD_DUR;
        this.game.effects?.ring?.(this.pos, 0.4, 2.0, 0x9fe8ff, 0.5);
        this.game.showDamage?.(this.pos.clone().setY(2.2), "真气护盾", "qi");
      }
      if (this.internalShieldT > 0) inc *= 1 - WUDANG_SHIELD_DR;
    } else if (ia?.def.id === "internal_shaolin") {
      inc *= 1 - SHAOLIN_DR;
    }
    const dmg = Math.max(1, Math.round(guarded * inc * (20 / (20 + def))));
    this.hp -= dmg;
    this.invuln = 0.55;
    this.hurtT = 0;
    this.rig.flashHit();
    this.game.audio.hurt();
    this.game.screenShake(0.5);
    this.game.showDamage(this.pos.clone().setY(1.9), `-${dmg}`, "player");
    this.game.ui.flashHurt();
    if (from) {
      const dir = this.pos.clone().sub(from).setY(0).normalize();
      this.pos.addScaledVector(dir, 0.6);
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.game.onPlayerDeath();
    }
  }

  /** 流血等持续伤害（不吃无敌帧） */
  private takeDot(dmg: number) {
    if (this.dead) return;
    this.hp -= dmg;
    this.game.showDamage(this.pos.clone().setY(1.9), `-${Math.round(dmg)}`, "bleed");
    this.game.effects.spark(this.pos.clone().setY(1.2), 2, 0x8f2f37, 2, 1, 0.7);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.game.onPlayerDeath();
    }
  }

  /** 踏雪无痕：本击是否触发（消耗窗口） */
  consumeSnow() {
    if (this.snowT <= 0) return false;
    this.snowT = 0;
    return true;
  }

  get snowDmg() {
    return snowDmgMul(rpgStore.getState());
  }

  setStealth(on: boolean) {
    if (on) {
      this.savedOpacity = [];
      this.rig.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          const mat = m.material as THREE.MeshStandardMaterial;
          if (!this.savedOpacity.some((s) => s.mat === mat)) {
            this.savedOpacity.push({ mat, op: mat.opacity, tr: mat.transparent, depthWrite: mat.depthWrite });
          }
          mat.transparent = true;
          mat.opacity = 0.25;
          mat.depthWrite = false;
        }
      });
    } else {
      for (const s of this.savedOpacity) {
        const mat = s.mat as THREE.MeshStandardMaterial;
        mat.opacity = s.op;
        mat.transparent = s.tr;
        mat.depthWrite = s.depthWrite;
      }
      this.savedOpacity = [];
    }
  }

  /* ---------------- 每帧 ---------------- */
  update(dt: number, move: THREE.Vector3, aimAngle: number, moving: boolean) {
    if (this.dead) {
      this.rig.root.rotation.z = damp(this.rig.root.rotation.z, -1.2, 6, dt);
      this.rig.root.position.set(this.pos.x, this.game.scenes.groundAt(this.pos.x, this.pos.z), this.pos.z);
      return;
    }

    // 调试预览：原地环绕 + 模拟奔跑，展示呼吸 / 飘动 / 配色
    if (this.preview) {
      this.invuln = 1;
      this.facing += dt * 0.85;
      this.anim = "none";
      this.jumpY = 0;
      this.pos.y = this.game.scenes.groundAt(this.pos.x, this.pos.z);
      this.rig.root.position.set(this.pos.x, this.pos.y, this.pos.z);
      this.animate(dt, true, this.facing);
      return;
    }

    this.dashCd = Math.max(0, this.dashCd - dt);
    this.boostT = Math.max(0, this.boostT - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    if (this.artAtkT > 0) {
      this.artAtkT = Math.max(0, this.artAtkT - dt);
      if (this.artAtkT === 0) this.refreshStats();
    }
    this.artGuardT = Math.max(0, this.artGuardT - dt);
    this.artPoiseT = Math.max(0, this.artPoiseT - dt);
    this.artVenomT = Math.max(0, this.artVenomT - dt);
    this.internalShieldT = Math.max(0, this.internalShieldT - dt);
    this.emeiHealCd = Math.max(0, this.emeiHealCd - dt);
    this.dashing = Math.max(0, this.dashing - dt);
    this.snowT = Math.max(0, this.snowT - dt);

    // 玉女心经：气血低于 40% 时自动回复 15% 气血（冷却 30 秒）
    {
      const ia = activeInternal(rpgStore.getState());
      if (ia?.def.id === "internal_emei" && this.emeiHealCd <= 0 && this.hp > 0 && this.hp < this.maxHp * EMEI_LOW_HP) {
        this.emeiHealCd = EMEI_HEAL_CD;
        this.heal(this.maxHp * EMEI_HEAL_PCT);
        this.game.showDamage?.(this.pos.clone().setY(2.25), "玉女·回春", "heal");
        this.game.effects?.ring?.(this.pos, 0.4, 2.2, 0xffc0d8, 0.6);
        this.game.effects?.spark?.(this.pos.clone().setY(1.2), 14, 0xffc0d8, 6, 0.8, 1.1);
      }
    }

    // ---- 状态异常 ----
    this.status.update(dt, (d) => this.takeDot(d));
    const imp = this.status.consumeImpulse();
    if (imp) {
      this.pos.addScaledVector(imp.dir, imp.force * dt * 6);
    }

    // 脱战回复（5 秒未受伤）：归元诀翻倍
    const outOfCombat = this.hurtT > 5;
    const regen = outOfCombat ? regenFactor() : 1;
    this.qi = Math.min(this.maxQi, this.qi + this.stats.qiregen * regen * dt);
    this.hurtT += dt;
    if (outOfCombat && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.018 * regen * dt);
    }
    // 眩晕：禁止移动与出招（仍受重力/外力）
    const canAct = this.status.canAct;

    // 朝向：鼠标指向（施法/攻击时立即对齐）
    if (this.dashing <= 0) {
      const rate = this.anim !== "none" ? 18 : 13;
      this.facing = angleLerp(this.facing, aimAngle, Math.min(1, rate * dt));
    } else {
      this.facing = Math.atan2(this.dashDir.x, this.dashDir.z);
    }

    // 位移
    const speed = this.baseSpeed * (1 + this.stats.mspeed) * this.status.speedMul * (this.boostT > 0 ? 1.3 : 1);
    if (this.leap) {
      const L = this.leap;
      L.t += dt;
      const k = clamp(L.t / L.dur, 0, 1);
      this.pos.x = L.from.x + (L.to.x - L.from.x) * k;
      this.pos.z = L.from.z + (L.to.z - L.from.z) * k;
      this.jumpY = 4 * L.H * k * (1 - k);
      if (k >= 1) {
        this.jumpY = 0;
        this.leap = null;
      }
    } else if (this.dashing > 0) {
      this.pos.addScaledVector(this.dashDir, this.dashSpeed * dt);
      this.afterT -= dt;
      if (this.afterT <= 0) {
        this.afterT = 0.035;
        this.game.effects.afterimage(this.rootPos(), this.facing, 0x33414d, 0.4);
      }
    } else if (!canAct) {
      // 被控住时无法移动
    } else if (this.anim === "none" || this.anim === "shoot") {
      this.pos.addScaledVector(move, speed * dt);
    } else {
      this.pos.addScaledVector(move, speed * 0.32 * dt);
    }
    // 场景碰撞（空中跃击不参与，落地后一并解决）
    if (!this.leap) this.game.scenes.collision.resolve(this.pos, this.radius);

    // 边界
    const limit = this.game.scenes.playRadius;
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > limit) {
      this.pos.x *= limit / r;
      this.pos.z *= limit / r;
    }
    this.pos.y = this.game.scenes.groundAt(this.pos.x, this.pos.z);
    this.rig.root.position.set(this.pos.x, this.pos.y + this.jumpY, this.pos.z);
    this.animate(dt, moving, aimAngle);
  }

  private rootPos() {
    return new THREE.Vector3(this.pos.x, this.pos.y, this.pos.z);
  }

  // facing 仍负责瞄准和命中，模型在原地转身时分两拍换支撑脚。
  private turnBody(dt: number, aim: number, running: boolean) {
    const root = this.rig.root;
    const from = root.rotation.y;
    const combat = this.anim !== "none" || this.drawing;
    if (this.preview || this.dashing || this.leap || this.pos.distanceToSquared(this.prevPos) > 4) {
      this.pivot = null;
      this.turn = this.shoulderTurn = 0;
      root.rotation.y = this.facing;
      return 0;
    }

    const gap = angleLerp(from, this.facing, 1) - from;
    if (running || combat) {
      this.pivot = null;
      root.rotation.y += gap * (1 - Math.exp(-(combat ? 32 : 18) * dt));
    } else {
      if (!this.pivot && Math.abs(gap) > 0.42) {
        const target = gap + angleLerp(this.facing, aim, 1) - this.facing;
        const arc = clamp(target, -Math.PI / 2, Math.PI / 2);
        if (Math.abs(arc) > 0.42) this.pivot = { from, arc, t: 0 };
      }
      const step = this.pivot;
      if (step) {
        // 鼠标回拉时沿原路收脚，不必先把这一拍转完。
        const mid = step.from + step.arc / 2;
        const back = (angleLerp(mid, aim, 1) - mid) * step.arc < 0;
        step.t = clamp(step.t + (back ? -dt : dt) / 0.18, 0, 1);
        root.rotation.y = step.from + step.arc * smoothstep(0, 1, step.t);
        if (step.t === 0 || step.t === 1) this.pivot = null;
      }
    }
    const delta = root.rotation.y - from;
    this.turn = damp(this.turn, dt ? clamp(delta / (dt * 10), -1, 1) : 0, 21, dt);
    return clamp(gap - delta, -1.1, 1.1);
  }

  private animate(dt: number, moving: boolean, aim: number) {
    const rig = this.rig;

    // 速度（世界坐标），供二级动画做滞后飘动
    const inv = dt > 0 ? 1 / dt : 0;
    if (this.preview) {
      this.velocity.set(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(6.4);
    } else {
      this.velocity.set(
        (this.pos.x - this.prevPos.x) * inv,
        0,
        (this.pos.z - this.prevPos.z) * inv
      );
      if (this.velocity.length() > 30) this.velocity.setLength(30);
    }
    const running = moving && !this.dashing && !this.leap && this.velocity.lengthSq() > 0.01;
    const look = this.turnBody(dt, aim, running);
    this.prevPos.copy(this.pos);
    const heading = rig.root.rotation.y;
    rig.updateSecondary(dt, this.velocity, running, heading, this.turn);

    const auraMat = rig.aura.material as THREE.MeshBasicMaterial;
    auraMat.opacity = Math.max(0, auraMat.opacity - dt * 2.6);
    rig.aura.scale.setScalar(1 + (1 - auraMat.opacity) * 0.4);

    // 步频按实际位移推进，碰墙、减速和边走边打都不再原地踏步。
    const moveSpeed = running ? this.velocity.length() : 0;
    const reach = 0.16 + 0.3 * Math.min(1, moveSpeed / this.baseSpeed);
    this.stepPhase = (this.stepPhase + Math.min(moveSpeed, 10) * dt / (rig.root.scale.x * reach)) % TAU;
    const scale = running ? reach / Math.max(moveSpeed, 1.5) : 0;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const { x, z } = this.velocity;
    const localZ = (x * sin + z * cos) * scale, localX = (x * cos - z * sin) * scale;
    this.stepZ = damp(this.stepZ, localZ, 24, dt);
    this.stepX = damp(this.stepX, localX, 24, dt);
    this.dashPose = damp(this.dashPose, this.dashing > 0 ? 1 : 0, this.dashing > 0 ? 34 : 16, dt);
    const dash = this.dashPose;
    const run = Math.hypot(this.stepZ, this.stepX) / 0.46;
    const step = Math.sin(this.stepPhase), beat = Math.cos(this.stepPhase);
    const swing = step * run;
    const air = this.leap?.H ? this.jumpY / this.leap.H : 0;
    const hurt = Math.sin(Math.PI * Math.min(1, this.hurtT / 0.23));
    const id = this.game.weaponId;
    const bow = id === "bow";

    // 行走时肩髋反向摆动，动作结束后混回当前步态，而不是先回到站姿。
    let lean = 0.45 * this.stepZ + dash * 0.69 - hurt * 0.19;
    let yaw = -0.17 * swing + dash * 0.22;
    let roll = -this.stepX * 0.38 + hurt * 0.14;
    let grip = 0, shift = 0, cutPose = 0;
    let stance = 0.4 * dash + 0.28 * air;
    let drop = run * (0.02 + 0.09 * beat * beat) + 0.23 * dash + 0.08 * hurt;
    let armRx = (bow ? -0.75 : -0.18) - 0.38 * swing;
    let armLx = (bow || this.offhand ? -0.52 : -0.14) + 0.57 * swing;
    let armRy = -0.32 * this.turn, armLy = -0.18 * this.turn, armRz = bow ? 0.42 : 0.21, armLz = -0.21;
    let elbowR = -0.19 - 0.42 * run, elbowL = -0.24 - 0.72 * run;
    let pitch = -0.24 + 0.12 * swing, wristYaw = 0;
    if (this.dashing > 0) {
      armRx = -0.52; armRy = 2.52; armRz = 0.12;
      armLx = -1.1; armLz = -0.65; elbowL = -1.05;
      pitch = 1.18;
    }

    // 长按时留在上一剑的收势，冷却间隙只保留姿势，不延长攻击或减速。
    if (this.dashing || this.preview || (this.anim !== "slash" && this.anim !== "none")) this.guard = 0;
    if (!this.game.leftDown) this.guard = Math.max(0, this.guard - 7 * dt);
    const pose = this.anim === "none" && this.guard ? "slash" : this.anim;
    if (pose !== "none") {
      this.animT = Math.max(0, this.animT - dt);
      const p = clamp(1 - this.animT / this.animDur, 0, 1);
      const t = p / this.impactPhase; // t = 1 对应技能的命中帧
      const weight = this.drawing ? 1 : smoothstep(0, 0.45, t) * (1 - smoothstep(0.65, 1, p));
      const drive = smoothstep(0.48, 1, t);
      const side = this.animSide;
      const blend = (from: number, to: number) => lerp(from, to, weight);
      switch (pose) {
        case "slash": {
          const heavy = id === "greatsword" || id === "odachi";
          // 跨过命中时刻的这一帧取正中姿势，低帧率也不跳过接触点。
          const at = t >= 1 && t - dt / (this.animDur * this.impactPhase) < 1 ? 1 : t;
          if (p > 0.55 && this.game.leftDown) this.guard = Math.min(1, this.guard + 14 * dt);
          const extend = drive * (1 - smoothstep(1.04, 1.47, at));
          lean = blend(lean, -0.14 + drive * (heavy ? 0.46 : 0.32) + 0.12 * extend);
          shift = weight * (heavy ? 0.14 : 0.08) * (1.5 * drive - 0.5);
          stance += weight * side * (heavy ? 0.32 : 0.2);
          drop += weight * ((heavy ? 0.12 : 0.06) + 0.1 * drive);

          const arc = side * (0.67 + 0.33 * weight);
          const push = drive * weight;
          cutPose = Math.max(weight, this.guard);
          const upper = (from: number, to: number) => lerp(from, to, cutPose);
          const turn = arc * (1 - 2 * smoothstep(0.56, 1.34, at));
          const cut = arc * (1 - 2 * smoothstep(heavy ? 0.73 : 0.645, 1.42, at));
          yaw = upper(yaw, turn * (heavy ? 1.06 : 0.61));
          roll = upper(roll, -0.13 * turn);
          armRx = upper(armRx, -1.05 - 0.53 * extend - 0.26 * cut);
          elbowR = upper(elbowR, -0.88 + 0.65 * extend + 0.23 * push);
          if (heavy) {
            grip = cutPose;
            armRz = upper(armRz, 0);
            armRy = upper(armRy, -0.61 + 0.23 * cut);
            wristYaw = cutPose * ((id === "odachi" ? 0.55 : 0.67) + 0.44 * cut);
            pitch = upper(pitch, -0.15 - 0.39 * cut - 0.36 * (1 - push));
          } else {
            armRy = upper(armRy, -0.55 + 0.72 * cut);
            wristYaw = cutPose * ((id === "katana" ? 0.24 : 0.35) + 0.34 * cut);
            pitch = upper(pitch, -0.11 - 0.43 * cut - 0.1 * (1 - push));
            armLx = upper(armLx, -0.93 + 1.69 * push);
            armLz = upper(armLz, -0.6);
            elbowL = upper(elbowL, -0.86 + 0.58 * push);
          }
          break;
        }
        case "swipe": {
          const cut = smoothstep(0.45, 1.4, t);
          const turn = (1 - 2 * cut) * side;
          yaw = blend(yaw, turn * 0.48);
          lean = blend(lean, -0.08 + 0.28 * drive);
          roll = blend(roll, -0.16 * turn);
          armRx = blend(armRx, -0.72 - 0.61 * drive);
          armRy = blend(armRy, turn * 0.98 - 0.13);
          elbowR = blend(elbowR, -0.78 + 0.61 * drive);
          pitch = blend(pitch, -0.6 + 0.81 * cut);
          armLx = blend(armLx, this.offhand ? -0.92 : -0.96 + drive * 1.42);
          armLy = blend(armLy, this.offhand ? -turn : 0.39);
          armLz = blend(armLz, -0.48);
          elbowL = blend(elbowL, -0.71);
          stance += weight * side * 0.21;
          drop += weight * (0.1 + 0.04 * drive);
          break;
        }
        case "thrust": {
          const push = drive * (1 - smoothstep(0.48, 0.88, p));
          yaw = blend(yaw, 0.26 - 0.64 * push);
          lean = blend(lean, -0.13 + 0.55 * push);
          armRx = blend(armRx, -0.34 - 1.52 * push);
          armRy = blend(armRy, -0.12 + 0.31 * push);
          elbowR = blend(elbowR, -1.18 + 1.1 * push);
          pitch = blend(pitch, -0.08);
          armLx = blend(armLx, -0.99 + 1.33 * push);
          armLz = blend(armLz, -0.52);
          elbowL = blend(elbowL, -0.85);
          stance += weight * (0.13 + 0.26 * push);
          drop += weight * (0.09 + 0.11 * push);
          break;
        }
        case "slam": {
          // 上挑由下至上；跳斩在落地帧才压低重心。
          const rise = id === "spear";
          const down = rise ? 1 - drive : smoothstep(0.75, 0.95, t);
          lean = blend(lean, -0.22 + 0.84 * down);
          yaw = blend(yaw, 0.22 - 0.36 * down);
          armRx = blend(armRx, -1.89 + 0.75 * down);
          armLx = blend(armLx, -1.47 + 0.58 * down);
          armRz = blend(armRz, -0.52);
          armLz = blend(armLz, 0.56);
          elbowR = blend(elbowR, -0.3);
          elbowL = blend(elbowL, -0.35);
          pitch = blend(pitch, rise ? lerp(-0.96, 0.16, down) : lerp(-1.92, 0.26, down));
          wristYaw = 0.57 * down * weight;
          stance += weight * 0.32 * down;
          drop += weight * 0.28 * down;
          break;
        }
        case "shoot": {
          const draw = this.drawing ? this.drawT : 0;
          armRx = blend(armRx, -1.42);
          armRy = blend(armRy, -0.55 + 0.2 * draw);
          elbowR = blend(elbowR, -0.1);
          armLx = blend(armLx, -1.33 + 0.56 * draw);
          armLy = blend(armLy, 1.06 + 0.36 * draw);
          armLz = blend(armLz, -0.1);
          elbowL = blend(elbowL, -0.42 - 1.36 * draw);
          yaw = blend(yaw, -0.32 - 0.22 * draw);
          stance += weight * 0.18;
          drop += weight * 0.07;
          break;
        }
        case "cast": {
          armRx = blend(armRx, -1.79);
          armLx = blend(armLx, -1.44);
          armRz = blend(armRz, 0.72 - 0.5 * drive);
          armLz = blend(armLz, -0.85);
          yaw = blend(yaw, 0.36 - 0.62 * drive);
          lean = blend(lean, -0.13 + 0.33 * drive);
          stance += weight * 0.2;
          drop += weight * 0.1;
          break;
        }
      }
      if (this.animT <= 0) this.anim = "none";
    }

    const bank = clamp(this.turn + (localX - this.stepX) * 2, -1, 1) * run;
    roll -= 0.21 * bank;
    drop += 0.09 * Math.max(Math.abs(bank), Math.abs(localZ - this.stepZ) * run);
    let pivotR = 0, pivotL = 0, raiseR = 0, raiseL = 0;
    if (this.pivot) {
      const { from, arc, t } = this.pivot;
      const first = smoothstep(0, 0.5, t), second = smoothstep(0.5, 1, t);
      const right = arc > 0 ? first : second, left = arc > 0 ? second : first;
      pivotR = from + arc * right - heading;
      pivotL = from + arc * left - heading;
      const lift = Math.min(0.16, Math.abs(arc) * 0.14);
      raiseR = lift * Math.sin(Math.PI * right);
      raiseL = lift * Math.sin(Math.PI * left);
      drop += 0.105 * Math.sin(Math.PI * t);
    }
    rig.body.position.x = 0.32 * (raiseL - raiseR);
    const hip = 0.86 - drop;
    rig.body.position.y -= drop;
    rig.body.position.z = rig.thighR.position.z = rig.thighL.position.z = shift;
    stance *= 1 - run;
    const spread = Math.abs(stance) * 0.32;
    // 横移时双脚前后错开，避免交叉穿模。
    const stride = stance - step * this.stepZ + Math.abs(this.stepX) * 0.34;
    const lateral = step * this.stepX * 0.54;
    const liftR = 0.26 * run * Math.max(0, 0.43 - beat) + air * 0.38 + 0.12 * dash;
    const liftL = 0.26 * run * Math.max(0, 0.43 + beat) + air * 0.22 + 0.18 * dash;
    placeFoot(rig.thighR, rig.shinR, rig.footR, hip, spread - lateral + raiseR * 0.62, stride - shift, liftR + raiseR, pivotR);
    placeFoot(rig.thighL, rig.shinL, rig.footL, hip, -spread + lateral - raiseL * 0.62, -stride - shift, liftL + raiseL, pivotL);

    const rate = this.anim === "none" ? 20 : Math.max(28, 14 / this.animDur);
    const follow = 1 - (1 - cutPose) * Math.exp(-rate * dt);
    rig.armR.rotation.set(lerp(rig.armR.rotation.x, armRx, follow),
      lerp(rig.armR.rotation.y, armRy, follow), lerp(rig.armR.rotation.z, armRz, follow));
    rig.forearmR.rotation.x = lerp(rig.forearmR.rotation.x, elbowR, follow);
    rig.handR.rotation.x = lerp(rig.handR.rotation.x, pitch - armRx - elbowR - lean, follow);
    rig.handR.rotation.y = lerp(rig.handR.rotation.y, wristYaw, follow);
    rig.body.rotation.set(lerp(rig.body.rotation.x, lean * 0.35, follow),
      lerp(rig.body.rotation.y, yaw * 0.4, follow), lerp(rig.body.rotation.z, roll, follow));
    this.shoulderTurn = this.anim === "none" ? damp(this.shoulderTurn, look * 0.62, 24, dt) : look;
    const glance = clamp(look - this.shoulderTurn, -0.72, 0.72);
    rig.torso.rotation.set(rig.body.rotation.x * 1.85, rig.body.rotation.y * 1.5 + this.shoulderTurn, 0);
    rig.head.rotation.set(-rig.body.rotation.x * 1.6, -rig.body.rotation.y * 1.8 + glance, -rig.body.rotation.z * 0.55);

    const w = this.weapon;
    if (grip && w) {
      // 从剑柄上的第二握点反解左臂，避免转腰时左手离柄。
      const target = w.group.localToWorld(this.gripPoint.set(0, -0.2, 0));
      rig.torso.worldToLocal(target).sub(rig.armL.position);
      const a = -rig.forearmL.position.y, b = -rig.handL.position.y;
      const elbow = Math.acos(clamp((target.lengthSq() - a * a - b * b) / (2 * a * b), -1, 1));
      const bend = Math.atan2(b * Math.sin(elbow), a + b * Math.cos(elbow));
      const { x, y, z } = target;
      armLx = lerp(armLx, bend - Math.atan2(Math.hypot(x, z), -y), grip);
      armLy = lerp(armLy, Math.atan2(x, z), grip);
      armLz *= 1 - grip;
      elbowL = lerp(elbowL, -elbow, grip);
    }
    rig.armL.rotation.set(lerp(rig.armL.rotation.x, armLx, follow),
      lerp(rig.armL.rotation.y, armLy, follow), lerp(rig.armL.rotation.z, armLz, follow));
    rig.forearmL.rotation.x = lerp(rig.forearmL.rotation.x, elbowL, follow);
    rig.handL.rotation.x = lerp(rig.handL.rotation.x, this.offhand ? -0.4 - armLx - elbowL - lean : 0, follow);

    // 弓弦蓄力（顶点 0=上梢 1=中点 2=下梢；+Z 为身体一侧）
    if (w?.string) {
      // 持弓时抵消手臂俯仰，让箭与瞄准方向一致。
      rig.sockets.handR.getWorldQuaternion(w.group.quaternion).invert()
        .multiply(this.bowRotation.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.facing + Math.PI));
      const arr = w.string.array as Float32Array;
      const baseZ = arr[2];
      const pull = this.drawing ? this.drawT * 0.34 : 0;
      arr[5] = baseZ + pull;
      w.string.needsUpdate = true;
      if (w.nock) {
        w.nock.visible = this.drawing;
        w.nock.position.z = baseZ + pull;
      }
    }

    // 强化流光脉动
    if (w?.aura) w.aura.uniforms.uTime.value = this.game.time;
    if (this.offhand?.aura) this.offhand.aura.uniforms.uTime.value = this.game.time;
  }
}
