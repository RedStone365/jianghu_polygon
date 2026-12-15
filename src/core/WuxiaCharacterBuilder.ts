import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* =====================================================================
 *  配色方案
 * ===================================================================== */
export type PaletteKey = "wanderer" | "brocade" | "night" | "hermit";

export interface Palette {
  name: string;
  outer: number;   // 外衫
  inner: number;   // 内衬 / 交领
  trim: number;    // 滚边
  sash: number;    // 腰封
  pants: number;   // 裤 / 靴
  hat: number;     // 斗笠竹色
  skin: number;
  hair: number;
  metal: number;   // 护腕 / 剑饰
  jade: number;    // 玉佩
  leather: number; // 皮甲 / 围裙
}

export const PALETTES: Record<PaletteKey, Palette> = {
  wanderer: {
    name: "浪客青", outer: 0x245575, inner: 0xfff4db, trim: 0xeac282,
    sash: 0xc43739, pants: 0x233449, hat: 0xe3b674, skin: 0xd9b28f,
    hair: 0x1d1a18, metal: 0xd8b375, jade: 0x5de6d6, leather: 0x6b4a32,
  },
  brocade: {
    name: "锦衣红", outer: 0x8f2f37, inner: 0xf7ecd8, trim: 0xd8a657,
    sash: 0xd8a657, pants: 0x3a2a2e, hat: 0xc9a05e, skin: 0xdcb894,
    hair: 0x1b1512, metal: 0xd8a657, jade: 0x9fd0b6, leather: 0x7a5238,
  },
  night: {
    name: "夜行黑", outer: 0x2b2b2b, inner: 0x4b4b4b, trim: 0x6f6f78,
    sash: 0x8f2f37, pants: 0x1e1e21, hat: 0x3b352d, skin: 0xc9a184,
    hair: 0x121110, metal: 0x7f868d, jade: 0x6f9f7f, leather: 0x4a3a2c,
  },
  hermit: {
    name: "隐士白", outer: 0xe8e2d2, inner: 0xc9d3d8, trim: 0x789262,
    sash: 0x789262, pants: 0xb9b3a4, hat: 0xd8c79e, skin: 0xe0c0a0,
    hair: 0x2a2620, metal: 0xb9c0c8, jade: 0x8fbf9f, leather: 0x8a7350,
  },
};

/* =====================================================================
 *  骨骼结构
 * ===================================================================== */
export interface HeroRig {
  root: THREE.Group;
  body: THREE.Group;          // 髋（呼吸 / 身体倾斜）
  torso: THREE.Group;
  head: THREE.Group;
  armR: THREE.Group;
  armL: THREE.Group;
  forearmR: THREE.Group;
  forearmL: THREE.Group;
  handR: THREE.Group;
  handL: THREE.Group;
  thighL: THREE.Group;
  thighR: THREE.Group;
  shinL: THREE.Group;
  shinR: THREE.Group;
  footL: THREE.Group;
  footR: THREE.Group;
  sockets: {
    handR: THREE.Object3D;
    handL: THREE.Object3D;
    back: THREE.Object3D;
    waistL: THREE.Object3D;
  };
  aura: THREE.Mesh;
  materials: Record<string, THREE.MeshStandardMaterial>;
  outlines: THREE.Mesh[];
  triangles: number;
  setPalette(key: PaletteKey): void;
  setOutline(on: boolean): void;
  flashHit(): void;
  updateSecondary(dt: number, velocity: THREE.Vector3, moving: boolean, facing: number, turn?: number): void;
}

/* =====================================================================
 *  几何累加器：按材质合并同骨骼的零件，颜色走顶点色（AO / 过渡）
 * ===================================================================== */
type V3 = [number, number, number];
type ColorFn = (x: number, y: number, z: number) => [number, number, number];

const ROLE = ["outer", "inner", "trim", "sash", "hat", "skin", "hair", "metal", "jade", "pants", "leather"] as const;
type Role = (typeof ROLE)[number];

class Acc {
  private parts: THREE.BufferGeometry[] = [];
  constructor(private material: THREE.Material) {}

  add(
    geo: THREE.BufferGeometry,
    color: number | ColorFn = 0xffffff,
    pos: V3 = [0, 0, 0],
    rot: V3 = [0, 0, 0],
    scale: V3 | number = 1
  ) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    const s = typeof scale === "number" ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), q, s));

    const p = g.attributes.position;
    const n = p.count;
    const arr = new Float32Array(n * 3);
    if (typeof color === "number") {
      const c = new THREE.Color(color);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
      }
    } else {
      for (let i = 0; i < n; i++) {
        const c = color(p.getX(i), p.getY(i), p.getZ(i));
        arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2];
      }
    }
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    this.parts.push(g);
    return this;
  }

  /** 自上而下的墨色 AO 渐变（y0 亮 → y1 暗） */
  addAO(
    geo: THREE.BufferGeometry, top: number, bottom: number, y0: number, y1: number,
    pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scale: V3 | number = 1
  ) {
    const cTop = new THREE.Color(top);
    const cBot = new THREE.Color(bottom);
    const fn: ColorFn = (_x, y) => {
      const t = THREE.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1);
      const c = cTop.clone().lerp(cBot, t);
      return [c.r, c.g, c.b];
    };
    return this.add(geo, fn, pos, rot, scale);
  }

  build(): THREE.Mesh | null {
    if (!this.parts.length) return null;
    const merged = mergeGeometries(this.parts, false) as THREE.BufferGeometry;
    this.parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    const mesh = new THREE.Mesh(merged, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    return mesh;
  }
}

