import * as THREE from "three";
import type { Game } from "./game";
import { RARITY, type Rarity } from "./palette";
import { createPillarGeometry, createWeapon } from "./meshFactory";
import { clamp, rand, terrainHeight } from "./mathx";
import type { WeaponItem } from "./items";
import { autoEquip } from "./items";
import { addCopper, addMaterial } from "./rpg";

type DropKind = "weapon" | "stone" | "coin";

interface Drop {
  kind: DropKind;
  item?: WeaponItem;
  amount: number;
  pos: THREE.Vector3;
  slot: number;
  age: number;
  model: THREE.Group;
  baseY: number;
  pop: number;
  label: string;
}

function tintModel(root: THREE.Object3D, color: number, strength: number) {
  const c = new THREE.Color(color);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const sm = mat as THREE.MeshStandardMaterial;
      if (sm.emissive) sm.emissive.copy(c).multiplyScalar(strength);
    }
  });
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh && !(o as THREE.Line).isLine) return;
    m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    mats.forEach((x) => x.dispose());
  });
}

export class LootSystem {
  game: Game;
  private pillars: THREE.InstancedMesh;
  private rings: THREE.InstancedMesh;
  private drops: Drop[] = [];
  private cap = 22;
  private dummy = new THREE.Object3D();
  private cA = new THREE.Color();
  nearest: Drop | null = null;

