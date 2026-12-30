import * as THREE from "three";
import type { CollisionWorld } from "./collision";
import { createNpc, gableRoof } from "./ProceduralProps";
import { GeoBuilder, LP, LPVertex } from "./meshFactory";
import type { HeroRig } from "./WuxiaCharacterBuilder";
import type { SceneId } from "./rpg";
import { rand, TAU } from "./mathx";

export interface LiteInteractable {
  id: string;
  label: string;
  pos: THREE.Vector3;
  radius: number;
  kind: "npc" | "notice" | "rest" | "forge" | "portal";
  scenes?: SceneId[];
}

export interface CapitalOut {
  interactables: LiteInteractable[];
  npcs: HeroRig[];
  update: (dt: number, t: number) => void;
}

type G = THREE.Group;

/* =====================================================================
 *  材质
 * ===================================================================== */
const MAT = {
  mortar: () => LP(0x525c63, { roughness: 1 }),
  tile: () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, flatShading: true }),
  curb: () => LP(0x6a7178, { roughness: 0.9 }),
  slabDark: () => LP(0x585f66, { roughness: 0.95 }),
  slabLight: () => LP(0x6b7278, { roughness: 0.95 }),
  brick: () => LP(0x8b8574, { roughness: 0.95 }),
  brickDark: () => LP(0x6b665a, { roughness: 0.96 }),
  wood: () => LP(0x7a5533, { roughness: 0.9 }),
  woodDark: () => LP(0x4a3220, { roughness: 0.93 }),
  woodLight: () => LP(0xa07a48, { roughness: 0.9 }),
  red: () => LP(0x9a343a, { roughness: 0.78 }),
  redDark: () => LP(0x7a242a, { roughness: 0.8 }),
  tileBlue: () => LP(0x4c545e, { roughness: 0.84 }),
  tileGreen: () => LP(0x3e5a4a, { roughness: 0.86 }),
  white: () => LP(0xdcd6c6, { roughness: 0.94 }),
  paper: () => LP(0xe8ddc2, { roughness: 0.98 }),
  bronze: () => new THREE.MeshStandardMaterial({ color: 0x8a6a3a, flatShading: true, metalness: 0.7, roughness: 0.38 }),
  bronzeDark: () => new THREE.MeshStandardMaterial({ color: 0x5e4526, flatShading: true, metalness: 0.65, roughness: 0.45 }),
  iron: () => new THREE.MeshStandardMaterial({ color: 0x5a626a, flatShading: true, metalness: 0.8, roughness: 0.32 }),
  gold: () => new THREE.MeshStandardMaterial({ color: 0xd8a657, flatShading: true, metalness: 0.62, roughness: 0.36 }),
  lamp: () => new THREE.MeshStandardMaterial({ color: 0xffcf87, emissive: 0xff9a3c, emissiveIntensity: 1.2, flatShading: true, roughness: 0.6 }),
  water: () => new THREE.MeshStandardMaterial({ color: 0x4a7a8a, flatShading: true, metalness: 0.3, roughness: 0.22, transparent: true, opacity: 0.85 }),
  leaf: () => LP(0x4a6a3c, { roughness: 0.96 }),
  leaf2: () => LP(0x3c5a34, { roughness: 0.96 }),
  cloth: () => LP(0xc9b48a, { roughness: 0.95 }),
  flag: () => LP(0x8f2f37, { roughness: 0.9, side: THREE.DoubleSide }),
};

/* =====================================================================
 *  几何工具
 * ===================================================================== */
function put(g: G, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}
const box = (g: G, w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) =>
  put(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z, ry);
const cyl = (g: G, rt: number, rb: number, h: number, seg: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) =>
  put(g, new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, ry);

/* =====================================================================
 *  地砖（InstancedMesh）
 * ===================================================================== */
interface Slab {
  x: number;
  z: number;
  s: number;
  y: number;
}

function buildSlabField(g: G, slabs: Slab[]) {
  if (!slabs.length) return;
  const geo = new THREE.BoxGeometry(1, 0.07, 1);
  const mesh = new THREE.InstancedMesh(geo, MAT.tile(), slabs.length);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  const d = new THREE.Object3D();
  const c = new THREE.Color();
  slabs.forEach((s, i) => {
    d.position.set(s.x, s.y, s.z);
    d.scale.set(s.s, 1, s.s);
    d.rotation.y = (rand(-0.6, 0.6) * Math.PI) / 180;
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    const edge = s.s > 1 && Math.min(Math.abs(s.x), Math.abs(s.z)) > 5;
    c.setHex(edge ? 0x506572 : s.s > 1 ? 0x86969d : 0x738187).multiplyScalar(rand(0.89, 1.09));
    mesh.setColorAt(i, c);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  g.add(mesh);
}

/** 连续路缘石 */
function buildCurb(g: G, from: number, to: number, at: number, alongX: boolean) {
  const len = 2.0;
  const gap = 0.06;
  const n = Math.floor((to - from) / (len + gap));
  const geo = new THREE.BoxGeometry(alongX ? len : 0.45, 0.18, alongX ? 0.45 : len);
  const mesh = new THREE.InstancedMesh(geo, MAT.curb(), n);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  const d = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const p = from + (i + 0.5) * (len + gap);
    d.position.set(alongX ? p : at, 0.09, alongX ? at : p);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  g.add(mesh);
}

/* =====================================================================
 *  构件
 * ===================================================================== */
function pillar(g: G, x: number, y: number, z: number, h: number, r = 0.16, mat: THREE.Material = MAT.red()) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push(new THREE.Vector2(r * (1.75 - 0.75 * Math.sin(t * Math.PI)), t * 0.26));
  }
  const base = new THREE.Mesh(new THREE.LatheGeometry(pts, 10), MAT.slabDark());
  base.position.set(x, y, z);
  base.castShadow = true;
  g.add(base);
  const shaft = cyl(g, r * 0.88, r, h, 10, mat, x, y + 0.26 + h / 2, z);
  shaft.castShadow = true;
  box(g, r * 3.2, 0.16, r * 3.2, MAT.woodDark(), x, y + 0.26 + h + 0.08, z);
  box(g, r * 2.4, 0.14, r * 2.4, MAT.wood(), x, y + 0.26 + h + 0.22, z);
}

/** 分层青砖墙（天然横缝） */
function brickWall(g: G, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, base = 0x8b8574) {
  const row = 0.46;
  const n = Math.max(1, Math.round(h / row));
  const c = new THREE.Color(base);
  for (let i = 0; i < n; i++) {
    const hh = row - 0.035;
    const cc = c.clone().offsetHSL(0, 0, (i % 2 === 0 ? 0.012 : -0.018) + rand(-0.008, 0.008));
    box(g, w, hh, d, new THREE.MeshStandardMaterial({ color: cc, roughness: 0.95, flatShading: true }), x, y + (i + 0.5) * row, z, ry);
  }
}

function podium(g: G, x: number, z: number, w: number, d: number, h = 0.5, mat: THREE.Material = MAT.slabDark()) {
  box(g, w, h, d, mat, x, h / 2, z);
  box(g, w + 0.42, 0.12, d + 0.42, MAT.slabLight(), x, h - 0.02, z);
}

function railing(g: G, x0: number, z0: number, x1: number, z1: number, y: number, h = 0.85) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const ry = Math.atan2(dx, dz);
  const n = Math.max(2, Math.round(len / 0.75));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    box(g, 0.1, h, 0.1, MAT.woodDark(), x0 + dx * t, y + h / 2, z0 + dz * t, ry);
  }
  box(g, 0.14, 0.1, len, MAT.wood(), x0 + dx / 2, y + h, z0 + dz / 2, ry);
  box(g, 0.1, 0.08, len, MAT.woodDark(), x0 + dx / 2, y + 0.1, z0 + dz / 2, ry);
}

function redLantern(g: G, x: number, y: number, z: number, s = 1) {
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.28 * s, 8, 6), MAT.lamp());
  body.scale.y = 1.3;
  body.position.set(x, y, z);
  body.castShadow = true;
  g.add(body);
  cyl(g, 0.07 * s, 0.07 * s, 0.12 * s, 6, MAT.gold(), x, y + 0.42 * s, z);
  box(g, 0.02, 0.3 * s, 0.02, MAT.woodDark(), x, y + 0.62 * s, z);
  box(g, 0.05, 0.18 * s, 0.05, MAT.redDark(), x, y - 0.5 * s, z);
}

function stoneLantern(g: G, x: number, z: number, warm = true) {
  cyl(g, 0.3, 0.38, 0.22, 8, MAT.slabDark(), x, 0.11, z);
  cyl(g, 0.13, 0.16, 1.0, 8, MAT.slabLight(), x, 0.72, z);
  box(g, 0.52, 0.14, 0.52, MAT.slabDark(), x, 1.29, z);
  const shade = warm
    ? MAT.lamp()
    : new THREE.MeshStandardMaterial({ color: 0x8fd6ff, emissive: 0x3a86c8, emissiveIntensity: 0.9, flatShading: true, roughness: 0.7 });
  box(g, 0.34, 0.42, 0.34, shade, x, 1.57, z);
  box(g, 0.46, 0.1, 0.46, MAT.tileBlue(), x, 1.83, z);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.3, 4), MAT.tileBlue());
  cap.position.set(x, 1.98, z);
  cap.rotation.y = Math.PI / 4;
  cap.castShadow = true;
  g.add(cap);
}

