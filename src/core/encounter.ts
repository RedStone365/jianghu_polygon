import * as THREE from "three";
import type { Game } from "./game";
import { LP } from "./meshFactory";
import { rand, TAU, terrainHeight } from "./mathx";
import { addCopper, addCultivation, addExp, addMaterial, rpgStore } from "./rpg";
import { codexEncounter } from "./codex";
import { bountyEvent } from "./bounty";
import { tryScrollDrop } from "./school";
import { addToInventory, makeItem } from "./items";
import { RARITY } from "./palette";

export type EncounterType = "merchant" | "stele" | "ambush";

export interface EncounterPrompt {
  label: string;
  pos: THREE.Vector3;
  radius: number;
}

interface Active {
  type: EncounterType;
  pos: THREE.Vector3;
  /** 剩余存在时间 */
  t: number;
  group: THREE.Group;
  ring: THREE.Mesh;
  beam: THREE.Mesh;
  resolved: boolean;
  triggered: boolean;
  enemyIds: number[];
  chest: THREE.Group | null;
  chestTaken: boolean;
  name: string;
  hint: string;
}

const LIFETIME = 120;
const INTERACT_R = 2.6;
/** 完成一次奇遇的固定修为奖励 */
export const ENCOUNTER_CULTIVATION = 200;

/** 金色罗盘光柱：远景可见的奇遇标记 */
function createBeacon(color: number) {
  const group = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.9, 9, 8, 1, true),
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  beam.position.y = 4.5;
  group.add(beam);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.0, 0.07, 4, 24),
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.12;
  group.add(ring);
  // 罗盘十字
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU;
    const tick = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.03, 0.34),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    tick.position.set(Math.cos(a) * 1.28, 0.12, Math.sin(a) * 1.28);
    tick.rotation.y = -a;
    group.add(tick);
  }
  return { group, beam, ring };
}

/* ---------------- 三种事件的场景道具 ---------------- */
function buildMerchant() {
  const g = new THREE.Group();
  const wood = LP(0x7a5a3c, { roughness: 0.92 });
  const cloth = LP(0xb8a37a, { roughness: 0.95, side: THREE.DoubleSide });
  const dark = LP(0x4a3a2c);
  // 货车
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 1.2), wood);
  bed.position.y = 0.62;
  g.add(bed);
  const side1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 0.12), wood);
  side1.position.set(0, 0.88, 0.54);
  g.add(side1);
  const side2 = side1.clone();
  side2.position.z = -0.54;
  g.add(side2);
  for (const s of [-1, 1]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.08, 4, 10), dark);
    wheel.position.set(s * 0.95, 0.42, 0.62);
    g.add(wheel);
  }
  // 货箱 & 布幡
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), wood);
  crate.position.set(0.55, 0.95, 0);
  g.add(crate);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 4), wood);
  pole.position.set(-0.95, 1.4, -0.4);
  g.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.6), cloth);
  flag.position.set(-0.5, 2.2, -0.4);
  g.add(flag);
  // 受伤的商人（坐地）
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.9, 6), cloth);
  body.position.set(-1.3, 0.45, 0.8);
  g.add(body);
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 0), LP(0xb98b68));
  head.position.set(-1.3, 1.05, 0.8);
  g.add(head);
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
  });
  return g;
}

function buildStele() {
  const g = new THREE.Group();
  const stone = LP(0x8a8172, { roughness: 0.95 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 1.0), stone);
  base.position.y = 0.14;
  g.add(base);
  const slab = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.1, 0.28), stone);
  slab.position.y = 1.3;
  slab.rotation.z = 0.04;
  g.add(slab);
  // 碑文（发光细条）
  const runeMat = new THREE.MeshBasicMaterial({
    color: 0x9fe8ff, transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  for (let i = 0; i < 5; i++) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(rand(0.3, 0.55), 0.045, 0.02), runeMat);
    line.position.set(rand(-0.1, 0.1), 1.9 - i * 0.26, 0.15);
    g.add(line);
  }
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
  });
  return g;
}