  constructor(game: Game) {
    this.game = game;
    const pGeo = createPillarGeometry();
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.42, vertexColors: true,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.pillars = new THREE.InstancedMesh(pGeo, pMat, this.cap);
    this.pillars.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3).fill(1), 3);
    this.pillars.frustumCulled = false;
    this.pillars.count = 0;
    this.game.scene.add(this.pillars);

    const rGeo = new THREE.RingGeometry(0.55, 0.75, 24);
    rGeo.rotateX(-Math.PI / 2);
    const rMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.rings = new THREE.InstancedMesh(rGeo, rMat, this.cap);
    this.rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3).fill(1), 3);
    this.rings.frustumCulled = false;
    this.rings.count = 0;
    this.game.scene.add(this.rings);
  }

  clear() {
    for (const d of this.drops) {
      this.game.scene.remove(d.model);
      disposeObject(d.model);
    }
    this.drops.length = 0;
    this.pillars.count = 0;
    this.rings.count = 0;
    this.nearest = null;
  }

  /* ---------------- 视觉 ---------------- */
  private makeWeaponModel(item: WeaponItem, p: THREE.Vector3) {
    const model = createWeapon(item.weaponId);
    const g = model.group;
    const s = clamp(1.45 / model.length, 0.6, 1.9);
    g.scale.setScalar(s);
    g.rotation.set(0.1, rand(0, Math.PI * 2), -0.06);
    tintModel(g, RARITY[item.rarity].color, 0.05 + item.rarity * 0.07);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    const center = box.getCenter(new THREE.Vector3());
    const baseY = p.y + 0.26 - box.min.y;
    g.position.set(p.x - center.x, baseY, p.z - center.z);
    return { group: g, scale: s, baseY };
  }

  private makePickupModel(kind: DropKind, p: THREE.Vector3) {
    const g = new THREE.Group();
    if (kind === "stone") {
      const ore = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.22, 0),
        new THREE.MeshStandardMaterial({
          color: 0x9fb6c4, emissive: 0x3a6a8a, emissiveIntensity: 0.9,
          flatShading: true, metalness: 0.45, roughness: 0.4,
        })
      );
      ore.scale.set(1, 1.35, 1);
      g.add(ore);
    } else {
      const gold = new THREE.MeshStandardMaterial({
        color: 0xe8c07d, emissive: 0x5a3a08, emissiveIntensity: 0.8,
        flatShading: true, metalness: 0.7, roughness: 0.35,
      });
      for (let i = 0; i < 3; i++) {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.035, 8), gold);
        c.position.set(rand(-0.06, 0.06), i * 0.045, rand(-0.06, 0.06));
        c.rotation.y = rand(0, Math.PI);
        g.add(c);
      }
    }
    g.position.set(p.x, p.y + 0.45, p.z);
    return { group: g, scale: 1, baseY: p.y + 0.45 };
  }

  private add(kind: DropKind, p: THREE.Vector3, opts: { item?: WeaponItem; amount?: number; label: string }) {
    if (this.drops.length >= this.cap) {
      const old = this.drops.shift();
      if (old) {
        this.game.scene.remove(old.model);
        disposeObject(old.model);
      }
    }
    let slot = 0;
    while (this.drops.some((d) => d.slot === slot)) slot++;
    const pos = p.clone();
    pos.y = terrainHeight(pos.x, pos.z);
    const built = kind === "weapon" && opts.item
      ? this.makeWeaponModel(opts.item, pos)
      : this.makePickupModel(kind, pos);
    built.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    this.game.scene.add(built.group);
    built.group.userData.targetScale = built.scale;
    this.drops.push({
      kind, item: opts.item, amount: opts.amount ?? 0, pos, slot, age: 0,
      model: built.group, baseY: built.baseY, pop: 0, label: opts.label,
    });
    if (kind === "weapon" && (opts.item?.rarity ?? 0) >= 2) {
      this.game.audio.pickup(opts.item!.rarity);
    }
  }

  /** 直接生成材料 / 铜钱掉落（供剧情奖励使用） */
  spawnMaterial(kind: "stone" | "coin", pos: THREE.Vector3, amount: number, label?: string) {
    this.add(kind, pos, { amount, label: label ?? (kind === "stone" ? `玄铁强化石 ×${amount}` : `铜钱 ×${amount}`) });
  }

  spawn(pos: THREE.Vector3, item: WeaponItem) {
    this.add("weapon", pos, { item, label: item.name });
  }

  /** 敌人死亡掉落：武器 / 强化石 / 铜钱 各自独立判定 */
  rollDrops(enemyPos: THREE.Vector3, level = 1, elite = false) {
    const jitter = () => new THREE.Vector3(rand(-0.7, 0.7), 0, rand(-0.7, 0.7));
    if (Math.random() < (elite ? 0.95 : 0.26)) {
      const item = this.game.rollItem(undefined, false, elite ? level + 2 : level);
      this.add("weapon", enemyPos.clone().add(jitter()), { item, label: item.name });
    }
    if (Math.random() < (elite ? 0.9 : 0.32)) {
      const n = elite ? 2 + Math.floor(Math.random() * 3) : 1;
      this.add("stone", enemyPos.clone().add(jitter()), { amount: n, label: `玄铁强化石 ×${n}` });
    }
    if (Math.random() < (elite ? 1 : 0.55)) {
      const n = Math.round((6 + Math.random() * 14) * (1 + level * 0.25) * (elite ? 2.2 : 1));
      this.add("coin", enemyPos.clone().add(jitter()), { amount: n, label: `铜钱 ×${n}` });
    }
  }

  update(dt: number) {
    const player = this.game.player;
    this.nearest = null;
    let best = 2.7;
    let n = 0;

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      if (d.age > 120) {
        this.game.scene.remove(d.model);
        disposeObject(d.model);
        this.drops.splice(i, 1);
        continue;
      }
      const dist = Math.hypot(d.pos.x - player.pos.x, d.pos.z - player.pos.z);
      if (dist < best) { best = dist; this.nearest = d; }

      d.pop = Math.min(1, d.pop + dt * 3.2);
      const pop = 1 - Math.pow(1 - d.pop, 3);
      const target = (d.model.userData.targetScale as number) ?? 0.8;
      d.model.scale.setScalar(Math.max(0.01, target * pop));
      d.model.position.y = d.baseY + Math.sin(this.game.time * 1.7 + d.slot * 2.1) * 0.07 + (1 - pop) * 0.6;
      d.model.rotation.y += dt * (0.5 + (d.item?.rarity ?? 1) * 0.12);
    }

    for (const d of this.drops) {
      const color = d.kind === "weapon"
        ? RARITY[d.item!.rarity].color
        : d.kind === "stone" ? 0x8fc0d8 : 0xe8c07d;
      const h = d.kind === "weapon" ? 1.9 + d.item!.rarity * 1.05 : d.kind === "stone" ? 1.5 : 1.2;
      const pulse = 1 + Math.sin(this.game.time * 3 + d.slot) * 0.06;
      const pos = d.pos;

      this.dummy.position.set(pos.x, pos.y, pos.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(0.95 * pulse, h * pulse, 0.95 * pulse);
      this.dummy.updateMatrix();
      this.pillars.setMatrixAt(n, this.dummy.matrix);
      this.pillars.setColorAt(n, this.cA.setHex(color));

      this.dummy.position.set(pos.x, pos.y + 0.06, pos.z);
      this.dummy.rotation.set(0, this.game.time * 0.8, 0);
      const rs = (1 + (d.item?.rarity ?? 0) * 0.18) * (1 + Math.sin(this.game.time * 2.4 + d.slot) * 0.08);
      this.dummy.scale.set(rs, 1, rs);
      this.dummy.updateMatrix();
      this.rings.setMatrixAt(n, this.dummy.matrix);
      this.rings.setColorAt(n, this.cA.setHex(color));
      n++;
    }

    this.pillars.count = n;
    this.rings.count = n;
    this.pillars.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.pillars.instanceColor) this.pillars.instanceColor.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  takeNearest() {
    const d = this.nearest;
    if (!d) return;
    const idx = this.drops.indexOf(d);
    if (idx >= 0) this.drops.splice(idx, 1);
    this.nearest = null;
    this.game.scene.remove(d.model);
    disposeObject(d.model);

    if (d.kind === "weapon" && d.item) {
      const { slot } = autoEquip(d.item);
      this.game.onLoot(d.item, slot);
    } else if (d.kind === "stone") {
      addMaterial(d.amount);
      this.game.toast(`获得 玄铁强化石 ×${d.amount}`);
      this.game.audio.pickup(1);
    } else {
      addCopper(d.amount);
      this.game.toast(`获得 铜钱 ×${d.amount}`);
      this.game.audio.pickup(0);
    }

    const col = d.kind === "weapon" ? RARITY[d.item!.rarity].color : d.kind === "stone" ? 0x8fc0d8 : 0xe8c07d;
    this.game.effects.spark(d.pos.clone().setY(0.8), 16, col, 5, 1.1);
    this.game.effects.ring(d.pos, 0.3, 2.2, col, 0.5);
  }
}