/* =====================================================================
 *  主城
 * ===================================================================== */
export function buildCapitalCity(root: G, col: CollisionWorld): CapitalOut {
  const out: CapitalOut = { interactables: [], npcs: [], update: () => {} };
  const g = root;
  const interact = (i: LiteInteractable) => out.interactables.push(i);
  const exclusions: { x: number; z: number; hw: number; hd: number }[] = [];
  const block = (x: number, z: number, hw: number, hd: number) => exclusions.push({ x, z, hw, hd });
  const blocked = (x: number, z: number, pad = 0.3) =>
    exclusions.some((e) => Math.abs(x - e.x) < e.hw + pad && Math.abs(z - e.z) < e.hd + pad);

  // 预置建筑占地，铺砖时就避开（建筑函数内还会再 block 一次，重复无害）
  for (const it of [
    [-34, 34, 10, 8], [-18, 20, 3.2, 2.4], [32, 28, 9, 8], [46, 46, 12.5, 10.5],
    [-34, -34, 9, 9], [-20, -48, 8, 7], [42, -42, 9.5, 8.5], [26, -24, 7, 7],
    [9.4, -55, 5, 4], [52, -22, 4.2, 4.2],
  ] as [number, number, number, number][]) block(...it);

  /* ---------- 0. 缝隙底衬 ---------- */
  const mortar = new THREE.Mesh(new THREE.PlaneGeometry(156, 156), MAT.mortar());
  mortar.rotation.x = -Math.PI / 2;
  mortar.position.y = -0.04;
  mortar.receiveShadow = true;
  g.add(mortar);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), LP(0x5c5a4c, { roughness: 1 }));
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.07;
  g.add(outer);

  /* ---------- 1. 地砖 ---------- */
  const slabs: Slab[] = [];
  const addGrid = (x0: number, x1: number, z0: number, z1: number, step: number, size: number, skip?: (x: number, z: number) => boolean) => {
    for (let x = x0 + step / 2; x < x1; x += step) {
      for (let z = z0 + step / 2; z < z1; z += step) {
        if (skip && skip(x, z)) continue;
        if (blocked(x, z, 0)) continue;
        slabs.push({ x, z, s: size, y: 0.035 + rand(-0.012, 0.012) });
      }
    }
  };
  const inPlaza = (x: number, z: number) => Math.hypot(x, z) < 15.4;
  addGrid(-6.75, 6.75, -75.75, 75.75, 1.5, 1.47, inPlaza);
  addGrid(-75.75, 75.75, -6.75, 6.75, 1.5, 1.47, inPlaza);
  // 广场四角与主街对缝，避开小巷。
  addGrid(-22.75, 22.75, -22.75, 22.75, 1, 0.97, (x, z) => {
    const r = Math.hypot(x, z);
    return r < 15.4 || r > 22.8 || [x, z].some(t => Math.abs(t) < 7 || Math.abs(Math.abs(t) - 12.5) < 1.3);
  });
  const lane = (x0: number, z0: number, x1: number, z1: number, width = 2.2) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const dirX = (x1 - x0) / len, dirZ = (z1 - z0) / len;
    const nrmX = -dirZ, nrmZ = dirX;
    const cols = Math.max(1, Math.round(width));
    for (let d = 0; d < len; d += 1.0) {
      for (let c = 0; c < cols; c++) {
        const off = (c - (cols - 1) / 2) * 1.0;
        const x = x0 + dirX * d + nrmX * off;
        const z = z0 + dirZ * d + nrmZ * off;
        if (blocked(x, z, 0) || inPlaza(x, z) || Math.min(Math.abs(x), Math.abs(z)) < 7) continue;
        slabs.push({ x, z, s: 0.96, y: 0.03 + rand(-0.01, 0.01) });
      }
    }
  };
  lane(-70, 12.5, 70, 12.5, 2.4);
  lane(-70, -12.5, 70, -12.5, 2.4);
  lane(12.5, -70, 12.5, 70, 2.4);
  lane(-12.5, -70, -12.5, 70, 2.4);
  // 四坊院落：建筑周边 14m 内铺 1.0 小青砖（避开建筑与小巷）
  for (const [fx, fz] of [[-40, 40], [40, 40], [-40, -40], [40, -40], [-20, -48], [46, 46], [32, 28], [-34, -34]]) {
    addGrid(fx - 15, fx + 15, fz - 14, fz + 14, 1.0, 0.94);
  }
  // 入户小径：每栋门前直通最近的主路/小巷
  lane(-34, 42.2, -34, 12.6, 2.4);
  lane(-18, 22.5, -18, 12.6, 2.0);
  lane(32, 38.2, 32, 12.6, 2.6);
  lane(46, 56.6, 46, 12.6, 2.6);
  lane(-34, -27, -34, -12.6, 2.4);
  lane(-20, -41.4, -20, -12.6, 2.4);
  lane(42, -33, 42, -12.6, 2.6);
  lane(26, -17.6, 26, -12.6, 3.0);
  lane(52, -22, 52, -12.6, 2.2);
  buildSlabField(g, slabs);

  buildCurb(g, -76, 76, -6.75, false);
  buildCurb(g, -76, 76, 6.75, false);
  buildCurb(g, -76, 76, -6.75, true);
  buildCurb(g, -76, 76, 6.75, true);

  /* ---------- 2. 八卦广场 ---------- */
  const plaza = new THREE.Group();
  put(plaza, new THREE.CylinderGeometry(15.3, 15.8, 0.16, 56), MAT.slabDark(), 0, 0.08, 0);
  put(plaza, new THREE.CylinderGeometry(14.6, 14.6, 0.14, 56), MAT.slabLight(), 0, 0.2, 0);
  const inlay = new GeoBuilder();
  const gold = 0xc79958, ink = 0x304253, ivory = 0xddd1b0;
  for (const r of [9.45, 9.8, 13.1, 14.35]) {
    inlay.add(new THREE.RingGeometry(r - 0.11, r, 96), gold, [0, 0.28, 0], [-Math.PI / 2, 0, 0]);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    inlay.add(new THREE.CircleGeometry(9.3, 12, a - Math.PI / 8, Math.PI / 4 - 0.012),
      i % 2 ? ink : 0x748289, [0, 0.28, 0], [-Math.PI / 2, 0, 0]);
    // 乾兑离震坤艮坎巽：从内到外画三爻。
    const gua = [7, 3, 5, 1, 0, 4, 2, 6][i];
    for (let k = 0; k < 3; k++) {
      const whole = gua & (1 << k);
      for (const dx of whole ? [0] : [-1.05, 1.05]) {
        const r = 10.6 + 0.78 * k;
        inlay.add(new THREE.BoxGeometry(whole ? 3.8 : 1.7, 0.03, 0.35), gold,
          [Math.sin(a) * r + Math.cos(a) * dx, 0.29, Math.cos(a) * r - Math.sin(a) * dx], [0, a, 0]);
      }
    }
  }
  for (const s of [-1, 1]) {
    inlay.add(new THREE.CircleGeometry(6, 36, s * Math.PI / 2, Math.PI), s > 0 ? ink : ivory,
      [0, 0.29, 0], [-Math.PI / 2, 0, 0]);
    inlay.add(new THREE.CircleGeometry(3, 36), s > 0 ? ink : ivory, [0, 0.3, s * 3], [-Math.PI / 2, 0, 0]);
    inlay.add(new THREE.CircleGeometry(0.68, 16), s > 0 ? ivory : ink, [0, 0.31, s * 3], [-Math.PI / 2, 0, 0]);
  }
  const pattern = new THREE.Mesh(inlay.build(), LPVertex());
  pattern.receiveShadow = true;
  plaza.add(pattern);
  g.add(plaza);
  col.addCircle(0, 0, 2.4);

  // 青铜八卦鼎
  const ding = new THREE.Group();
  const belly = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.85, 1.5, 10), MAT.bronze());
  belly.position.y = 1.5;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.12, 5, 20), MAT.bronzeDark());
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 2.28;
  ding.add(belly, rim);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const w = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.05, 4, 8), MAT.bronzeDark());
    w.position.set(Math.sin(a) * 1.68, 1.5, Math.cos(a) * 1.68);
    w.rotation.y = a;
    ding.add(w);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.4;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.24, 1.0, 6), MAT.bronze());
    leg.position.set(Math.sin(a) * 1.2, 0.5, Math.cos(a) * 1.2);
    leg.rotation.z = Math.sin(a) * 0.12;
    leg.rotation.x = -Math.cos(a) * 0.12;
    ding.add(leg);
  }
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.09, 4, 12, Math.PI), MAT.bronze());
    ear.position.set(s * 1.55, 2.05, 0);
    ear.rotation.y = Math.PI / 2;
    ding.add(ear);
  }
  ding.position.set(0, 0.45, 0);
  ding.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
  g.add(ding);

  const smoke: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(
      new THREE.ConeGeometry(0.55 - i * 0.1, 2.0 + i * 0.8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xcfe0dc, transparent: true, opacity: 0.14 - i * 0.025,
        depthWrite: false, blending: THREE.AdditiveBlending,
      })
    );
    s.position.set(0, 3.4 + i * 1.2, 0);
    g.add(s);
    smoke.push(s);
  }

  /* ---------- 3. 城墙与四门 ---------- */
  const W = 76;
  const wallH = 9;
  const wallSeg = (cx: number, cz: number, hw: number, hd: number, alongX: boolean) => {
    brickWall(g, cx, 0, cz, alongX ? hw * 2 : hd * 2, wallH, alongX ? hd * 2 : hw * 2, 0, 0x8b8574);
    box(g, alongX ? hw * 2 + 0.4 : hd * 2 + 0.6, 0.5, alongX ? hd * 2 + 0.6 : hw * 2 + 0.4, MAT.brickDark(), cx, wallH + 0.25, cz);
    col.addBox(cx, cz, alongX ? hw : hd, alongX ? hd : hw);
  };
  for (const zz of [-W, W]) {
    wallSeg(-42, zz, 34, 1.4, true);
    wallSeg(42, zz, 34, 1.4, true);
    for (let x = -74; x <= 74; x += 7.4) {
      if (Math.abs(x) < 6) continue;
      box(g, 2.2, 1.3, 1.0, MAT.brick(), x, wallH + 0.9, zz);
    }
  }
  for (const xx of [-W, W]) {
    wallSeg(xx, -42, 34, 1.4, false);
    wallSeg(xx, 42, 34, 1.4, false);
    for (let z = -74; z <= 74; z += 7.4) {
      if (Math.abs(z) < 6) continue;
      box(g, 1.0, 1.3, 2.2, MAT.brick(), xx, wallH + 0.9, z);
    }
  }

  const gate = (x: number, z: number, ry: number, name: string) => {
    const gd = new THREE.Group();
    brickWall(gd, 0, 0, 0, 12, 10.6, 5.4, 0, 0x6b665a);
    box(gd, 7.6, 7.2, 0.5, new THREE.MeshStandardMaterial({ color: 0x15130f, roughness: 1 }), 0, 3.6, -2.6);
    for (const sx of [-1.9, 1.9]) {
      box(gd, 3.8, 7, 0.32, MAT.redDark(), sx, 3.5, -2.72);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const stud = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 4), MAT.gold());
          stud.position.set(sx + (c - 1) * 0.9, 2.2 + r * 1.6, -2.9);
          gd.add(stud);
        }
      }
    }
    for (let i = -5; i <= 5; i += 1.6) box(gd, 0.16, 0.9, 0.16, MAT.red(), i, 11.1, 2.2);
    box(gd, 11, 0.16, 0.24, MAT.red(), 0, 11.6, 2.2);
    box(gd, 10, 3.4, 4.4, MAT.wood(), 0, 12.4, 0);
    for (const sx of [-4.4, -1.5, 1.5, 4.4]) pillar(gd, sx, 10.6, 2.15, 3.2, 0.2);
    gableRoof(gd, 0, 14.1, 0, 11.4, 5.2, 2.0, 0x34635e);
    box(gd, 6.6, 2.4, 3.4, MAT.wood(), 0, 16.6, 0);
    gableRoof(gd, 0, 17.8, 0, 7.6, 3.8, 1.5, 0x34635e);
    box(gd, 3.6, 1.0, 0.16, MAT.gold(), 0, 13.0, 2.2);
    gd.position.set(x, 0, z);
    gd.rotation.y = ry;
    gd.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    g.add(gd);
    redLantern(g, x + Math.sin(ry + Math.PI / 2) * 5.2, 12.6, z + Math.cos(ry + Math.PI / 2) * 5.2, 1.2);
    redLantern(g, x + Math.sin(ry - Math.PI / 2) * 5.2, 12.6, z + Math.cos(ry - Math.PI / 2) * 5.2, 1.2);
    col.addBox(x, z, 4.4, 3.0);
    block(x, z, 7, 4);
    interact({ id: `gate-${name}`, label: name, kind: "notice", pos: new THREE.Vector3(x, 0, z), radius: 6, scenes: ["capital"] });
  };
  gate(0, W, Math.PI, "南门 · 朱雀门");
  gate(0, -W, 0, "北门 · 玄武门");
  gate(-W, 0, Math.PI / 2, "西门 · 白虎门");
  gate(W, 0, -Math.PI / 2, "东门 · 青龙门");

  /* ---------- 4. 天工锻造阁 (-34, 34) ---------- */
  const forge = (bx: number, bz: number) => {
    block(bx, bz, 10, 8);
    podium(g, bx, bz, 19, 14, 0.34);
    podium(g, bx, bz, 17.4, 12.6, 0.62);
    for (let i = 0; i < 3; i++) {
      box(g, 5.4 - i * 0.5, 0.2, 1.0, MAT.slabLight(), bx, 0.1 + i * 0.2, bz + 7.6 + (2 - i) * 0.9);
    }
    brickWall(g, bx, 0.62, bz - 5.6, 16.4, 5.6, 0.6);
    brickWall(g, bx - 8, 0.62, bz - 0.4, 0.6, 5.6, 10.4);
    brickWall(g, bx + 8, 0.62, bz - 0.4, 0.6, 5.6, 10.4);
    for (const sx of [-7.2, -2.6, 2.6, 7.2]) pillar(g, bx + sx, 0.62, bz + 5.4, 5.4);
    for (const sx of [-7.2, 7.2]) pillar(g, bx + sx, 0.62, bz - 5.0, 5.4);
    box(g, 16.6, 0.3, 0.34, MAT.woodDark(), bx, 0.62 + 5.55, bz + 5.4);
    for (let i = -7; i <= 7; i += 1.4) box(g, 0.34, 0.28, 0.5, MAT.wood(), bx + i, 0.62 + 5.86, bz + 5.4);
    gableRoof(g, bx, 0.62 + 5.9, bz, 17.4, 12.2, 2.5);
    for (const sx of [-5.2, 5.2]) {
      brickWall(g, bx + sx, 0.6, bz - 4.6, 1.5, 8.6, 1.5);
      cyl(g, 1.0, 1.0, 0.32, 8, MAT.brickDark(), bx + sx, 9.3, bz - 4.6);
    }
    // 熔炉
    const fx = bx + 3.4, fz = bz - 3.2;
    brickWall(g, fx, 0.6, fz, 2.6, 1.5, 2.2, 0, 0x7a5038);
    box(g, 1.3, 0.8, 0.1, new THREE.MeshBasicMaterial({ color: 0xff7a2a, transparent: true, opacity: 0.95 }), fx, 1.45, fz + 1.14);
    const fireLight = new THREE.PointLight(0xff8a3a, 2.8, 14, 2);
    fireLight.position.set(fx, 1.9, fz + 0.9);
    g.add(fireLight);
    // 铁砧
    const ax = bx - 2.6, az = bz + 1.4;
    box(g, 0.6, 0.5, 0.6, MAT.woodDark(), ax, 0.9, az);
    box(g, 1.5, 0.28, 0.55, MAT.iron(), ax, 1.28, az);
    box(g, 0.5, 0.16, 0.2, MAT.iron(), ax + 0.86, 1.34, az);
    box(g, 0.14, 0.14, 0.14, MAT.iron(), ax - 0.6, 1.44, az);
    // 淬火水桶
    cyl(g, 0.42, 0.38, 0.7, 10, MAT.wood(), bx - 4.2, 0.97, bz + 2.6);
    const wtr = new THREE.Mesh(new THREE.CircleGeometry(0.36, 12), MAT.water());
    wtr.rotation.x = -Math.PI / 2;
    wtr.position.set(bx - 4.2, 1.31, bz + 2.6);
    g.add(wtr);
    for (const y of [0.8, 1.1]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 4, 12), MAT.iron());
      band.rotation.x = Math.PI / 2;
      band.position.set(bx - 4.2, y, bz + 2.6);
      g.add(band);
    }
    // 兵器架
    const rx = bx - 6.4, rz = bz - 4.4;
    for (const sx of [-1.2, 1.2]) cyl(g, 0.07, 0.08, 2.1, 6, MAT.woodDark(), rx + sx, 1.05, rz);
    box(g, 2.7, 0.12, 0.14, MAT.wood(), rx, 0.7, rz);
    box(g, 2.7, 0.12, 0.14, MAT.wood(), rx, 1.6, rz);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.7 - i * 0.2, 0.03), MAT.iron());
      blade.position.set(rx - 0.8 + i * 0.66, 1.2 + i * 0.1, rz + 0.06);
      blade.rotation.z = -0.06 + i * 0.05;
      g.add(blade);
    }
    // 木柴 + 矿石筐
    for (let i = 0; i < 5; i++) {
      const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.2, 6), MAT.woodDark());
      lg.rotation.z = Math.PI / 2;
      lg.position.set(bx + 6.4, 0.78 + Math.floor(i / 3) * 0.26, bz + 3.4 + (i % 3) * 0.32);
      g.add(lg);
    }
    cyl(g, 0.5, 0.42, 0.6, 8, MAT.woodLight(), bx + 6.6, 0.93, bz - 1.2);
    for (let i = 0; i < 4; i++) {
      const ore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 0), MAT.iron());
      ore.position.set(bx + 6.6 + rand(-0.24, 0.24), 1.24, bz - 1.2 + rand(-0.24, 0.24));
      g.add(ore);
    }
    // 水车：立轮跨在水槽上（轴沿 Z，轮盘在 XY 平面），下缘浸入水面
    const wx = bx + 10.1, wz = bz + 3.9, wy = 1.55;
    const R = 1.55;
    const wheel = new THREE.Group();
    // 双外圈 + 双内圈
    for (const zz of [-0.4, 0.4]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.085, 5, 22), MAT.wood());
      rim.position.z = zz;
      rim.castShadow = true;
      wheel.add(rim);
      const inner = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.055, 4, 14), MAT.woodDark());
      inner.position.z = zz;
      wheel.add(inner);
    }
    // 辐条 10 根（贯通两圈）
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.08, R * 2 - 0.1, 0.08), MAT.woodDark());
      sp.rotation.z = a;
      sp.castShadow = true;
      wheel.add(sp);
      // 轮缘短撑（辐条与内圈之间加粗）
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.06), MAT.wood());
      brace.position.set(Math.cos(a) * 1.08, Math.sin(a) * 1.08, 0);
      brace.rotation.z = a;
      wheel.add(brace);
    }
    // 12 片水斗（径向略斜，兜水）
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.86), MAT.woodLight());
      paddle.position.set(Math.cos(a) * (R - 0.12), Math.sin(a) * (R - 0.12), 0);
      paddle.rotation.z = a + 0.32;
      paddle.castShadow = true;
      wheel.add(paddle);
    }
    // 轮毂 + 横轴
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.15, 10), MAT.woodDark());
    hub.rotation.x = Math.PI / 2;
    wheel.add(hub);
    wheel.position.set(wx, wy, wz);
    g.add(wheel);
    // 轴（穿出两侧）
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 2.0, 8), MAT.woodDark());
    axle.rotation.x = Math.PI / 2;
    axle.position.set(wx, wy, wz);
    axle.castShadow = true;
    g.add(axle);
    // 两侧 A 形支架 + 轴承座
    for (const zz of [-0.98, 0.98]) {
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.0, 0.13), MAT.wood());
        leg.position.set(wx + sx * 0.42, 0.92, wz + zz);
        leg.rotation.z = sx * 0.28;
        leg.castShadow = true;
        g.add(leg);
      }
      box(g, 1.05, 0.14, 0.24, MAT.woodDark(), wx, 1.42, wz + zz);
    }
    // 水槽（加长）+ 水面 + 溢流板
    box(g, 3.8, 0.56, 1.5, MAT.woodDark(), wx, 0.28, wz);
    box(g, 3.9, 0.08, 1.6, MAT.wood(), wx, 0.6, wz);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 1.26), MAT.water());
    water.rotation.x = -Math.PI / 2;
    water.position.set(wx, 0.5, wz);
    g.add(water);
    // 水花（轮子入水处的白点）
    for (let i = 0; i < 6; i++) {
      const spray = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 0), new THREE.MeshBasicMaterial({ color: 0xdff0f4, transparent: true, opacity: 0.55 }));
      spray.position.set(wx - 0.9 + i * 0.36, 0.62 + rand(0, 0.14), wz + rand(-0.3, 0.3));
      g.add(spray);
    }
    col.addBox(bx, bz - 5.6, 8.2, 0.4);
    col.addBox(bx - 8, bz - 0.4, 0.4, 5.2);
    col.addBox(bx + 8, bz - 0.4, 0.4, 5.2);
    col.addBox(fx, fz, 1.4, 1.2);
    col.addBox(ax, az, 0.8, 0.5);
    col.addBox(bx + 6.6, bz - 1.2, 0.55, 0.55);
    col.addCircle(bx + 10.1, bz + 3.9, 2.0);

    const npc = createNpc("master");
    npc.root.position.set(bx - 0.4, 0.62, bz + 2.6);
    npc.root.rotation.y = Math.atan2(-(bx - 0.4), -(bz + 2.6));
    g.add(npc.root);
    out.npcs.push(npc.rig);
    col.addCircle(bx - 0.4, bz + 2.6, 0.44);
    interact({ id: "forgeCapital", label: "天工锻造阁 · 欧冶子", kind: "forge", pos: new THREE.Vector3(bx - 0.4, 0, bz + 7.8), radius: 3.6, scenes: ["capital"] });
    return { wheel };
  };
  const forgeRefs = forge(-34, 34);

  /* ---------- 5. 行脚货郎货摊 (-18, 20) ---------- */
  {
    const sx = -18, sz = 20;
    block(sx, sz, 3.2, 2.4);
    podium(g, sx, sz, 5.6, 3.4, 0.22);
    for (const [ox, oz] of [[-2.4, -1.4], [2.4, -1.4], [-2.4, 1.4], [2.4, 1.4]]) {
      cyl(g, 0.07, 0.08, 2.6, 6, MAT.woodDark(), sx + ox, 1.5, sz + oz);
    }
    const awning = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 4.0), MAT.cloth());
    awning.rotation.x = -Math.PI / 2.35;
    awning.position.set(sx, 2.9, sz + 0.4);
    awning.castShadow = true;
    g.add(awning);
    box(g, 5.2, 0.12, 2.2, MAT.wood(), sx, 1.02, sz + 0.2);
    for (let i = 0; i < 5; i++) cyl(g, 0.1, 0.12, 0.3, 7, MAT.white(), sx - 2.0 + i * 0.5, 1.24, sz + 0.5);
    for (let i = 0; i < 2; i++) {
      const sc = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.44, 8), MAT.paper());
      sc.rotation.z = Math.PI / 2;
      sc.position.set(sx + 0.9 + i * 0.3, 1.12, sz - 0.2);
      g.add(sc);
    }
    box(g, 0.5, 0.34, 0.44, MAT.woodLight(), sx + 1.9, 1.26, sz + 0.2);
    box(g, 0.42, 0.28, 0.36, MAT.wood(), sx - 2.4, 1.23, sz - 0.3);
    col.addBox(sx, sz, 2.7, 1.2);

    const ped = createNpc("peddler");
    ped.root.position.set(sx + 0.2, 0.22, sz - 1.2);
    ped.root.rotation.y = Math.atan2(-sx, -sz);
    g.add(ped.root);
    out.npcs.push(ped.rig);
    col.addCircle(sx + 0.2, sz - 1.2, 0.42);
    interact({ id: "peddler", label: "行脚货郎", kind: "npc", pos: new THREE.Vector3(sx + 0.2, 0, sz - 1.2), radius: 2.8, scenes: ["capital"] });
  }

  /* ---------- 6. 悦来酒楼 (32, 28) ---------- */
  {
    const bx = 32, bz = 28;
    block(bx, bz, 9, 8);
    podium(g, bx, bz, 17, 14, 0.5);
    brickWall(g, bx, 0.5, bz - 5.2, 14.4, 4.4, 0.6, 0, 0xb0a58e);
    for (const sx of [-6.2, -2.2, 2.2, 6.2]) pillar(g, bx + sx, 0.5, bz + 5.6, 4.4);
    box(g, 3.2, 3.2, 0.16, MAT.woodDark(), bx, 2.1, bz + 5.9);
    box(g, 2.6, 2.8, 0.06, MAT.woodLight(), bx, 2.1, bz + 6.0);
    for (const sx of [-5.0, 5.0]) {
      box(g, 2.2, 1.9, 0.1, MAT.woodDark(), bx + sx, 2.4, bz + 5.9);
      for (let i = -2; i <= 2; i++) box(g, 0.08, 1.9, 0.14, MAT.woodLight(), bx + sx + i * 0.4, 2.4, bz + 5.92);
    }
    box(g, 4.6, 1.1, 0.18, MAT.woodDark(), bx, 4.5, bz + 6.0);
    box(g, 4.2, 0.8, 0.06, MAT.gold(), bx, 4.5, bz + 6.1);
    box(g, 3.2, 0.5, 0.04, MAT.redDark(), bx, 4.5, bz + 6.14);
    gableRoof(g, bx, 5.0, bz + 5.6, 15.4, 2.6, 1.2);
    brickWall(g, bx, 5.0, bz - 1.6, 13.6, 3.4, 9.2, 0, 0xb0a58e);
    for (const sx of [-6.4, 6.4]) pillar(g, bx + sx, 5.0, bz + 4.4, 3.4);
    box(g, 14.6, 0.24, 2.4, MAT.wood(), bx, 5.0, bz + 5.9);
    railing(g, bx - 7.2, bz + 7.0, bx + 7.2, bz + 7.0, 5.24, 0.8);
    for (const sx of [-6.0, -2.0, 2.0, 6.0]) cyl(g, 0.1, 0.11, 3.2, 6, MAT.red(), bx + sx, 6.6, bz + 7.0);
    for (const sx of [-4.2, 0, 4.2]) {
      box(g, 2.2, 1.7, 0.1, MAT.woodDark(), bx + sx, 6.8, bz + 3.2);
      box(g, 2.0, 1.5, 0.04, MAT.paper(), bx + sx, 6.8, bz + 3.26);
    }
    gableRoof(g, bx, 8.4, bz, 15.4, 11.4, 2.4);
    redLantern(g, bx - 4.6, 4.0, bz + 6.6, 1.1);
    redLantern(g, bx + 4.6, 4.0, bz + 6.6, 1.1);
    redLantern(g, bx - 6.9, 7.6, bz + 7.2, 0.9);
    redLantern(g, bx + 6.9, 7.6, bz + 7.2, 0.9);
    // 茶摊
    for (const [ox, oz] of [[-5.4, 9.4], [0, 10.2], [5.4, 9.4]]) {
      const tx = bx + ox, tz = bz + oz;
      cyl(g, 0.52, 0.56, 0.1, 8, MAT.wood(), tx, 0.78, tz);
      cyl(g, 0.09, 0.11, 0.72, 6, MAT.woodDark(), tx, 0.42, tz);
      for (const [ax, az] of [[-0.95, 0], [0.95, 0]]) {
        box(g, 1.2, 0.1, 0.34, MAT.wood(), tx + ax, 0.55, tz + az);
        box(g, 0.1, 0.5, 0.3, MAT.woodDark(), tx + ax - 0.45, 0.28, tz + az);
        box(g, 0.1, 0.5, 0.3, MAT.woodDark(), tx + ax + 0.45, 0.28, tz + az);
      }
      cyl(g, 0.11, 0.13, 0.2, 8, MAT.paper(), tx - 0.12, 0.9, tz);
      for (let i = 0; i < 2; i++) cyl(g, 0.06, 0.05, 0.07, 6, MAT.white(), tx + 0.18 + i * 0.2, 0.84, tz + 0.1);
      col.addCircle(tx, tz, 0.7);
    }
    col.addBox(bx, bz, 7.4, 6.4);
    col.addBox(bx, bz + 5.9, 7.4, 1.3);

    const inn = createNpc("innkeeper");
    inn.root.position.set(bx + 2.8, 0.5, bz + 6.6);
    inn.root.rotation.y = Math.PI;
    g.add(inn.root);
    out.npcs.push(inn.rig);
    col.addCircle(bx + 2.8, bz + 6.6, 0.44);
    interact({ id: "innCapital", label: "悦来酒楼 · 掌柜", kind: "npc", pos: new THREE.Vector3(bx + 2.8, 0, bz + 6.6), radius: 3.4, scenes: ["capital"] });
  }

  /* ---------- 7. 龙门镖局 (46, 46) ---------- */
  {
    const bx = 46, bz = 46;
    block(bx, bz, 12.5, 10.5);
    podium(g, bx, bz, 25, 21, 0.12);
    const wSeg = (x: number, z: number, len: number, ry: number) => {
      brickWall(g, x, 0.36, z, len, 3.0, 0.55, ry);
      box(g, len + 0.1, 0.16, 0.75, MAT.brickDark(), x, 3.42, z, ry);
      col.addBox(x, z, Math.abs(len * Math.cos(ry)) / 2 + 0.3, Math.abs(len * Math.sin(ry)) / 2 + 0.3);
    };
    wSeg(bx, bz - 10.2, 24, 0);
    wSeg(bx - 12, bz, 20, Math.PI / 2);
    wSeg(bx + 12, bz, 20, Math.PI / 2);
    wSeg(bx - 7.6, bz + 10.2, 8.4, 0);
    wSeg(bx + 7.6, bz + 10.2, 8.4, 0);
    box(g, 7.4, 4.6, 1.4, MAT.woodDark(), bx, 2.66, bz + 10.2);
    gableRoof(g, bx, 4.96, bz + 10.2, 8.8, 2.6, 1.2);
    box(g, 3.4, 0.9, 0.14, MAT.gold(), bx, 4.1, bz + 10.9);
    podium(g, bx - 1.5, bz - 4.5, 14, 9, 0.4);
    brickWall(g, bx - 1.5, 0.4, bz - 8.4, 12.4, 3.6, 0.5, 0, 0xa89a80);
    for (const sx of [-5.4, 0, 5.4]) pillar(g, bx - 1.5 + sx, 0.4, bz - 4.2, 3.6, 0.16);
    gableRoof(g, bx - 1.5, 4.0, bz - 4.6, 13.4, 8.6, 2.0);
    cyl(g, 0.07, 0.08, 7.0, 6, MAT.woodDark(), bx + 9.4, 3.86, bz + 9.6);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.5), MAT.flag());
    flag.position.set(bx + 10.7, 6.3, bz + 9.6);
    flag.rotation.y = -0.15;
    g.add(flag);
    box(g, 1.2, 0.5, 0.03, MAT.paper(), bx + 10.7, 6.3, bz + 9.55);
    // 镖车
    const cart = new THREE.Group();
    box(cart, 3.4, 0.18, 1.8, MAT.wood(), 0, 0.86, 0);
    box(cart, 3.2, 1.5, 1.7, MAT.woodDark(), 0, 1.7, 0);
    for (const [wx, wz] of [[-1.2, 0.95], [1.2, 0.95], [-1.2, -0.95], [1.2, -0.95]]) {
      const wh = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.07, 5, 12), MAT.woodDark());
      wh.position.set(wx, 0.52, wz);
      wh.rotation.y = Math.PI / 2;
      cart.add(wh);
      for (let i = 0; i < 6; i++) {
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.0, 0.06), MAT.wood());
        sp.position.set(wx, 0.52, wz);
        sp.rotation.x = (i / 6) * Math.PI;
        cart.add(sp);
      }
    }
    box(cart, 1.7, 0.1, 0.1, MAT.woodDark(), 0, 1.0, 1.2);
    for (const cx of [-0.7, 0.7]) box(cart, 1.1, 0.7, 1.1, MAT.woodLight(), cx, 2.6, 0.1);
    cart.position.set(bx + 6.0, 0.36, bz + 4.2);
    cart.rotation.y = 0.42;
    cart.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    g.add(cart);
    col.addBox(bx + 6.0, bz + 4.2, 2.0, 1.4);
    for (const [cx, cz, s] of [[bx - 7, bz + 5, 1.0], [bx - 6, bz + 6.4, 0.8], [bx + 2.4, bz + 6.2, 0.9]]) {
      box(g, 0.9 * s, 0.8 * s, 0.9 * s, MAT.woodLight(), cx, 0.36 + 0.4 * s, cz);
      box(g, 0.96 * s, 0.08 * s, 0.96 * s, MAT.woodDark(), cx, 0.36 + 0.8 * s, cz);
      col.addCircle(cx, cz, 0.55 * s);
    }
    for (let i = 0; i < 3; i++) {
      const sack = new THREE.Mesh(new THREE.SphereGeometry(0.4, 7, 5), MAT.cloth());
      sack.scale.set(1, 0.8, 0.7);
      sack.position.set(bx - 4.4 + i * 0.8, 0.66, bz + 7.2);
      sack.castShadow = true;
      g.add(sack);
    }
    col.addBox(bx + 9.4, bz + 9.6, 0.3, 0.3);

    const esc = createNpc("escort");
    esc.root.position.set(bx + 1.8, 0.36, bz + 11.4);
    esc.root.rotation.y = Math.PI;
    g.add(esc.root);
    out.npcs.push(esc.rig);
    col.addCircle(bx + 1.8, bz + 11.4, 0.44);
    interact({ id: "escort", label: "龙门镖局 · 总镖头", kind: "npc", pos: new THREE.Vector3(bx + 1.8, 0, bz + 11.4), radius: 3.6, scenes: ["capital"] });
  }

  /* ---------- 8. 文渊藏经阁 (-34, -34) ---------- */
  {
    const bx = -34, bz = -34;
    block(bx, bz, 9, 9);
    podium(g, bx, bz, 17, 17, 0.7);
    let y = 0.7;
    for (let i = 0; i < 3; i++) {
      const r = 5.8 - i * 1.1;
      const h = 3.4 - i * 0.3;
      brickWall(g, bx, y, bz, r * 1.7, h, r * 1.7, Math.PI / 8, i === 0 ? 0xa89a80 : 0x9a8c74);
      const eave = new THREE.Mesh(new THREE.ConeGeometry(r * 1.55, 1.3, 8), MAT.tileGreen());
      eave.position.set(bx, y + h + 0.42, bz);
      eave.rotation.y = Math.PI / 8;
      eave.castShadow = true;
      g.add(eave);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU + Math.PI / 8;
        box(g, 0.3, 0.22, 0.5, MAT.wood(), bx + Math.sin(a) * (r * 0.95), y + h + 0.1, bz + Math.cos(a) * (r * 0.95), a);
      }
      for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        box(g, 1.1, 1.9, 0.12, MAT.woodDark(), bx + Math.sin(a) * (r * 0.86), y + 1.1, bz + Math.cos(a) * (r * 0.86), a);
      }
      if (i === 0) {
        for (const a of [0.5, 1.2, 1.9, 2.6, 3.3, 4.0, 4.7, 5.4]) {
          redLantern(g, bx + Math.sin(a) * (r + 1.0), y + h * 0.8, bz + Math.cos(a) * (r + 1.0), 0.75);
        }
      }
      y += h + 0.86;
    }
    cyl(g, 0.1, 0.36, 2.6, 6, MAT.gold(), bx, y + 1.3, bz);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), MAT.gold());
    ball.position.set(bx, y + 2.7, bz);
    g.add(ball);
    for (const sx of [-3.0, 3.0]) {
      const lion = new THREE.Group();
      box(lion, 0.72, 0.34, 1.0, MAT.slabLight(), 0, 0.17, 0);
      box(lion, 0.68, 0.9, 0.7, MAT.slabLight(), 0, 0.72, 0.05);
      box(lion, 0.56, 0.56, 0.56, MAT.slabLight(), 0, 1.38, 0.14);
      for (const ex of [-0.2, 0.2]) {
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 4), MAT.slabDark());
        ear.position.set(ex, 1.62, 0.16);
        lion.add(ear);
      }
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.5, 4), MAT.slabDark());
      tail.position.set(0, 1.1, -0.42);
      tail.rotation.x = -0.4;
      lion.add(tail);
      lion.position.set(bx + sx, 0.7, bz + 7.0);
      lion.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      g.add(lion);
      col.addCircle(bx + sx, bz + 7.0, 0.52);
    }
    box(g, 1.5, 2.4, 0.32, MAT.slabDark(), bx + 6.0, 1.9, bz + 6.6, -0.26);
    box(g, 1.7, 0.22, 0.42, MAT.slabLight(), bx + 6.0, 3.16, bz + 6.6, -0.26);
    col.addBox(bx, bz, 5.4, 5.4);

    const sage = createNpc("sage");
    sage.root.position.set(bx + 1.2, 0.7, bz + 8.2);
    sage.root.rotation.y = Math.PI;
    g.add(sage.root);
    out.npcs.push(sage.rig);
    col.addCircle(bx + 1.2, bz + 8.2, 0.42);
    interact({ id: "sage", label: "文渊藏经阁 · 隐士", kind: "npc", pos: new THREE.Vector3(bx + 1.2, 0, bz + 8.2), radius: 3.2, scenes: ["capital"] });
  }

  /* ---------- 9. 回春堂 (-20, -48) ---------- */
  {
    const bx = -20, bz = -48;
    block(bx, bz, 8, 7);
    podium(g, bx, bz, 15, 13, 0.44);
    brickWall(g, bx, 0.44, bz - 4.0, 12.6, 3.8, 0.6, 0, 0xded6c4);
    for (const sx of [-5.4, -1.8, 1.8, 5.4]) pillar(g, bx + sx, 0.44, bz + 4.6, 3.8, 0.16, MAT.redDark());
    box(g, 3.0, 2.6, 0.14, MAT.woodDark(), bx, 1.74, bz + 4.9);
    box(g, 2.6, 2.2, 0.06, MAT.woodLight(), bx, 1.74, bz + 4.96);
    for (const sx of [-3.6, 3.6]) {
      box(g, 1.9, 1.4, 0.1, MAT.woodDark(), bx + sx, 2.4, bz + 4.9);
      box(g, 1.7, 1.2, 0.04, MAT.paper(), bx + sx, 2.4, bz + 4.95);
    }
    gableRoof(g, bx, 4.24, bz, 13.6, 11.6, 2.1);
    box(g, 3.4, 0.9, 0.16, MAT.woodDark(), bx, 3.3, bz + 5.1);
    box(g, 3.0, 0.62, 0.06, MAT.paper(), bx, 3.3, bz + 5.2);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 5; c++) {
        box(g, 0.5, 0.34, 0.1, MAT.wood(), bx - 5.2 + c * 0.58, 1.1 + r * 0.4, bz + 6.0);
        box(g, 0.1, 0.06, 0.12, MAT.gold(), bx - 5.2 + c * 0.58, 1.1 + r * 0.4, bz + 6.06);
      }
    }
    for (const sx of [-4.4, 4.4]) cyl(g, 0.07, 0.08, 2.6, 6, MAT.wood(), bx + sx, 1.74, bz + 6.4);
    box(g, 9.0, 0.09, 0.1, MAT.wood(), bx, 2.9, bz + 6.4);
    for (let i = 0; i < 6; i++) {
      box(g, 0.52, 0.74, 0.04, MAT.paper(), bx - 3.4 + i * 1.36, 2.46, bz + 6.4);
      box(g, 0.4, 0.5, 0.05, MAT.leaf2(), bx - 3.4 + i * 1.36, 2.34, bz + 6.42);
    }
    for (let i = 0; i < 4; i++) {
      cyl(g, 0.24, 0.3, 0.52, 8, LP(0x6f9f8f, { roughness: 0.55 }), bx + 5.4 + (i % 2) * 0.56, 0.88, bz + 5.6 + Math.floor(i / 2) * 0.56);
    }
    col.addBox(bx, bz, 6.6, 5.2);

    const doc = createNpc("doctor");
    doc.root.position.set(bx - 1.6, 0.44, bz + 6.2);
    doc.root.rotation.y = Math.PI;
    g.add(doc.root);
    out.npcs.push(doc.rig);
    col.addCircle(bx - 1.6, bz + 6.2, 0.42);
    interact({ id: "doctor", label: "回春堂 · 郎中", kind: "npc", pos: new THREE.Vector3(bx - 1.6, 0, bz + 6.2), radius: 2.8, scenes: ["capital"] });
  }

  /* ---------- 10. 正气武馆 (42, -42) ---------- */
  {
    const bx = 42, bz = -42;
    block(bx, bz, 9.5, 8.5);
    podium(g, bx, bz, 19, 16, 0.44);
    podium(g, bx, bz, 17, 14, 0.72);
    for (let i = 0; i < 3; i++) {
      box(g, 6.0 - i * 0.4, 0.24, 1.0, MAT.slabLight(), bx, 0.12 + i * 0.24, bz + 8.4 + (2 - i) * 0.85);
    }
    brickWall(g, bx, 0.72, bz - 6.0, 15.6, 5.6, 0.6, 0, 0xa89a80);
    for (const sx of [-7.0, -2.4, 2.4, 7.0]) pillar(g, bx + sx, 0.72, bz + 6.0, 5.6);
    box(g, 4.0, 4.0, 0.16, MAT.woodDark(), bx, 2.7, bz + 6.3);
    box(g, 3.4, 3.4, 0.06, MAT.woodLight(), bx, 2.7, bz + 6.36);
    box(g, 5.0, 1.2, 0.18, MAT.woodDark(), bx, 5.3, bz + 6.4);
    box(g, 4.4, 0.86, 0.06, MAT.gold(), bx, 5.3, bz + 6.5);
    for (let i = -7.5; i <= 7.5; i += 1.5) box(g, 0.36, 0.3, 0.54, MAT.wood(), bx + i, 6.5, bz + 6.1);
    gableRoof(g, bx, 6.9, bz, 16.6, 14.4, 2.8);
    for (const sx of [-5.2, 5.2]) {
      for (let i = 0; i < 2; i++) cyl(g, 0.06, 0.07, 1.9, 6, MAT.woodDark(), bx + sx + i * 1.4, 1.72, bz + 7.6);
      box(g, 2.0, 0.1, 0.12, MAT.wood(), bx + sx + 0.7, 1.4, bz + 7.6);
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.5, 0.02), MAT.iron());
      bl.position.set(bx + sx + 0.4, 2.0, bz + 7.66);
      g.add(bl);
      const bl2 = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.3, 0.02), MAT.iron());
      bl2.position.set(bx + sx + 1.1, 1.9, bz + 7.66);
      bl2.rotation.z = 0.08;
      g.add(bl2);
    }
    col.addBox(bx, bz, 7.8, 6.8);

    const coach = createNpc("coach");
    coach.root.position.set(bx + 1.8, 0.44, bz + 9.2);
    coach.root.rotation.y = Math.PI;
    g.add(coach.root);
    out.npcs.push(coach.rig);
    col.addCircle(bx + 1.8, bz + 9.2, 0.44);
    interact({ id: "coach", label: "正气武馆 · 总教头", kind: "npc", pos: new THREE.Vector3(bx + 1.8, 0, bz + 9.2), radius: 3.2, scenes: ["capital"] });
  }

  /* ---------- 11. 比武擂台 (26, -24) ---------- */
  {
    const rx = 26, rz = -24;
    block(rx, rz, 7, 7);
    box(g, 13.0, 0.7, 13.0, MAT.slabDark(), rx, 0.35, rz);
    box(g, 12.4, 0.24, 12.4, MAT.wood(), rx, 0.82, rz);
    for (let i = -5; i <= 5; i++) box(g, 0.06, 0.02, 12.2, MAT.woodDark(), rx + i * 1.1, 0.95, rz);
    railing(g, rx - 6.0, rz - 6.0, rx + 6.0, rz - 6.0, 0.96, 0.7);
    railing(g, rx - 6.0, rz + 6.0, rx + 6.0, rz + 6.0, 0.96, 0.7);
    railing(g, rx - 6.0, rz - 6.0, rx - 6.0, rz + 6.0, 0.96, 0.7);
    railing(g, rx + 6.0, rz - 6.0, rx + 6.0, rz + 6.0, 0.96, 0.7);
    for (let i = 0; i < 3; i++) box(g, 3.0, 0.26, 0.9, MAT.slabLight(), rx, 0.13 + i * 0.26, rz + 6.6 + (2 - i) * 0.8);
    for (const [ox, oz] of [[-6.2, -6.2], [6.2, -6.2], [-6.2, 6.2], [6.2, 6.2]]) {
      cyl(g, 0.09, 0.1, 5.4, 6, MAT.woodDark(), rx + ox, 3.66, rz + oz);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.9), MAT.flag());
      flag.position.set(rx + ox + 0.55, 5.4, rz + oz);
      g.add(flag);
      cyl(g, 0.1, 0.1, 0.16, 6, MAT.gold(), rx + ox, 6.4, rz + oz);
    }
    interact({ id: "arena", label: "演武场 · 试炼木桩", kind: "notice", pos: new THREE.Vector3(52, 0, -22), radius: 4, scenes: ["capital"] });
  }

  /* ---------- 12. 演武木桩区 (52, -22) ---------- */
  {
    const spots: [number, number][] = [[50, -20], [54, -22], [50, -25]];
    for (const [dx, dz] of spots) {
      box(g, 2.4, 0.14, 2.4, MAT.slabLight(), dx, 0.07, dz);
      for (const [ox, oz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) {
        box(g, 0.1, 0.4, 0.1, MAT.woodDark(), dx + ox, 0.2, dz + oz);
      }
      col.addCircle(dx, dz, 0.5);
    }
    for (let i = -1; i <= 1; i++) {
      cyl(g, 0.08, 0.09, 1.2, 5, MAT.woodDark(), 48.6, 0.6, -22 + i * 2.4);
      cyl(g, 0.08, 0.09, 1.2, 5, MAT.woodDark(), 55.4, 0.6, -22 + i * 2.4);
      box(g, 7.0, 0.1, 0.1, MAT.wood(), 52, 1.1, -22 + i * 2.4);
    }
    for (const sx of [-1.2, 1.2]) cyl(g, 0.07, 0.08, 2.0, 6, MAT.woodDark(), 52 + sx, 1.0, -18.6);
    box(g, 2.7, 0.12, 0.14, MAT.wood(), 52, 1.5, -18.6);
    for (let i = 0; i < 3; i++) {
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.5, 0.03), MAT.iron());
      bl.position.set(52 - 0.8 + i * 0.8, 1.5, -18.54);
      bl.rotation.z = -0.06 + i * 0.05;
      g.add(bl);
    }
  }

  /* ---------- 13. 武林盟牌坊 + 江湖驿站 (0, -58) ---------- */
  {
    const px = 0, pz = -58;
    const post = (x: number, h: number) => {
      pillar(g, px + x, 0.1, pz, h, 0.3, MAT.red());
      col.addCircle(px + x, pz, 0.45);
    };
    post(-6.6, 7.6);
    post(-2.6, 8.4);
    post(2.6, 8.4);
    post(6.6, 7.6);
    box(g, 15.2, 0.7, 1.0, MAT.red(), px, 8.5, pz);
    box(g, 15.2, 0.55, 1.0, MAT.redDark(), px, 7.0, pz);
    box(g, 5.4, 1.5, 0.22, MAT.woodDark(), px, 7.8, pz + 0.55);
    box(g, 4.8, 1.1, 0.06, MAT.gold(), px, 7.8, pz + 0.68);
    for (let i = -7; i <= 7; i += 1.0) box(g, 0.3, 0.26, 0.6, MAT.wood(), px + i, 8.05, pz + 0.4);
    gableRoof(g, px, 8.86, pz, 16.2, 3.0, 1.5, 0x34635e);
    gableRoof(g, px - 8.6, 7.9, pz, 4.0, 2.4, 1.1, 0x34635e);
    gableRoof(g, px + 8.6, 7.9, pz, 4.0, 2.4, 1.1, 0x34635e);

    const sx = 9.4, sz = -55;
    podium(g, sx, sz, 9.5, 7.5, 0.3);
    for (const [ox, oz] of [[-3.8, -2.6], [3.8, -2.6], [-3.8, 2.6], [3.8, 2.6]]) {
      pillar(g, sx + ox, 0.3, sz + oz, 3.0, 0.16, MAT.woodDark());
    }
    gableRoof(g, sx, 3.4, sz, 9.4, 8.4, 1.5);
    for (let i = 0; i < 4; i++) {
      cyl(g, 0.06, 0.07, 1.2, 5, MAT.woodDark(), sx - 4.6 + i * 1.5, 0.9, sz - 4.2);
      box(g, 1.2, 0.08, 0.08, MAT.wood(), sx - 4.6 + i * 1.5 + 0.7, 1.4, sz - 4.2);
    }
    box(g, 2.2, 0.5, 0.8, MAT.woodDark(), sx + 3.2, 0.55, sz - 3.4);
    box(g, 0.9, 0.8, 0.9, MAT.woodLight(), sx - 3.4, 0.7, sz + 3.6);
    col.addBox(sx, sz, 4.6, 3.6);

    const coach = new THREE.Group();
    box(coach, 3.4, 1.7, 2.0, MAT.woodDark(), 0, 1.3, 0);
    box(coach, 3.6, 0.18, 2.2, MAT.red(), 0, 2.28, 0);
    for (const [wx, wz] of [[-1.2, 1.0], [1.2, 1.0], [-1.2, -1.0], [1.2, -1.0]]) {
      const wh = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.09, 5, 12), MAT.woodDark());
      wh.position.set(wx, 0.6, wz);
      wh.rotation.y = Math.PI / 2;
      coach.add(wh);
    }
    box(coach, 1.6, 0.1, 0.1, MAT.wood(), 0, 0.95, 1.5);
    coach.position.set(sx - 4.4, 0.3, sz + 1.6);
    coach.rotation.y = 0.18;
    coach.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
    g.add(coach);
    col.addBox(sx - 4.4, sz + 1.6, 1.9, 1.3);

    const carter = createNpc("carter");
    carter.root.position.set(sx - 0.6, 0.3, sz + 4.0);
    carter.root.rotation.y = Math.atan2(-(sx - 0.6), -(sz + 4.0));
    g.add(carter.root);
    out.npcs.push(carter.rig);
    col.addCircle(sx - 0.6, sz + 4.0, 0.44);
    interact({ id: "carter", label: "驿站车夫 · 江湖舆图", kind: "portal", pos: new THREE.Vector3(sx - 0.6, 0, sz + 4.0), radius: 3.2, scenes: ["capital"] });

    // 门派接引人（牌坊西侧，面对朱雀大街）
    const recruiter = createNpc("recruiter");
    recruiter.root.position.set(-4.8, 0, -52.2);
    recruiter.root.rotation.y = Math.atan2(4.8, 52.2);
    g.add(recruiter.root);
    out.npcs.push(recruiter.rig);
    col.addCircle(-4.8, -52.2, 0.42);
    interact({ id: "recruiterCapital", label: "门派接引人 · 拜师 / 判师", kind: "npc", pos: new THREE.Vector3(-4.8, 0, -52.2), radius: 3.0, scenes: ["capital"] });
  }

  /* ---------- 14. 街景小品 ---------- */
  for (let z = -50; z <= 70; z += 15) {
    for (const sx of [-7.6, 7.6]) {
      stoneLantern(g, sx, z);
      col.addCircle(sx, z, 0.38);
    }
  }
  for (let x = -70; x <= 70; x += 18) {
    if (Math.abs(x) < 16) continue;
    for (const sz of [-8.0, 8.0]) {
      stoneLantern(g, x, sz);
      col.addCircle(x, sz, 0.34);
    }
  }
  const tree = (x: number, z: number, s = 1) => {
    cyl(g, 0.22 * s, 0.34 * s, 2.6 * s, 6, MAT.woodDark(), x, 1.3 * s, z);
    cyl(g, 0.14 * s, 0.2 * s, 1.4 * s, 5, MAT.woodDark(), x + 0.2 * s, 2.6 * s, z, 0.2);
    const c1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5 * s, 0), MAT.leaf());
    c1.position.set(x, 3.5 * s, z);
    c1.scale.set(1.1, 0.85, 1.1);
    const c2 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05 * s, 0), MAT.leaf2());
    c2.position.set(x + 0.4 * s, 4.5 * s, z - 0.3 * s);
    const c3 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8 * s, 0), MAT.leaf());
    c3.position.set(x - 0.7 * s, 4.1 * s, z + 0.5 * s);
    [c1, c2, c3].forEach((c) => { c.castShadow = true; g.add(c); });
    col.addCircle(x, z, 0.42 * s);
    block(x, z, 1.6 * s, 1.6 * s);
  };
  const treeSpots: [number, number, number][] = [
    [-14.2, 18, 1.0], [-14.2, 30, 1.15], [-14.2, 42, 0.95],
    [14.2, 20, 1.1], [14.2, 34, 1.0], [14.2, 46, 1.2],
    [-14.2, -20, 1.05], [-14.2, -36, 0.95], [-14.2, -52, 1.15],
    [16.0, -34, 1.0], [16.0, -52, 1.1],
    [-40, 12.5, 0.9], [40, 12.5, 1.0], [-40, -12.5, 0.95], [40, -12.5, 1.05],
    [22, 60, 1.0], [-22, 60, 1.1],
  ];
  treeSpots.forEach(([x, z, s]) => tree(x, z, s));

  // 灌木
  {
    const geo = new THREE.IcosahedronGeometry(0.62, 0);
    const mats: THREE.Matrix4[] = [];
    const d = new THREE.Object3D();
    let tries = 0;
    while (mats.length < 64 && tries < 700) {
      tries++;
      const x = rand(-72, 72), z = rand(-72, 72);
      if (Math.hypot(x, z) < 24) continue;
      if (Math.abs(x) < 9 || Math.abs(z) < 9) continue;
      if (blocked(x, z, 0.8)) continue;
      d.position.set(x, 0.32, z);
      const s = rand(0.6, 1.25);
      d.scale.set(s * rand(1.0, 1.4), s * rand(0.7, 1.0), s * rand(1.0, 1.4));
      d.rotation.y = rand(0, TAU);
      d.updateMatrix();
      mats.push(d.matrix.clone());
      col.addCircle(x, z, 0.4);
    }
    const mesh = new THREE.InstancedMesh(geo, MAT.leaf2(), mats.length);
    mesh.frustumCulled = false;
    mats.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    g.add(mesh);
  }
  // 货箱 / 木桶 / 水缸
  {
    const specs: { geo: THREE.BufferGeometry; mat: THREE.Material; n: number; r: number; y: number }[] = [
      { geo: new THREE.BoxGeometry(0.9, 0.8, 0.9), mat: MAT.woodLight(), n: 12, r: 0.42, y: 0.4 },
      { geo: new THREE.CylinderGeometry(0.36, 0.4, 0.62, 8), mat: MAT.wood(), n: 12, r: 0.36, y: 0.31 },
      { geo: new THREE.CylinderGeometry(0.34, 0.26, 0.56, 10), mat: LP(0x4a5a60, { roughness: 0.6 }), n: 10, r: 0.34, y: 0.28 },
    ];
    for (const sp of specs) {
      const mats: THREE.Matrix4[] = [];
      const d = new THREE.Object3D();
      let tries = 0;
      while (mats.length < sp.n && tries < 500) {
        tries++;
        const zone = Math.floor(rand(0, 4));
        const cx = zone === 0 || zone === 2 ? -42 : 42;
        const cz = zone < 2 ? 38 : -38;
        const x = cx + rand(-18, 18), z = cz + rand(-16, 16);
        if (Math.abs(x) < 14 && Math.abs(z) < 14) continue;
        if (blocked(x, z, 0.6)) continue;
        d.position.set(x, sp.y, z);
        d.rotation.set(0, rand(0, TAU), 0);
        d.scale.setScalar(rand(0.85, 1.15));
        d.updateMatrix();
        mats.push(d.matrix.clone());
        col.addCircle(x, z, sp.r);
      }
      const mesh = new THREE.InstancedMesh(sp.geo, sp.mat, mats.length);
      mesh.frustumCulled = false;
      mats.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    }
  }
  // 酒旗
  for (const [sx, sz] of [[26, 18], [-26, 24], [26, -14], [-26, -14], [18, 40], [-18, -30]]) {
    cyl(g, 0.08, 0.09, 5.2, 6, MAT.woodDark(), sx, 2.6, sz);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 2.1), MAT.cloth());
    flag.position.set(sx + 0.5, 3.9, sz);
    g.add(flag);
    box(g, 0.8, 0.36, 0.02, MAT.redDark(), sx + 0.5, 4.4, sz + 0.02);
    col.addCircle(sx, sz, 0.3);
    block(sx, sz, 0.8, 0.8);
  }
  // 广场四周灯柱
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    const x = Math.cos(a) * 17.5, z = Math.sin(a) * 17.5;
    cyl(g, 0.16, 0.2, 3.2, 8, MAT.slabDark(), x, 1.6, z);
    box(g, 0.44, 0.54, 0.44, MAT.lamp(), x, 3.4, z);
    box(g, 0.6, 0.12, 0.6, MAT.tileBlue(), x, 3.72, z);
    col.addCircle(x, z, 0.34);
  }
  // 石凳
  for (const [x, z, ry] of [[-17.6, 8.6, 0], [17.6, -8.6, 0], [-8.6, -17.6, 1], [8.6, 17.6, 1]]) {
    box(g, 1.8, 0.16, 0.6, MAT.slabLight(), x, 0.5, z, ry);
    box(g, 0.4, 0.5, 0.5, MAT.slabDark(), x - 0.7, 0.25, z, ry);
    box(g, 0.4, 0.5, 0.5, MAT.slabDark(), x + 0.7, 0.25, z, ry);
    col.addBox(x, z, 0.9, 0.4, ry);
  }

  /* ---------- 15. 动画 ---------- */
  let t0 = 0;
  out.update = (dt: number) => {
    t0 += dt;
    for (let i = 0; i < smoke.length; i++) {
      const s = smoke[i];
      const k = (t0 * 0.2 + i * 0.25) % 1;
      s.position.y = 3.1 + k * 6.0;
      s.position.x = Math.sin(t0 * 0.55 + i) * 0.55;
      s.position.z = Math.cos(t0 * 0.48 + i) * 0.55;
      s.rotation.y = t0 * 0.3 + i;
      (s.material as THREE.MeshBasicMaterial).opacity = (0.16 - i * 0.028) * (1 - k);
      s.scale.setScalar(0.75 + k * 1.0);
    }
    if (forgeRefs.wheel) forgeRefs.wheel.rotation.z += dt * 0.55;
  };

  return out;
}