function buildAmbush() {
  const g = new THREE.Group();
  const wood = LP(0x6d5232, { roughness: 0.95 });
  const dark = LP(0x3a2e22);
  // 翻倒的镖车
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 1.2), wood);
  bed.position.set(0, 0.34, 0);
  bed.rotation.z = 0.22;
  bed.rotation.x = -0.12;
  g.add(bed);
  for (const s of [-1, 1]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.08, 4, 10), dark);
    wheel.position.set(s * 1.0, 0.42, 0.5);
    wheel.rotation.set(1.2, 0, s * 0.3);
    g.add(wheel);
  }
  // 散落货箱
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), wood);
    c.position.set(rand(-2, 2), 0.22, rand(0.8, 2.2));
    c.rotation.set(rand(0, 1), rand(0, TAU), rand(0, 0.6));
    g.add(c);
  }
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
  });
  return g;
}

function buildChest() {
  const g = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({
    color: 0xd8a657, metalness: 0.75, roughness: 0.3,
    emissive: new THREE.Color(0x8a5a18), emissiveIntensity: 0.4, flatShading: true,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.6, 0.72), gold);
  box.position.y = 0.3;
  g.add(box);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.1, 8, 1, false, 0, Math.PI), gold);
  lid.rotation.z = Math.PI / 2;
  lid.position.y = 0.62;
  g.add(lid);
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 0.76), LP(0x6b4a2c));
  band.position.set(0.1, 0.32, 0);
  g.add(band);
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; }
  });
  return g;
}

/* =====================================================================
 *  EncounterSystem
 * ===================================================================== */
export class EncounterSystem {
  game: Game;
  private active: Active | null = null;
  private timer: number;
  private time = 0;
  /** 最近一次生成时的场景 */
  private scene: string = "village";

  constructor(game: Game) {
    this.game = game;
    this.timer = rand(60, 90);
  }

  get current() {
    return this.active;
  }

  /** 调试：立即生成一个奇遇 */
  debugSpawn(near = true) {
    if (this.active) this.clear();
    this.spawn(near);
  }

  /** 场景切换 / 清档时调用 */
  clear() {
    if (this.active) this.dispose(this.active);
    this.active = null;
    this.timer = rand(60, 90);
  }