/* ---------- 通用几何工具 ---------- */
function trapezoid(topW: number, botW: number, h: number, depth: number, bevel = 0) {
  const s = new THREE.Shape();
  s.moveTo(-topW / 2, 0);
  s.lineTo(topW / 2, 0);
  s.lineTo(botW / 2, -h);
  s.lineTo(-botW / 2, -h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth, steps: 1, curveSegments: 1,
    bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** 反向外壳描边用的平滑法线（按位置焊接） */
function smoothNormals(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const map = new Map<string, THREE.Vector3>();
  const key = (i: number) =>
    `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  for (let i = 0; i < p.count; i++) {
    const k = key(i);
    let v = map.get(k);
    if (!v) { v = new THREE.Vector3(); map.set(k, v); }
    v.x += n.getX(i); v.y += n.getY(i); v.z += n.getZ(i);
  }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = map.get(key(i))!;
    const len = v.length() || 1;
    out[i * 3] = v.x / len;
    out[i * 3 + 1] = v.y / len;
    out[i * 3 + 2] = v.z / len;
  }
  return new THREE.BufferAttribute(out, 3);
}

/* =====================================================================
 *  构建器
 * ===================================================================== */
export interface CharacterOptions {
  npc?: boolean;
  /** 头饰：斗笠 / 儒巾 / 仅发髻 */
  hat?: "douli" | "guan" | "none";
  /** 长须 */
  beard?: boolean;
  /** 铁匠皮围裙 */
  apron?: boolean;
  /** 马尾（NPC 可只留发髻） */
  tail?: boolean;
}

const DEFAULT_OPTS: Required<CharacterOptions> = {
  npc: false, hat: "douli", beard: false, apron: false, tail: true,
};
export class WuxiaCharacterBuilder {
  private opts: Required<CharacterOptions>;
  private pal: Palette;
  private mats: Record<string, THREE.MeshStandardMaterial> = {};
  private outlines: THREE.Mesh[] = [];
  triangleCount = 0;

  constructor(palette: PaletteKey | Palette = "wanderer", opts: CharacterOptions = {}) {
    this.opts = { ...DEFAULT_OPTS, ...opts };
    this.pal = typeof palette === "string" ? PALETTES[palette] : palette;
    const p = this.pal;
    const mk = (key: Role, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
      new THREE.MeshStandardMaterial({
        color: p[key],
        flatShading: true,
        roughness: 0.75,
        metalness: 0.1,
        vertexColors: true,
        ...extra,
      });
    ROLE.forEach((r) => (this.mats[r] = mk(r)));
    this.mats.metal = mk("metal", { roughness: 0.42, metalness: 0.5 });
    this.mats.jade = mk("jade", { roughness: 0.5, metalness: 0.2 });
    this.mats.sleeve = mk("outer");
    this.applyColors();
  }

  /** 给一个骨骼装配网格（自动附带描边外壳） */
  private mount(parent: THREE.Object3D, mesh: THREE.Mesh | null, outline = true) {
    if (!mesh) return;
    parent.add(mesh);
    if (outline && !this.opts.npc) this.addOutline(mesh);
  }

  private addOutline(mesh: THREE.Mesh) {
    const geo = mesh.geometry as THREE.BufferGeometry;
    if (!geo.getAttribute("aSmoothNormal")) {
      geo.setAttribute("aSmoothNormal", smoothNormals(geo));
    }
    const mat = new THREE.MeshBasicMaterial({
      color: 0x14100e, side: THREE.BackSide, transparent: true, opacity: 0.9,
    });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec3 aSmoothNormal;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += aSmoothNormal * 0.016;");
    };
    const outline = new THREE.Mesh(geo, mat);
    outline.castShadow = false;
    outline.receiveShadow = false;
    outline.renderOrder = -1;
    this.outlines.push(outline);
    mesh.parent?.add(outline);
  }

  private acc(role: Role | "sleeve") {
    return new Acc(this.mats[role]);
  }

  build(): HeroRig {
    const root = new THREE.Group();
    root.name = "WuxiaHero";

    /* ---------- 髋 / 躯干 ---------- */
    const body = new THREE.Group();      // 髋
    body.position.y = 0.88;
    root.add(body);

    const torso = new THREE.Group();
    torso.position.y = 0.16;
    body.add(torso);

    // 胸：带交领缺口的梯形挤出体
    const chestAcc = this.acc("outer");
    chestAcc.add(trapezoid(0.58, 0.46, 0.56, 0.24, 0.015), 0xffffff, [0, 0.56, 0]);
    chestAcc.addAO(new THREE.CylinderGeometry(0.248, 0.26, 0.19, 8), 0xffffff, 0x939393, 0.18, -0.02, [0, 0.055, 0], [0, 0, 0], [1, 1, 0.73]);
    this.mount(torso, chestAcc.build());

    // 内衬（交领 V 与袖口对比色）
    const innerAcc = this.acc("inner");
    innerAcc.add(trapezoid(0.32, 0.06, 0.29, 0.02), 0xffffff, [0, 0.56, 0.134]);
    for (const s of [-1, 1]) {
      innerAcc.add(new THREE.BoxGeometry(0.095, 0.44, 0.035), 0xf6f6f6, [s * 0.092, 0.35, 0.146 + s * 0.003], [0, 0, s * -0.42]);
    }
    this.mount(torso, innerAcc.build(), false);

    // 交领包边（细金 / 素色滚边）
    const trimAcc = this.acc("trim");
    for (const s of [-1, 1]) {
      trimAcc.add(new THREE.BoxGeometry(0.033, 0.48, 0.04), 0xffffff, [s * 0.143, 0.34, 0.151], [0, 0, s * -0.42]);
    }
    trimAcc.add(new THREE.CylinderGeometry(0.085, 0.095, 0.06, 6), 0xffffff, [0, 0.56, 0]);
    this.mount(torso, trimAcc.build(), false);

    // 颈
    const skinAcc = this.acc("skin");
    skinAcc.add(new THREE.CylinderGeometry(0.072, 0.082, 0.12, 6), 0xffffff, [0, -0.06, -0.015]);

    /* ---------- 头 ---------- */
    const head = new THREE.Group();
    head.position.set(0, 0.66, 0.015);
    torso.add(head);

    skinAcc.add(new THREE.IcosahedronGeometry(0.172, 0), 0xffffff, [0, 0.06, 0], [0, 0, 0], [1, 1.04, 0.95]);
    skinAcc.add(new THREE.CylinderGeometry(0.128, 0.078, 0.14, 6), 0xf0e6d8, [0, -0.07, 0.01]);
    this.mount(head, skinAcc.build(), false);

    const hairAcc = this.acc("hair");
    hairAcc.add(new THREE.IcosahedronGeometry(0.178, 0), 0xffffff, [0, 0.075, -0.052], [0, 0, 0], [1.03, 0.92, 0.92]);
    hairAcc.add(new THREE.CylinderGeometry(0.062, 0.05, 0.1, 6), 0xf0f0f0, [0, 0.2, -0.01]);
    for (const side of [-1, 1]) {
      hairAcc.add(new THREE.BoxGeometry(0.071, 0.016, 0.018), 0xffffff, [side * 0.059, 0.057, 0.139], [0, side * 0.25, side * 0.16]);
      hairAcc.add(new THREE.ConeGeometry(0.04, 0.28, 4), 0xffffff, [side * 0.133, 0.025, 0.072], [Math.PI, 0, -side * 0.18]);
    }
    this.mount(head, hairAcc.build(), false);

    // 发髻 + 马尾（三段弹簧链）
    const bun = new THREE.Group();
    bun.position.set(0, 0.01, -0.155);
    head.add(bun);
    const bunAcc = this.acc("hair");
    bunAcc.add(new THREE.ConeGeometry(0.075, 0.14, 6), 0xffffff, [0, 0.03, 0]);
    bunAcc.add(new THREE.OctahedronGeometry(0.045, 0), 0xdddddd, [0, 0.12, 0]);
    this.mount(bun, bunAcc.build(), false);

    const tail1 = new THREE.Group();
    tail1.position.set(0, 0.06, -0.02);
    tail1.visible = this.opts.tail;
    bun.add(tail1);
    const tail2 = new THREE.Group();
    tail2.position.set(0, -0.13, 0);
    tail1.add(tail2);
    const tail3 = new THREE.Group();
    tail3.position.set(0, -0.12, 0);
    tail2.add(tail3);
    const mkTail = (w: number, h: number, c: number) => {
      const a = this.acc("hair");
      a.add(new THREE.ConeGeometry(w, h, 5), c, [0, -h / 2, 0]);
      return a.build();
    };
    this.mount(tail1, mkTail(0.062, 0.17, 0xffffff), false);
    this.mount(tail2, mkTail(0.048, 0.15, 0xe8e8e8), false);
    this.mount(tail3, mkTail(0.03, 0.14, 0xd0d0d0), false);

    /* ---------- 头饰：斗笠 / 儒巾 / 无 ---------- */
    const douli = new THREE.Group();
    douli.position.y = 0.225;
    douli.rotation.x = 0.11;
    head.add(douli);

    if (this.opts.hat === "douli") {
      const hatAcc = this.acc("hat");
      // 车削：帽顶 → 下压帽檐（点序必须自下而上，否则法线内翻）
      const profile = [
        new THREE.Vector2(0.5, -0.042),
        new THREE.Vector2(0.485, -0.005),
        new THREE.Vector2(0.39, 0.075),
        new THREE.Vector2(0.27, 0.16),
        new THREE.Vector2(0.15, 0.235),
        new THREE.Vector2(0.02, 0.28),
      ];
      hatAcc.addAO(new THREE.LatheGeometry(profile, 12), 0xffffff, 0x8a7350, 0.3, -0.06);
      // 帽檐包漆，竹骨沿十二个折面从冠顶放射。
      hatAcc.add(new THREE.CylinderGeometry(0.5, 0.51, 0.034, 12), 0x352d32, [0, -0.043, 0]);
      hatAcc.add(new THREE.CylinderGeometry(0.49, 0.502, 0.014, 12, 1, true), 0xffe4a4, [0, -0.018, 0]);
      hatAcc.add(new THREE.CylinderGeometry(0.093, 0.155, 0.052, 12), 0x423339, [0, 0.263, 0]);
      hatAcc.add(new THREE.OctahedronGeometry(0.071), 0xffebae, [0, 0.302, 0]);
      const ribs = profile.slice(1, 5).map(p => new THREE.Vector2(p.x, p.y + 0.006));
      for (let i = 0; i < 12; i++) {
        hatAcc.add(new THREE.LatheGeometry(ribs, 2, i * Math.PI / 6 - 0.02, 0.04), 0x956e49);
      }
      this.mount(douli, hatAcc.build());
      const hatBand = this.acc("sash");
      hatBand.add(new THREE.CylinderGeometry(0.158, 0.228, 0.044, 12, 1, true), 0xffffff, [0, 0.211, 0]);
      this.mount(douli, hatBand.build(), false);
    } else if (this.opts.hat === "guan") {
      // 儒巾：软顶方巾 + 后垂巾脚
      const capAcc = this.acc("pants");
      capAcc.add(new THREE.CylinderGeometry(0.172, 0.192, 0.15, 8, 1), 0xffffff, [0, 0.19, 0]);
      capAcc.add(new THREE.BoxGeometry(0.3, 0.05, 0.27), 0xf2f2f2, [0, 0.27, 0]);
      capAcc.add(new THREE.BoxGeometry(0.11, 0.2, 0.03), 0xe0e0e0, [0, 0.1, -0.185], [0.16, 0, 0]);
      this.mount(head, capAcc.build(), false);
      const bandAcc = this.acc("trim");
      bandAcc.add(new THREE.CylinderGeometry(0.198, 0.2, 0.036, 8, 1, true), 0xffffff, [0, 0.128, 0]);
      this.mount(head, bandAcc.build(), false);
    }

    // 长须（村长）
    if (this.opts.beard) {
      // 银白长须：单独一层材质，避免与素色道袍糊在一起
      const bAcc = new Acc(new THREE.MeshStandardMaterial({
        color: 0xb9bbb6, flatShading: true, roughness: 0.95, vertexColors: true,
      }));
      bAcc.add(new THREE.ConeGeometry(0.095, 0.44, 6), 0xf6f4ee, [0, -0.32, 0.152], [Math.PI, 0, 0], [1, 1, 0.55]);
      bAcc.add(new THREE.ConeGeometry(0.052, 0.19, 5), 0xeae4d6, [-0.065, -0.18, 0.155], [Math.PI, 0, 0.1], [1, 1, 0.6]);
      bAcc.add(new THREE.ConeGeometry(0.052, 0.19, 5), 0xeae4d6, [0.065, -0.18, 0.155], [Math.PI, 0, -0.1], [1, 1, 0.6]);
      bAcc.add(new THREE.BoxGeometry(0.13, 0.026, 0.03), 0xf6f2e6, [0, -0.062, 0.145]);
      this.mount(head, bAcc.build(), false);
    }

    // 系带（两条，挂点可摆动）
    const strapL = new THREE.Group();
    strapL.position.set(-0.3, -0.042, 0.15);
    const strapR = new THREE.Group();
    strapR.position.set(0.3, -0.042, 0.15);
    douli.add(strapL, strapR);
    const strapAcc = this.acc("sash");
    strapAcc.add(new THREE.BoxGeometry(0.022, 0.34, 0.012), 0xffffff, [0, -0.17, 0]);
    const strapMesh = strapAcc.build();
    this.mount(strapL, strapMesh, false);
    if (strapMesh) {
      const m2 = new THREE.Mesh(strapMesh.geometry, strapMesh.material);
      m2.position.copy(strapMesh.position);
      m2.castShadow = true;
      strapR.add(m2);
      if (this.opts.hat !== "douli") {
        strapMesh.visible = false;
        m2.visible = false;
      }
    }

    // 披领和长短两条风巾，共用腰封配色。
    const scarf = new THREE.Group();
    if (!this.opts.npc) {
      const collar = this.acc("sash");
      collar.add(new THREE.CylinderGeometry(0.165, 0.255, 0.15, 8), 0xffffff, [0, 0.578, 0], [0, 0, 0.12], [1, 1, 0.85]);
      collar.add(new THREE.CylinderGeometry(0.19, 0.22, 0.06, 8), 0xe1cdcf, [0, 0.59, 0.01], [0, 0, -0.13]);
      this.mount(torso, collar.build(), false);
      scarf.position.set(-0.08, 0.56, -0.16);
      torso.add(scarf);
      const cloth = this.acc("sash");
      for (const side of [-1, 1]) {
        const strip = new THREE.PlaneGeometry(1, 1, 2, 9);
        const v = strip.attributes.position;
        for (let i = 0; i < v.count; i++) {
          const t = 0.5 - v.getY(i), x = v.getX(i);
          const width = (side < 0 ? 0.19 : 0.12) * (1.1 - t * t);
          v.setXYZ(i, x * width + side * t * 0.23 + Math.sin(t * 6) * 0.08,
            0.08 * Math.sin(t * 7 + side) - 0.15 * t + x * width * 0.68,
            -t * (side < 0 ? 1.48 : 1.03) - Math.abs(x) * 0.04);
        }
        cloth.add(strip, side < 0 ? 0xffffff : 0xe5cbcb);
      }
      this.mats.sash.side = THREE.DoubleSide;
      this.mount(scarf, cloth.build(), false);
    }

    /* ---------- 手臂 ---------- */
    const mkArm = (side: 1 | -1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.33, 0.45, 0);
      torso.add(shoulder);

      const upper = this.acc("sleeve");
      upper.add(new THREE.CylinderGeometry(0.09, 0.116, 0.34, 6, 1), 0xffffff, [0, -0.18, 0]);
      upper.add(new THREE.CylinderGeometry(0.113, 0.11, 0.05, 6, 1, true), 0xe8e8e8, [0, -0.355, 0]);
      this.mount(shoulder, upper.build());

      // 肩甲
      const pad = this.acc("metal");
      pad.add(new THREE.CylinderGeometry(0.095, 0.157, 0.112, 6), 0x56606f, [side * 0.02, 0.03, 0], [0, 0, -side * 0.22]);
      pad.add(new THREE.CylinderGeometry(0.156, 0.16, 0.025, 6), 0xffffff, [side * 0.006, -0.029, 0], [0, 0, -side * 0.22]);
      pad.add(new THREE.OctahedronGeometry(0.058), 0xffefc8, [side * 0.132, 0.036, 0]);
      this.mount(shoulder, pad.build(), false);

      const elbow = new THREE.Group();
      elbow.position.y = -0.35;
      shoulder.add(elbow);

      const fore = this.acc("sleeve");
      fore.add(new THREE.CylinderGeometry(0.062, 0.076, 0.24, 6, 1), 0xffffff, [0, -0.12, 0]);
      this.mount(elbow, fore.build(), false);

      const brace = this.acc("metal");
      brace.add(new THREE.CylinderGeometry(0.078, 0.084, 0.12, 6, 1, true), 0xffffff, [0, -0.2, 0]);
      brace.add(new THREE.OctahedronGeometry(0.055, 0), 0xdddddd, [0, -0.03, 0]);
      this.mount(elbow, brace.build(), false);

      const hand = new THREE.Group();
      hand.position.y = -0.26;
      elbow.add(hand);
      const handAcc = this.acc("skin");
      handAcc.add(new THREE.BoxGeometry(0.085, 0.1, 0.095), 0xffffff, [0, -0.03, 0]);
      this.mount(hand, handAcc.build(), false);

      return { shoulder, elbow, hand };
    };
    const R = mkArm(1);
    const L = mkArm(-1);

    /* ---------- 腿 ---------- */
    const legRoot = new THREE.Group();
    root.add(legRoot);
    const mkLeg = (side: 1 | -1) => {
      const thigh = new THREE.Group();
      thigh.position.set(side * 0.12, 0.86, 0);
      legRoot.add(thigh);
      const ta = this.acc("pants");
      ta.add(new THREE.CylinderGeometry(0.095, 0.076, 0.42, 6, 1), 0xffffff, [0, -0.2, 0]);
      this.mount(thigh, ta.build(), false);

      const knee = new THREE.Group();
      knee.position.y = -0.42;
      thigh.add(knee);
      const kp = this.acc("metal");
      kp.add(new THREE.CylinderGeometry(0.085, 0.085, 0.026, 6), 0xffffff, [0, -0.132, 0]);
      kp.add(new THREE.OctahedronGeometry(0.047), 0xffffff, [0, -0.14, 0.073], [0, 0, 0], [0.85, 1.4, 0.5]);
      this.mount(knee, kp.build(), false);

      const shin = this.acc("pants");
      shin.add(new THREE.CylinderGeometry(0.09, 0.066, 0.4, 6), 0xffffff, [0, -0.2, 0]);
      this.mount(knee, shin.build(), false);

      const foot = new THREE.Group();
      foot.position.y = -0.4;
      knee.add(foot);
      const fa = this.acc("pants");
      fa.add(new THREE.BoxGeometry(0.14, 0.115, 0.205), 0xb5b5b5, [0, 0.018, 0.03]);
      fa.add(new THREE.BoxGeometry(0.127, 0.077, 0.1), 0xdedede, [0, 0.006, 0.133], [-0.12, 0, 0]);
      this.mount(foot, fa.build(), false);

      return { thigh, knee, foot };
    };
    const legL = mkLeg(-1);
    const legR = mkLeg(1);

    /* ---------- 皮围裙（铁匠） ---------- */
    if (this.opts.apron) {
      const bib = this.acc("leather");
      bib.add(trapezoid(0.33, 0.42, 0.5, 0.028, 0.006), 0xffffff, [0, 0.46, 0.152]);
      bib.add(new THREE.BoxGeometry(0.05, 0.36, 0.026), 0xe0e0e0, [-0.13, 0.66, 0.135], [0, 0, 0.2]);
      bib.add(new THREE.BoxGeometry(0.05, 0.36, 0.026), 0xe0e0e0, [0.13, 0.66, 0.135], [0, 0, -0.2]);
      this.mount(torso, bib.build(), false);

      const skirt = this.acc("leather");
      skirt.addAO(trapezoid(0.44, 0.56, 0.56, 0.026, 0.006), 0xffffff, 0x8a6a4a, -0.02, -0.56, [0, -0.02, 0.168]);
      this.mount(body, skirt.build(), false);
    }

    /* ---------- 腰封 / 玉佩 / 飘带 ---------- */
    const sashAcc = this.acc("sash");
    sashAcc.add(new THREE.CylinderGeometry(0.268, 0.29, 0.15, 8), 0xffffff, [0, 0.052, 0], [0, 0, 0], [1, 1, 0.82]);
    sashAcc.add(new THREE.BoxGeometry(0.12, 0.13, 0.09), 0xf0f0f0, [0.02, -0.01, 0.25], [0, 0, 0.1]);
    this.mount(body, sashAcc.build(), false);
    const clasp = this.acc("metal");
    clasp.add(new THREE.BoxGeometry(0.102, 0.102, 0.04), 0xffebbd, [0.02, 0.024, 0.3], [0, 0, Math.PI / 4]);
    for (const y of [-0.013, 0.12]) {
      const r = y < 0 ? 0.294 : 0.272;
      clasp.add(new THREE.CylinderGeometry(r, r, 0.017, 8, 1, true), 0xffffff, [0, y, 0], [0, 0, 0], [1, 1, 0.82]);
    }
    this.mount(body, clasp.build(), false);

    const knotRibbon = new THREE.Group();
    knotRibbon.position.set(0.04, -0.06, 0.27);
    body.add(knotRibbon);
    const ribAcc = this.acc("sash");
    ribAcc.add(new THREE.BoxGeometry(0.05, 0.26, 0.014), 0xffffff, [0, -0.13, 0]);
    this.mount(knotRibbon, ribAcc.build(), false);

    // 玉佩 + 剑穗
    const jadePivot = new THREE.Group();
    jadePivot.position.set(-0.25, -0.05, 0.12);
    body.add(jadePivot);
    const jadeAcc = this.acc("jade");
    jadeAcc.add(new THREE.OctahedronGeometry(0.05, 0), 0xffffff, [0, -0.08, 0]);
    this.mount(jadePivot, jadeAcc.build(), false);
    const tasAcc = this.acc("sash");
    tasAcc.add(new THREE.ConeGeometry(0.026, 0.26, 4), 0xffffff, [0, -0.24, 0], [Math.PI, 0, 0]);
    this.mount(jadePivot, tasAcc.build(), false);

    /* ---------- 下摆（前短后长 + AO 渐变） ---------- */
    const skirtF = new THREE.Group();
    skirtF.position.set(0, 0.016, 0.178);
    body.add(skirtF);
    const sfAcc = this.acc("outer");
    sfAcc.addAO(trapezoid(0.4, 0.52, 0.44, 0.02, 0.006), 0xffffff, 0x6a6a6a, 0, -0.44);
    this.mount(skirtF, sfAcc.build());
    const hem = this.acc("trim");
    hem.add(trapezoid(0.50, 0.51, 0.028, 0.012), 0xffffff, [0, -0.39, 0.018]);
    this.mount(skirtF, hem.build(), false);

    const skirtB = new THREE.Group();
    skirtB.position.set(0, 0.016, -0.18);
    body.add(skirtB);
    const sbAcc = this.acc("outer");
    sbAcc.addAO(trapezoid(0.44, 0.58, 0.6, 0.02, 0.006), 0xffffff, 0x5e5e5e, 0, -0.6);
    this.mount(skirtB, sbAcc.build());
    const backHem = this.acc("trim");
    for (const side of [-1, 1]) {
      backHem.add(new THREE.BoxGeometry(0.29, 0.026, 0.012), 0xffffff, [side * 0.14, -0.49, -0.018], [0, 0, side * 0.34]);
    }
    this.mount(skirtB, backHem.build(), false);

    // 两侧开衩小片
    for (const s of [-1, 1]) {
      const side = new THREE.Group();
      side.position.set(s * 0.222, 0.016, 0);
      side.rotation.set(0.16, s * Math.PI / 2, -0.15, "YXZ");
      body.add(side);
      const a = this.acc("outer");
      a.addAO(trapezoid(0.35, 0.49, 0.49, 0.02, 0.004), 0xffffff, 0x707070, 0, -0.42);
      this.mount(side, a.build(), false);
    }

    /* ---------- 挂点 ---------- */
    const handRSocket = new THREE.Object3D();
    handRSocket.name = "hand_R_Socket";
    R.hand.add(handRSocket);
    const handLSocket = new THREE.Object3D();
    handLSocket.name = "hand_L_Socket";
    L.hand.add(handLSocket);
    const backSocket = new THREE.Object3D();
    backSocket.name = "back_Socket";
    backSocket.position.set(0, 0.42, -0.2);
    torso.add(backSocket);
    const waistLSocket = new THREE.Object3D();
    waistLSocket.name = "waist_L_Socket";
    waistLSocket.position.set(-0.26, 0.02, 0.06);
    body.add(waistLSocket);

    /* ---------- 真气气场 ---------- */
    const aura = new THREE.Mesh(
      new THREE.RingGeometry(0.63, 0.68, 12),
      new THREE.MeshBasicMaterial({
        color: 0xf5d489, transparent: true, opacity: 0,
        side: THREE.DoubleSide, depthWrite: false,
      })
    );
    aura.rotation.x = -Math.PI / 2;
    aura.position.y = 0.06;
    root.add(aura);

    root.scale.setScalar(1.16);

    let tris = 0;
    const outlineSet = new Set(this.outlines);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || outlineSet.has(m)) return;
      const g = m.geometry as THREE.BufferGeometry;
      tris += g.index ? g.index.count / 3 : (g.getAttribute("position")?.count ?? 0) / 3;
    });
    this.triangleCount = tris;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material === this.mats.metal) m.castShadow = true;
    });

    const state: SecState = {
      time: 0,
      hair: { a: 0, v: 0 },
      hairZ: { a: 0, v: 0 },
      skirtF: { a: 0, v: 0 },
      skirtB: { a: 0, v: 0 },
      sideL: { a: 0, v: 0 },
      sideR: { a: 0, v: 0 },
      strapL: { a: 0, v: 0 },
      strapR: { a: 0, v: 0 },
      ribbon: { a: 0, v: 0 },
      jade: { a: 0, v: 0 },
      flash: 0,
    };
    const nodes: RigNodes = {
      tail1, tail2, tail3, strapL, strapR, knotRibbon, jadePivot, skirtF, skirtB, scarf,
    };

    const rig: HeroRig = {
      root, body, torso, head,
      armR: R.shoulder, armL: L.shoulder,
      forearmR: R.elbow, forearmL: L.elbow,
      handR: R.hand, handL: L.hand,
      thighL: legL.thigh, thighR: legR.thigh,
      shinL: legL.knee, shinR: legR.knee,
      footL: legL.foot, footR: legR.foot,
      sockets: { handR: handRSocket, handL: handLSocket, back: backSocket, waistL: waistLSocket },
      aura,
      materials: this.mats,
      outlines: this.outlines,
      triangles: this.triangleCount,
      setPalette: (key: PaletteKey) => this.setPalette(key),
      setOutline: (on: boolean) => {
        this.outlines.forEach((o) => (o.visible = on));
      },
      flashHit: () => {
        state.flash = 0.4;
      },
      updateSecondary: (dt, velocity, moving, facing, turn) =>
        secondary(rig, state, nodes, dt, velocity, moving, facing, turn),
    };

    return rig;
  }

  private applyColors() {
    const pal = this.pal;
    for (const role of ROLE) this.mats[role].color.setHex(pal[role]);
    this.mats.metal.color.setHex(pal.metal);
    this.mats.jade.color.setHex(pal.jade);
    this.mats.sleeve.color.setHex(pal.outer).multiplyScalar(1.45);
  }

  setPalette(key: PaletteKey) {
    this.pal = PALETTES[key];
    this.applyColors();
  }
}

/* =====================================================================
 *  二级动画（弹簧阻尼）
 * ===================================================================== */
interface Spring { a: number; v: number }
interface SecState {
  time: number;
  hair: Spring; hairZ: Spring;
  skirtF: Spring; skirtB: Spring;
  sideL: Spring; sideR: Spring;
  strapL: Spring; strapR: Spring;
  ribbon: Spring; jade: Spring;
  flash: number;
}

interface RigNodes {
  tail1: THREE.Group; tail2: THREE.Group; tail3: THREE.Group;
  strapL: THREE.Group; strapR: THREE.Group;
  knotRibbon: THREE.Group; jadePivot: THREE.Group;
  skirtF: THREE.Group; skirtB: THREE.Group; scarf: THREE.Group;
}

function spring(s: Spring, target: number, k: number, d: number, dt: number) {
  s.v += (target - s.a) * k * dt;
  s.v *= Math.exp(-d * dt);
  s.a += s.v * dt;
  return s.a;
}

function damp(a: number, b: number, lambda: number, dt: number) {
  return a + (b - a) * (1 - Math.exp(-lambda * dt));
}

function secondary(
  rig: HeroRig, st: SecState, nodes: RigNodes, dt: number,
  velocity: THREE.Vector3, moving: boolean, facing: number, turn = 0
) {
  st.time += dt;

  // 速度分解到角色本地
  const fx = Math.sin(facing), fz = Math.cos(facing);
  const fwd = velocity.x * fx + velocity.z * fz;
  const side = velocity.x * fz - velocity.z * fx;

  // 呼吸：胸腔起伏 + 双臂微外展
  const breath = Math.sin(st.time * 1.7) * 0.5 + 0.5;
  rig.torso.position.y = 0.16 + breath * 0.012;
  rig.torso.scale.set(1 + breath * 0.008, 1 + breath * 0.014, 1 + breath * 0.008);

  const speed01 = Math.min(1, Math.hypot(velocity.x, velocity.z) / 7);
  rig.body.position.y = 0.88 + breath * 0.006;

  // 发尾：向后飘 + 侧向甩
  const hairTarget = 0.06 + Math.max(0, fwd) * 0.075 + Math.max(0, -fwd) * 0.02;
  const hairA = spring(st.hair, hairTarget, 26, 8, dt);
  const hairB = spring(st.hairZ, -side * 0.045, 22, 7, dt);
  nodes.tail1.rotation.x = hairA;
  nodes.tail1.rotation.z = hairB;
  nodes.tail2.rotation.x = hairA * 0.7 + Math.sin(st.time * 3.2) * 0.03;
  nodes.tail2.rotation.z = hairB * 0.8;
  nodes.tail3.rotation.x = hairA * 0.5 + Math.sin(st.time * 4.1) * 0.05;
  nodes.tail3.rotation.z = hairB * 1.1;

  // 斗笠系带
  const strapA = spring(st.strapL, -0.05 + Math.max(0, fwd) * 0.06 + Math.sin(st.time * 1.9) * 0.03, 18, 5, dt);
  const strapB = spring(st.strapR, -0.05 + Math.max(0, fwd) * 0.06 + Math.cos(st.time * 2.1) * 0.03, 18, 5, dt);
  nodes.strapL.rotation.x = strapA;
  nodes.strapL.rotation.z = 0.06 + Math.sin(st.time * 1.6) * 0.02;
  nodes.strapR.rotation.x = strapB;
  nodes.strapR.rotation.z = -0.06 - Math.cos(st.time * 1.4) * 0.02;

  // 下摆：前片小幅、后片大幅
  const sf = spring(st.skirtF, -0.14 - speed01 * (moving ? 0.55 : 0.21), 16, 6, dt);
  const sb = spring(st.skirtB, 0.21 + Math.min(1, Math.max(0, fwd) * 0.088), 13, 5, dt);
  nodes.skirtF.rotation.x = sf;
  nodes.skirtF.rotation.z = spring(st.sideL, -side * 0.03, 14, 6, dt);
  nodes.skirtB.rotation.x = sb;
  nodes.skirtB.rotation.y = damp(nodes.skirtB.rotation.y, -0.42 * turn, 11, dt);
  nodes.skirtB.rotation.z = spring(st.sideR, -side * 0.05, 14, 6, dt);

  nodes.scarf.rotation.x = damp(nodes.scarf.rotation.x, -0.82 + speed01 * 0.79 + Math.sin(st.time * 3.6) * 0.09, 8, dt);
  nodes.scarf.rotation.y = damp(nodes.scarf.rotation.y, Math.sin(st.time * 2.4) * 0.16 + THREE.MathUtils.clamp(side * 0.11 - turn * 0.98, -1, 1), 8, dt);

  // 腰侧飘带 / 玉佩
  nodes.knotRibbon.rotation.x = spring(st.ribbon, -0.08 + Math.max(0, fwd) * 0.08, 15, 5, dt);
  nodes.knotRibbon.rotation.z = Math.sin(st.time * 2.4) * 0.08 - side * 0.02;
  nodes.jadePivot.rotation.x = Math.sin(st.time * 2.8) * 0.09 + Math.max(0, fwd) * 0.05;
  nodes.jadePivot.rotation.z = Math.cos(st.time * 2.2) * 0.07;

  // 受击闪烁（自发光脉冲）
  st.flash = Math.max(0, st.flash - dt * 3.4);
  const em = st.flash * 0.7;
  for (const key of Object.keys(rig.materials)) {
    const m = rig.materials[key];
    m.emissive.setRGB(em, em * 0.15, em * 0.12);
  }
}