/** 可登高台基（地面高度采样用） */
export const CAPITAL_PLATFORMS: { x: number; z: number; hw: number; hd: number; h: number }[] = [
  { x: -34, z: 34, hw: 9.5, hd: 7.0, h: 0.62 },
  { x: -18, z: 20, hw: 2.8, hd: 1.7, h: 0.22 },
  { x: 32, z: 28, hw: 8.5, hd: 7.0, h: 0.5 },
  { x: 46, z: 46, hw: 12.5, hd: 10.5, h: 0.12 },
  { x: -34, z: -34, hw: 8.5, hd: 8.5, h: 0.7 },
  { x: -20, z: -48, hw: 7.5, hd: 6.5, h: 0.44 },
  { x: 42, z: -42, hw: 9.5, hd: 8.0, h: 0.72 },
  { x: 26, z: -24, hw: 6.5, hd: 6.5, h: 0.95 },
  { x: 9.4, z: -55, hw: 4.75, hd: 3.75, h: 0.3 },
  { x: 50, z: -20, hw: 1.2, hd: 1.2, h: 0.14 },
  { x: 54, z: -22, hw: 1.2, hd: 1.2, h: 0.14 },
  { x: 50, z: -25, hw: 1.2, hd: 1.2, h: 0.14 },
];