  private dispose(a: Active) {
    // 完成的奇遇计入图鉴与悬赏，并奖励固定修为
    if (a.resolved) {
      codexEncounter(a.type);
      bountyEvent("encounter");
      addCultivation(ENCOUNTER_CULTIVATION);
      this.game.toast(`奇遇完成 · 修为 +${ENCOUNTER_CULTIVATION}`);
      this.game.showDamage(this.game.player.pos.clone().setY(2.3), `+${ENCOUNTER_CULTIVATION} 修为`, "cult");
      // 野外奇遇有 25% 概率给一张古谱残卷
      const drop = tryScrollDrop(0.25);
      if (drop) {
        this.game.toast(drop.learned
          ? `奇遇所得残卷集齐 · 参悟《${drop.artName}》`
          : `奇遇所得：${drop.name} ${drop.count}/${drop.need}`);
        this.game.effects.ring(this.game.player.pos, 0.4, 2.6, 0xffd166, 0.7);
        this.game.audio.pickup(3);
        if (drop.learned) this.game.ui.banner(`古 谱 现 世 · ${drop.artName}`, 2.0);
      }
    }
    this.game.scene.remove(a.group);
    a.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((x) => x.dispose());
      }
    });
    a.group.clear();
  }

  /* ---------------- 生成 ---------------- */
  update(dt: number) {
    this.time += dt;
    const wild = this.game.scenes.current !== "village";

    if (!this.active) {
      if (!wild) {
        this.timer = rand(60, 90);
        return;
      }
      this.timer -= dt;
      if (this.timer <= 0) this.spawn();
      return;
    }

    const a = this.active;
    a.ring.rotation.z += dt * 1.1;
    (a.beam.material as THREE.MeshBasicMaterial).opacity = 0.22 + Math.sin(this.time * 2.1) * 0.08;
    const pulse = 1 + Math.sin(this.time * 2.6) * 0.04;
    a.ring.scale.setScalar(pulse);

    // 伏击：全歼后落宝箱
    if (a.type === "ambush" && a.triggered && !a.chest) {
      const left = a.enemyIds.filter((id) => {
        const e = this.game.enemies.list.find((x) => x.id === id);
        return e && e.state !== "dead";
      });
      if (left.length === 0) this.spawnChest(a);
    }

    if (a.chest && !a.chestTaken) {
      a.chest.rotation.y += dt * 0.6;
    }

    // 超时消散（已触发的事件不消散，避免宝箱消失）
    if (!a.triggered) {
      a.t -= dt;
      if (a.t <= 0) {
        this.game.toast("奇遇已散 · 江湖机缘稍纵即逝");
        this.dispose(a);
        this.active = null;
        this.timer = rand(60, 90);
      }
    }
  }

  /** 在玩家视野外围找一块干净空地 */
  private pickSpot(near = false): THREE.Vector3 | null {
    const col = this.game.scenes.collision;
    const p = this.game.player.pos;
    for (let i = 0; i < 40; i++) {
      const a = rand(0, TAU);
      const r = near ? rand(2.0, 2.3) : rand(11, 20);
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (Math.hypot(x, z) > this.game.scenes.playRadius - 3) continue;
      // 避开刷新点
      if (this.game.scenes.zones.some((zz) => Math.hypot(x - zz.pos.x, z - zz.pos.z) < zz.radius + 3)) continue;
      // 用碰撞解算探测是否压到石头 / 树木 / 建筑
      const probe = new THREE.Vector3(x, 0, z);
      const before = probe.clone();
      col.resolve(probe, 1.2, false);
      if (probe.distanceTo(before) > 0.2) continue;
      return new THREE.Vector3(x, terrainHeight(x, z), z);
    }
    return null;
  }

  private spawn(near = false) {
    const spot = this.pickSpot(near);
    if (!spot) {
      this.timer = 8;
      return;
    }
    const roll = Math.random();
    const type: EncounterType = roll < 0.4 ? "merchant" : roll < 0.75 ? "stele" : "ambush";
    const group = new THREE.Group();
    group.position.copy(spot);
    const beacon = createBeacon(type === "ambush" ? 0xffb35a : 0xffd166);
    group.add(beacon.group);
    group.add(type === "merchant" ? buildMerchant() : type === "stele" ? buildStele() : buildAmbush());

    const name =
      type === "merchant" ? "落难行商" : type === "stele" ? "无名剑碑" : "山贼伏击";
    const hint =
      type === "merchant" ? "有商人受困于道旁" : type === "stele" ? "古碑立于荒野" : "遗弃镖车，似有埋伏";

    this.active = {
      type, pos: spot.clone(), t: LIFETIME, group,
      ring: beacon.ring, beam: beacon.beam,
      resolved: false, triggered: false,
      enemyIds: [], chest: null, chestTaken: false,
      name, hint,
    };
    this.game.scene.add(group);
    this.game.effects.ring(spot, 0.4, 3.2, 0xffd166, 0.7);
    this.game.audio.pickup(2);
    this.game.ui.encounterNote(name, hint);
    this.game.toast(`奇遇 · ${name}　${hint}`);
  }

  private spawnChest(a: Active) {
    const chest = buildChest();
    chest.position.set(a.pos.x + 1.6, terrainHeight(a.pos.x + 1.6, a.pos.z), a.pos.z + 1.2);
    this.game.scene.add(chest);
    a.chest = chest;
    this.game.effects.ring(chest.position, 0.4, 2.4, 0xffd166, 0.7);
    this.game.audio.pickup(4);
    this.game.toast("山贼尽灭 · 镖车旁的鎏金宝箱已解锁");
    this.game.ui.encounterNote("宝箱已解锁", "按 F 开启镖车宝箱");
  }

  /* ---------------- 交互 ---------------- */
  /** 供 Game.updateInteract 使用 */
  prompt(): EncounterPrompt | null {
    const a = this.active;
    if (!a) return null;
    const p = this.game.player.pos;
    if (a.chest && !a.chestTaken) {
      const d = Math.hypot(a.chest.position.x - p.x, a.chest.position.z - p.z);
      if (d < INTERACT_R) return { label: "开启鎏金宝箱", pos: a.chest.position.clone(), radius: INTERACT_R };
    }
    if (a.resolved) return null;
    const d = Math.hypot(a.pos.x - p.x, a.pos.z - p.z);
    if (d > INTERACT_R) return null;
    const label =
      a.type === "merchant" ? "与落难行商交谈" : a.type === "stele" ? "参悟无名剑碑（50 真气）" : "探查遗弃镖车";
    return { label, pos: a.pos.clone(), radius: INTERACT_R };
  }

  /** @returns 是否消费了这次 F 交互 */
  interact(): boolean {
    const a = this.active;
    if (!a) return false;
    const p = this.game.player;
    const panels = this.game.panels;

    if (a.chest && !a.chestTaken) {
      const d = Math.hypot(a.chest.position.x - p.pos.x, a.chest.position.z - p.pos.z);
      if (d < INTERACT_R) {
        this.openChest(a);
        return true;
      }
    }
    if (a.resolved) return false;
    const d = Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
    if (d > INTERACT_R) return false;

    if (a.type === "merchant") {
      panels.dialogue("落难行商", "货担被劫，腿上还挨了一刀……<br>少侠若能施舍 50 文，来日必当厚报。", [
        {
          label: "施以援手（50 铜钱）",
          primary: true,
          onClick: () => this.rescueMerchant(a),
        },
        { label: "爱莫能助" },
      ]);
      return true;
    }
    if (a.type === "stele") {
      if (p.qi < 50) {
        this.game.toast("真气不足 50，无法凝神参悟");
        return true;
      }
      panels.dialogue("无名剑碑", "碑面无字，唯有剑痕纵横。<br>凝神细观，似有意境涌入识海……", [
        {
          label: "凝神参悟（-50 真气）",
          primary: true,
          onClick: () => this.studyStele(a),
        },
        { label: "暂不参悟" },
      ]);
      return true;
    }
    // 伏击
    panels.dialogue("遗弃镖车", "车辙凌乱，血迹未干。<br>四下忽然传来窸窣脚步声——", [
      { label: "拔剑戒备", primary: true, onClick: () => this.triggerAmbush(a) },
    ]);
    return true;
  }

  private rescueMerchant(a: Active) {
    const s = rpgStore.getState();
    if (s.copper < 50) {
      this.game.toast("铜钱不足 50");
      return;
    }
    addCopper(-50);
    a.resolved = true;
    this.game.effects.ring(a.pos, 0.4, 2.6, 0xffd166, 0.7);
    if (Math.random() < 0.55) {
      const item = makeItem(undefined, (Math.random() < 0.35 ? 3 : 2) as 2 | 3, s.level * 2 + 6);
      addToInventory(item);
      this.game.toast(`行商赠你一件${RARITY[item.rarity].name}兵器 · ${item.name}（按 B 查看）`);
    } else {
      const n = 2 + Math.floor(Math.random() * 3);
      addMaterial(n);
      this.game.toast(`行商赠你玄铁强化石 ×${n}`);
    }
    this.game.audio.pickup(3);
    this.game.ui.encounterNote("善有善报", "行商已离去，愿你江湖顺利");
    this.dispose(a);
    this.active = null;
    this.timer = rand(60, 90);
    this.game.autosave();
  }

  private studyStele(a: Active) {
    const p = this.game.player;
    if (p.qi < 50) return;
    p.qi -= 50;
    a.resolved = true;
    const s = rpgStore.getState();
    const exp = 100 + s.level * 35;
    const gained = addExp(exp);
    rpgStore.setState({ insightPoints: rpgStore.getState().insightPoints + 1 });
    this.game.showDamage(p.pos.clone().setY(2.1), `+${exp} 经验`, "exp");
    this.game.showDamage(p.pos.clone().setY(2.6), "+1 悟性", "exp");
    this.game.effects.spark(a.pos.clone().setY(1.4), 26, 0x9fe8ff, 7, 0.9, 1.3);
    this.game.effects.ring(p.pos, 0.5, 3.4, 0x9fe8ff, 0.9);
    this.game.audio.pickup(4);
    this.game.toast(`参悟剑意 · 获得 ${exp} 经验与 1 点悟性（按 T 查看心法）`);
    if (gained > 0) {
      this.game.player.refreshStats();
      this.game.toast("境界提升 · 属性点 +4 · 悟性 +1");
    }
    this.game.ui.encounterNote("剑意入心", "参悟完毕，古碑渐复沉寂");
    this.dispose(a);
    this.active = null;
    this.timer = rand(60, 90);
    this.game.autosave();
  }

  private triggerAmbush(a: Active) {
    a.triggered = true;
    a.resolved = true;
    const level = this.game.scenes.current === "canyon" ? 5 : 3;
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * TAU + rand(-0.4, 0.4);
      const r = rand(3.0, 4.4);
      const pos = new THREE.Vector3(
        a.pos.x + Math.cos(ang) * r,
        0,
        a.pos.z + Math.sin(ang) * r
      );
      const e = this.game.enemies.spawn("brigand", pos, level);
      if (e) {
        a.enemyIds.push(e.id);
        this.game.effects.ring(pos, 0.2, 1.6, 0x8f2f37, 0.5);
      }
    }
    this.game.screenShake(0.35);
    this.game.audio.roar();
    this.game.ui.encounterNote("山贼伏击", "全歼三名悍匪，解锁镖车宝箱");
    this.game.toast("中伏！三名山贼自道旁杀出");
  }

  private openChest(a: Active) {
    a.chestTaken = true;
    const s = rpgStore.getState();
    const item = makeItem(undefined, (Math.random() < 0.4 ? 3 : 2) as 2 | 3, s.level * 2 + 8);
    addToInventory(item);
    addMaterial(2);
    addCopper(30);
    this.game.effects.spark(a.chest!.position.clone().setY(0.8), 24, 0xffd166, 7, 0.9, 1.3);
    this.game.effects.ring(a.chest!.position, 0.4, 2.8, 0xffd166, 0.7);
    this.game.audio.pickup(4);
    this.game.toast(`宝箱开启 · ${RARITY[item.rarity].name}兵器「${item.name}」· 玄铁 ×2 · 铜钱 ×30`);
    this.game.ui.encounterNote("满载而归", "镖车宝箱已开启");
    if (a.chest) {
      this.game.scene.remove(a.chest);
      a.chest = null;
    }
    this.dispose(a);
    this.active = null;
    this.timer = rand(60, 90);
    this.game.autosave();
  }

  /** 顶部提示（HUD 小字） */
  markerText(): string {
    const a = this.active;
    if (!a) return "";
    if (a.chest && !a.chestTaken) return `奇遇 · 宝箱待启`;
    if (a.resolved) return "";
    return `奇遇 · ${a.name}`;
  }

  markerDistance(): number {
    const a = this.active;
    if (!a) return 0;
    const p = this.game.player.pos;
    const t = a.chest && !a.chestTaken ? a.chest.position : a.pos;
    return Math.hypot(t.x - p.x, t.z - p.z);
  }
}