/** 主城三具试炼木桩 */
export const CAPITAL_DUMMY_POINTS: { x: number; z: number; kind: "normal" | "armor" | "light" }[] = [
  { x: 50, z: -20, kind: "normal" },
  { x: 54, z: -22, kind: "armor" },
  { x: 50, z: -25, kind: "light" },
];

/** 试炼木桩外观 */
export function makeCapitalDummyVisual(kind: "normal" | "armor" | "light"): THREE.Group {
  const g = new THREE.Group();
  if (kind === "armor") {
    cyl(g, 0.34, 0.42, 2.1, 8, LP(0x46464a, { roughness: 0.9 }), 0, 1.05, 0);
    for (const y of [0.5, 1.05, 1.6, 1.95]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 4, 12), MAT.iron());
      band.rotation.x = Math.PI / 2;
      band.position.y = y;
      g.add(band);
    }
    box(g, 2.0, 0.2, 0.22, MAT.iron(), 0, 1.5, 0);
    cyl(g, 0.52, 0.58, 0.18, 8, MAT.slabDark(), 0, 0.09, 0);
  } else if (kind === "light") {
    cyl(g, 0.1, 0.13, 1.7, 6, LP(0x9a8a6a, { roughness: 0.9 }), 0, 0.85, 0);
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), LP(0xd8c8a0, { roughness: 0.9 }));
    orb.position.y = 2.05;
    g.add(orb);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 4, 16), MAT.gold());
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 2.05;
    g.add(ring);
    cyl(g, 0.42, 0.48, 0.16, 8, MAT.slabDark(), 0, 0.08, 0);
  } else {
    cyl(g, 0.15, 0.19, 1.5, 6, MAT.wood(), 0, 0.83, 0);
    cyl(g, 0.3, 0.23, 0.72, 7, LP(0xc9a86a, { roughness: 0.95 }), 0, 1.02, 0);
    box(g, 1.6, 0.15, 0.15, MAT.wood(), 0, 1.2, 0);
    for (const y of [0.8, 1.22]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.028, 4, 10), LP(0xd8c08a));
      band.rotation.x = Math.PI / 2;
      band.position.y = y;
      g.add(band);
    }
    cyl(g, 0.44, 0.52, 0.16, 7, LP(0x6d5a42), 0, 0.08, 0);
  }
  g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}
