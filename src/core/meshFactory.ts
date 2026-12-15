import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { C, WEAPONS, type WeaponId } from "./palette";
import { rand, TAU } from "./mathx";

/** 统一低多边形材质 */
export function LP(color: number, opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.82,
    metalness: 0.04,
    ...opts,
  });
}

/** 顶点色材质（用于合批几何） */
export function LPVertex(opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.85,
    metalness: 0.02,
    ...opts,
  });
}

type V3 = [number, number, number];

/** 几何合批构建器：把大量基础几何体焊成一个 BufferGeometry（带顶点色） */
export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];

  add(
    geo: THREE.BufferGeometry,
    color: number,
    pos: V3 = [0, 0, 0],
    rot: V3 = [0, 0, 0],
    scale: V3 | number = 1
  ) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    const s = typeof scale === "number" ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
    m.compose(new THREE.Vector3(...pos), q, s);
    g.applyMatrix4(m);

    const col = new THREE.Color(color);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    if (!g.attributes.uv) {
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    this.parts.push(g);
    return this;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false) as THREE.BufferGeometry;
    merged.computeVertexNormals();
    this.parts.forEach((p) => p.dispose());
    return merged;
  }
}

/* =======================================================================
 *  一、侠客（斗笠 / 披风 / 躯干 / 双手）
 * ===================================================================== */

/** 轻功残影用的水墨剪影 */
export function createSilhouette(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.29, 0.23, 0.7, 8), 0xffffff, [0, 1.24, 0.06], [0.22, 0, 0]);
  b.add(new THREE.CylinderGeometry(0.24, 0.38, 0.64, 8), 0xffffff, [0, 0.65, -0.17], [0.5, 0, 0]);
  b.add(new THREE.IcosahedronGeometry(0.19), 0xffffff, [0, 1.74, 0.17]);
  b.add(new THREE.ConeGeometry(0.5, 0.33, 12), 0xffffff, [0, 2.02, 0.21], [0.24, 0, 0]);
  b.add(new THREE.ConeGeometry(0.12, 1.34, 4), 0xffffff, [0, 1.44, -0.68], [-1.74, 0, 0]);
  for (const side of [-1, 1]) {
    b.add(new THREE.CylinderGeometry(0.116, 0.08, 0.61, 5), 0xffffff, [side * 0.35, 1.22, 0.19 + side * 0.16], [-0.3 - side * 0.64, 0, side * 0.24]);
    b.add(new THREE.CylinderGeometry(0.084, 0.06, 0.49, 5), 0xffffff, [side * 0.13, 0.28, side * 0.2 - 0.12], [-side * 0.46, 0, 0]);
  }
  return b.build();
}

/* =======================================================================
 *  二、十大兵器程序化建模
 * ===================================================================== */

export interface WeaponModel {
  group: THREE.Group;
  /** 兵器本体组（挂点下第一层，局部坐标原点 = 握把） */
  core: THREE.Group;
  /** 刃尖局部坐标（用于刀光采样） */
  tip: THREE.Object3D;
  length: number;
  /** 弓弦（蓄力时动态改写中点） */
  string?: THREE.BufferAttribute;
  /** 扣在弦上的箭（拉弓时显示） */
  nock?: THREE.Group;
  /** 强化流光材质（沿兵器轮廓的菲涅尔壳） */
  aura?: THREE.ShaderMaterial;
  bladeMats: THREE.MeshStandardMaterial[];
}

/* ---------------------------------------------------------------------
 *  弧形刀身：沿长度分节生成带刀脊的菱形截面，刀尖自然收成一点
 *  （旧做法用 BoxGeometry 再 x *= 0.35 收尖，会在刀尖处留下一道折角）
 * ------------------------------------------------------------------- */
export interface BladeOpts {
  length: number;
  /** 半宽（+X 为刃侧，-X 为刀背） */
  halfWidth: number;
  thickness: number;
  /** 横向弯度：t=0 柄 → 1 尖 */
  curve?: (t: number) => number;
  /** 刀脊位置：-1 靠刀背，0 居中 */
  ridge?: number;
  segments?: number;
  /** 开始收尖的位置 */
  tipStart?: number;
  /** 收尖指数（越大越平缓） */
  tipPower?: number;
}

export function bladeGeometry(o: BladeOpts): THREE.BufferGeometry {
  const N = o.segments ?? 20;
  const curve = o.curve ?? (() => 0);
  const ridge = o.ridge ?? -0.45;
  const tipStart = o.tipStart ?? 0.78;
  const tipPower = o.tipPower ?? 1.5;
  // 收尖系数：tipStart 之前为 1，之后平滑收敛到 0（尖端四顶点重合 → 一个点）
  const taper = (t: number) => {
    if (t <= tipStart) return 1;
    const k = (t - tipStart) / (1 - tipStart);
    return Math.max(0, 1 - Math.pow(k, tipPower));
  };

  const pos: number[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = t * o.length;
    const cx = curve(t);
    const w = o.halfWidth * taper(t);
    const h = o.thickness * taper(t);
    const rx = cx + w * ridge;         // 刀脊偏向刀背
    pos.push(
      cx - w, y, 0,      // 0 刀背
      rx, y, h,          // 1 刀脊 +
      cx + w, y, 0,      // 2 刃口
      rx, y, -h          // 3 刀脊 -
    );
  }

  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * 4, b = a + 4;
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      idx.push(a + k, a + k2, b + k2, a + k, b + k2, b + k);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function bladeMaterial(accent: number, base = 0xb6c0cc) {
  return new THREE.MeshStandardMaterial({
    color: base, flatShading: true, metalness: 0.42, roughness: 0.28,
    emissive: new THREE.Color(accent).multiplyScalar(0.05),
  });
}

export function createWeapon(id: WeaponId, opts: { leftHand?: boolean } = {}): WeaponModel {
  const group = new THREE.Group();
  const def = WEAPONS[id];
  const d = new THREE.Group();
  group.add(d);
  const bladeMats: THREE.MeshStandardMaterial[] = [];
  const tip = new THREE.Object3D();
  let length = 2;
  let modelStringPos: THREE.BufferAttribute | undefined;
  let modelNock: THREE.Group | undefined;

  const steel = bladeMaterial(def.accent);
  bladeMats.push(steel);
  const gold = 0xffc16b, ink = 0x253048, jade = 0x36e7c6, red = 0xda3138;
  const detail = new GeoBuilder();
  const band = (y: number, r: number, h: number, color = gold, z = 0) =>
    detail.add(new THREE.CylinderGeometry(r, r, h, 8), color, [0, y, z]);
  const jewel = (x: number, y: number, z: number, r: number, color: number) =>
    detail.add(new THREE.OctahedronGeometry(r), color, [x, y, z], [0, 0, 0], [1, 1.5, 1]);
  let tipX = 0;

  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, pos: V3, rot?: V3) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    m.castShadow = true;
    d.add(m);
    return m;
  };

  // 刃脊与两侧刃线共用原钢材，保留品质色和强化光壳。
  function edge(o: BladeOpts, y: number, spine: number, rim: number) {
    const g = bladeGeometry(o);
    const colors = [];
    const a = new THREE.Color(spine), b = new THREE.Color(rim);
    for (let i = 0; i < g.attributes.position.count; i++) colors.push(...(i % 2 ? a : b).toArray());
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    steel.vertexColors = true;
    addMesh(g, steel, [0, y, 0]);
    length = y + o.length;
    tipX = o.curve?.(1) ?? 0;
  }

  switch (id) {
    /* ---------------- 1. 双手剑 ---------------- */
    case "greatsword": {
      edge({ length: 2.2, halfWidth: 0.16, thickness: 0.07, ridge: 0, tipStart: 0.74 }, 0.14, 0x28527a, 0xeaffff);
      for (const side of [-1, 1]) {
        detail.add(new THREE.ConeGeometry(0.105, 0.4, 4), gold, [side * 0.19, 0.19, 0], [0, 0, -side * 1.18]);
        jewel(0, 0.3, side * 0.1, 0.066, 0x76efff);
      }
      jewel(0, 0.255, 0, 0.165, 0xc08b46);
      for (let i = 0; i < 3; i++) jewel(0, 0.64 + i * 0.22, 0, 0.08, 0x8bffff);
      band(-0.2, 0.053, 0.62, 0x382232);
      band(-0.46, 0.06, 0.16, red);
      jewel(0, -0.56, 0, 0.09, gold);
      break;
    }

    /* ---------------- 2. 单手剑 ---------------- */
    case "sword": {
      edge({ length: 1.5, halfWidth: 0.092, thickness: 0.044, ridge: 0 }, 0.15, 0x208b94, 0xf1ffff);
      band(-0.03, 0.05, 0.38, ink);
      for (const s of [-1, 1]) {
        detail.add(new THREE.ConeGeometry(0.083, 0.36, 4), gold, [s * 0.15, 0.205, 0], [0, 0, -s * 1.08]);
        jewel(0, 0.19, s * 0.055, 0.087, jade);
        detail.add(new THREE.ConeGeometry(0.048, 0.46, 4), 0x009f9d, [s * 0.072, -0.43, 0], [0, 0, s * 0.3]);
      }
      jewel(0, -0.23, 0, 0.081, gold);
      break;
    }

    case "odachi":
    case "katana": {
      const long = id === "odachi";
      const h = long ? 0.22 : 0.165;
      edge({ length: long ? 2.4 : 1.35, halfWidth: long ? 0.14 : 0.086, thickness: long ? 0.046 : 0.032,
        curve: t => (long ? 0.34 : 0.16) * t ** 1.7, ridge: -0.56, tipStart: 0.84, tipPower: 1.9 },
        h, long ? 0x502341 : 0x744222, long ? 0xff8755 : 0xffe59e);
      band(long ? -0.17 : -0.03, 0.052, long ? 0.76 : 0.42, ink);
      band(h, long ? 0.22 : 0.17, 0.072, long ? red : gold);
      band(h, long ? 0.233 : 0.183, 0.035, ink);
      for (let i = 0; i < (long ? 7 : 4); i++) band(h - 0.09 * (i + 1), 0.057, 0.034, long ? red : gold);
      if (long) {
        // 赤铜九环的轮廓，远景也能和短刀区分。
        for (let i = 0; i < 9; i++) {
          const t = 0.09 + i * 0.077;
          detail.add(new THREE.TorusGeometry(0.077, 0.019, 4, 8), gold,
            [0.34 * t ** 1.7 - 0.166, h + 2.4 * t, 0], [0, i * 0.42, 0]);
        }
        jewel(0, -0.54, 0, 0.081, red);
      } else {
        detail.add(new THREE.TorusGeometry(0.1, 0.028, 4, 10), gold, [0, -0.3, 0]);
        jewel(0, -0.31, 0, 0.05, red);
      }
      break;
    }

    case "spear": {
      edge({ length: 0.56, halfWidth: 0.116, thickness: 0.056, ridge: 0, tipStart: 0.18 }, 2.39, 0x526783, 0xffffff);
      band(1.04, 0.044, 2.76, 0x55192b);
      for (const y of [-0.31, 0.57, 0.73, 1.24, 1.4, 2.32, 2.42]) band(y, 0.06, 0.06);
      jewel(0, -0.37, 0, 0.087, gold);
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        detail.add(new THREE.ConeGeometry(0.068, 0.48 + (i % 3) * 0.105, 4), i % 2 ? red : 0xff5b2a,
          [Math.cos(a) * 0.103, 2.08, Math.sin(a) * 0.103], [Math.PI - 0.29, a, 0]);
      }
      break;
    }

    case "bow": {
      // 反曲弓：弓把在原点，弦向 +Z 拉开。
      const H = 0.97;
      const limbZ = (t: number) => 0.39 * Math.sin(Math.abs(t * 2 - 1) ** 1.6 * 2.32);
      const points = Array.from({length: 17}, (_, i) => new THREE.Vector3(0, H * (i / 8 - 1), limbZ(i / 16)));
      const curve = new THREE.CatmullRomCurve3(points);
      detail.add(new THREE.TubeGeometry(curve, 22, 0.065, 6), ink);
      detail.add(new THREE.TubeGeometry(curve, 22, 0.024, 4), gold, [0, 0, -0.061]);
      band(0, 0.076, 0.34, red);
      for (const s of [-1, 1]) {
        band(s * 0.18, 0.087, 0.053, gold, 0.052);
        jewel(0, s * H, limbZ(0), 0.082, gold);
        for (let i = 0; i < 3; i++) {
          detail.add(new THREE.ConeGeometry(0.091 - i * 0.012, 0.38 - i * 0.052, 4), i === 1 ? jade : gold,
            [0, s * (0.41 + i * 0.15), 0.05 + i * 0.09], [s * 1.1 - Math.PI / 2, 0, 0]);
        }
      }
      // 弓弦（顶点 0=上梢 1=中点 2=下梢）
      const tipZ = limbZ(0);
      const sGeo = new THREE.BufferGeometry();
      sGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
        0, H, tipZ, 0, 0, tipZ, 0, -H, tipZ,
      ]), 3));
      const line = new THREE.Line(sGeo, new THREE.LineBasicMaterial({ color: 0xe8e2d2, transparent: true, opacity: 0.85 }));
      d.add(line);
      modelStringPos = sGeo.attributes.position as THREE.BufferAttribute;

      // 搭在弦上的箭（拉弓时显示）
      const nock = new THREE.Group();
      nock.visible = false;
      nock.userData.noAura = true;
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5),
        LP(0x9a7a52, { roughness: 0.8 })
      );
      shaft.rotation.x = Math.PI / 2;
      shaft.position.z = -0.475;
      nock.add(shaft);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.12, 4), steel);
      head.rotation.x = -Math.PI / 2;
      head.position.z = -1;
      nock.add(head);
      for (const s of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.053, 0.14), LP(red));
        fin.position.set(0, s * 0.026, -0.085);
        nock.add(fin);
      }
      nock.position.set(0, 0.0, tipZ);
      nock.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
      d.add(nock);
      modelNock = nock;

      length = H;
      break;
    }

    /* ---------------- 7. 飞爪 ---------------- */
    case "claw": {
      band(-0.03, 0.052, 0.3, ink);
      detail.add(new THREE.TorusGeometry(0.13, 0.032, 4, 8), gold, [0, 0.08, 0], [Math.PI / 2, 0, 0]);
      addMesh(createClawHeadGeometry(), steel, [0, 0.31, 0]);
      steel.vertexColors = true;
      length = 0.56;
      break;
    }

    case "shuriken": {
      addMesh(createShurikenGeometry(), steel, [0, 0.06, 0]);
      steel.vertexColors = true;
      band(0.01, 0.09, 0.065, ink);
      length = 0.28;
      break;
    }

    case "knuckles": {
      band(-0.022, 0.165, 0.25, ink);
      for (const h of [-0.135, 0.084]) band(h, 0.174, 0.039);
      for (const side of [-1, 1]) {
        jewel(0, -0.024, side * 0.154, 0.074, 0xff8326);
        detail.add(new THREE.ConeGeometry(0.092, 0.28, 4), gold, [side * 0.115, 0.19, 0], [0, 0, side * 0.2]);
      }
      addMesh(new THREE.OctahedronGeometry(0.16), steel, [0, 0.146, 0]);
      length = 0.33;
      break;
    }

    case "dagger": {
      edge({length: 0.74, halfWidth: 0.104, thickness: 0.052, ridge: 0,
        curve: t => Math.sin(t * TAU) * 0.058, tipStart: 0.58}, 0.105, 0x493085, 0xbdfcff);
      band(-0.025, 0.047, 0.25, ink);
      for (const s of [-1, 1]) {
        detail.add(new THREE.ConeGeometry(0.074, 0.225, 4), 0xcca0ff, [s * 0.095, 0.1, 0], [0, 0, -s * 1.14]);
      }
      jewel(0, -0.162, 0, 0.071, jade);
      break;
    }
  }
  addMesh(detail.build(), LPVertex({ roughness: 0.42, metalness: 0.22 }), [0, 0, 0]);

  // 握把位置修正（长杆兵器握在中段）
  const gripShift: Partial<Record<WeaponId, number>> = { spear: -0.95, odachi: -0.12, greatsword: -0.06 };
  d.position.y = (gripShift[id] ?? 0);

  tip.position.set(tipX, length, modelStringPos?.getZ(0) ?? 0);
  d.add(tip);

  if (opts.leftHand) {
    group.scale.x = -1;
  }

  return { group, core: d, tip, length, bladeMats, string: modelStringPos, nock: modelNock };
}

/* ---------------------------------------------------------------------
 *  强化流光：把兵器所有网格焊成一层外壳，用菲涅尔边缘光包住真实轮廓
 *  —— 弓是弓、枪是枪、飞镖是飞镖，不再统一套一层「剑形光板」
 * ------------------------------------------------------------------- */
export function attachUpgradeAura(model: WeaponModel, plus: number): void {
  if (plus < 3) return;
  const gold = plus >= 6;
  const parts: THREE.BufferGeometry[] = [];
  const root = model.core;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const tmp = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if ((mesh.material as THREE.Material)?.type === "ShaderMaterial") return;
    // 搭在弦上的箭不参与流光（它默认隐藏）
    let p: THREE.Object3D | null = o;
    while (p) {
      if (p.userData?.noAura) return;
      p = p.parent;
    }
    const g = mesh.geometry.clone();
    tmp.multiplyMatrices(inv, mesh.matrixWorld);
    g.applyMatrix4(tmp);
    for (const key of Object.keys(g.attributes)) {
      if (key !== "position" && key !== "normal") g.deleteAttribute(key);
    }
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    parts.push(flat);
  });
  if (!parts.length) return;

  const merged = mergeGeometries(parts, false) as THREE.BufferGeometry | null;
  parts.forEach((p) => p.dispose());
  if (!merged) return;

  const color = gold ? 0xffc75a : 0x8fdcff;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uPower: { value: gold ? 1.6 : 1.95 },
      uStrength: { value: gold ? 1.05 : 0.78 },
      uOffset: { value: gold ? 0.018 : 0.012 },
    },
    vertexShader: `
      uniform float uOffset;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec3 p = position + normal * uOffset;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vV = -mv.xyz;
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uPower;
      uniform float uStrength;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), uPower);
        float pulse = 0.72 + 0.28 * sin(uTime * 3.1);
        float a = fres * uStrength * pulse;
        gl_FragColor = vec4(uColor * (a * 1.7), a);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const shell = new THREE.Mesh(merged, mat);
  shell.renderOrder = 4;
  shell.frustumCulled = false;
  root.add(shell);
  model.aura = mat;
}

/* =======================================================================
 *  三、场景程序化资产
 * ===================================================================== */

/** 竹子：5 节 + 竹节膨大 + 顶部 4 片菱形叶（供 InstancedMesh） */
export function createBambooGeometry(height = 8): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const segH = height / 5;
  const green = 0x7d9464;
  const greenD = 0x61784f;
  for (let i = 0; i < 5; i++) {
    const r = 0.085 - i * 0.008;
    const tilt = i * 0.022;
    b.add(new THREE.CylinderGeometry(r * 0.92, r, segH, 5, 1, true), i % 2 ? green : greenD,
      [Math.sin(tilt) * i * 0.05, i * segH + segH / 2, 0]);
    b.add(new THREE.CylinderGeometry(r * 1.22, r * 1.22, 0.075, 5), 0x8fa476,
      [Math.sin(tilt) * i * 0.05, i * segH + segH, 0]);
  }
  // 叶片
  const leafGeo = new THREE.BufferGeometry();
  const lw = 0.085, ll = 0.5;
  const verts = new Float32Array([
    0, 0, 0, lw, 0.1, ll * 0.5, 0, 0.04, ll,
    0, 0, 0, 0, 0.04, ll, -lw, 0.1, ll * 0.5,
  ]);
  leafGeo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  leafGeo.computeVertexNormals();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rand(-0.3, 0.3);
    const y = height - rand(0.2, 1.5);
    const r = rand(0.1, 0.4);
    b.add(leafGeo.clone(), i % 2 ? 0x87a06b : 0x6f8a56,
      [Math.cos(a) * r, y, Math.sin(a) * r],
      [rand(-0.9, -0.2), a, rand(-0.4, 0.4)],
      rand(0.8, 1.5));
  }
  leafGeo.dispose();
  return b.build();
}

export function createRockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const s = 0.75 + Math.random() * 0.5;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.8, p.getZ(i) * s);
  }
  g.computeVertexNormals();
  return g;
}

/** 枫树：主干 + 3~4 团红叶 */
export function createMapleGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.14, 0.26, 2.2, 5), 0x4a3a30, [0, 1.1, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    b.add(new THREE.CylinderGeometry(0.06, 0.1, 1.0, 4), 0x4a3a30,
      [Math.cos(a) * 0.3, 2.2, Math.sin(a) * 0.3], [Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5]);
  }
  const foliage = [[0, 3.1, 0, 1.35], [0.9, 2.7, 0.3, 0.95], [-0.75, 2.8, -0.5, 1.0], [0.2, 3.6, -0.7, 0.8]];
  foliage.forEach(([x, y, z, s], i) => {
    b.add(new THREE.IcosahedronGeometry(1, 0), i % 2 ? 0x9a4136 : 0xb35c44, [x, y, z], [rand(0, 1), rand(0, 1), 0], [s, s * 0.72, s]);
  });
  return b.build();
}

/** 古亭：石台 + 四柱 + 双重檐 + 宝顶 */
export function createPavilion(): THREE.Group {
  const g = new THREE.Group();
  const stone = LP(0x9c988c);
  const wood = LP(0x8f3f3c, { roughness: 0.85 });
  const tile = LP(0x38414a, { roughness: 0.7, metalness: 0.12 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.35, 0.34, 8), stone);
  base.position.y = 0.17;
  base.receiveShadow = true;
  g.add(base);
  const step = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.9), stone);
  step.position.set(0, 0.09, 3.2);
  g.add(step);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    const px = Math.cos(a) * 2.05, pz = Math.sin(a) * 2.05;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 3.1, 6), wood);
    pillar.position.set(px, 1.9, pz);
    pillar.castShadow = true;
    g.add(pillar);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.2, 8), stone);
    foot.position.set(px, 0.44, pz);
    g.add(foot);
  }

  // 栏杆
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4 + Math.PI / 4;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 0.08), wood);
    rail.position.set(Math.cos(a) * 2.05, 1.1, Math.sin(a) * 2.05);
    rail.rotation.y = -a + Math.PI / 2;
    g.add(rail);
  }

  const roof1 = new THREE.Mesh(new THREE.ConeGeometry(3.5, 1.05, 4, 1, true), tile);
  roof1.position.y = 4.0;
  roof1.rotation.y = Math.PI / 4;
  roof1.castShadow = true;
  g.add(roof1);
  const roof2 = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.3, 4, 1, true), tile);
  roof2.position.y = 4.85;
  roof2.rotation.y = Math.PI / 4;
  g.add(roof2);

  const finial = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 0), new THREE.MeshStandardMaterial({ color: C.gold, flatShading: true, metalness: 0.7, roughness: 0.3, emissive: 0x3a2a08 }));
  finial.position.y = 5.6;
  g.add(finial);

  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}

/** 石灯笼（自带暖光，供 Bloom 泛光） */
export function createLantern(): THREE.Group {
  const g = new THREE.Group();
  const stone = LP(0x8d8a80);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.22, 6), stone);
  base.position.y = 0.11; g.add(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.9, 5), stone);
  pole.position.y = 0.64; g.add(pole);
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.44), stone);
  box.position.y = 1.28; g.add(box);
  const light = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.34),
    new THREE.MeshStandardMaterial({ color: 0xffcf87, emissive: 0xffb84d, emissiveIntensity: 2.4, flatShading: true }));
  light.position.y = 1.28; g.add(light);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.44, 0.3, 4), stone);
  cap.position.y = 1.62; cap.rotation.y = Math.PI / 4; g.add(cap);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
  return g;
}

/** 山门（牌坊） */
export function createGate(): THREE.Group {
  const g = new THREE.Group();
  const wood = LP(0x7c3b38);
  const tile = LP(0x2f363d);
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 4.2, 6), wood);
    p.position.set(s * 2.4, 2.1, 0);
    p.castShadow = true;
    g.add(p);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.46, 0.4, 6), LP(0x77736a));
    foot.position.set(s * 2.4, 0.2, 0);
    g.add(foot);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.26, 0.3), wood);
  beam.position.y = 3.5; g.add(beam);
  const beam2 = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 0.24), wood);
  beam2.position.y = 2.5; g.add(beam2);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.16, 1.5), tile);
  roof.position.y = 3.85; g.add(roof);
  for (const s of [-1, 1]) {
    const eave = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 1.4), tile);
    eave.position.set(s * 3.4, 3.95, 0);
    eave.rotation.z = s * 0.22;
    g.add(eave);
  }
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 0.08), LP(0x2b2b2b));
  plaque.position.set(0, 2.95, 0.2); g.add(plaque);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}

/* =======================================================================
 *  四、敌兵 / Boss
 * ===================================================================== */

export type MinionKind =
  | "bandit" | "wolf" | "archer" | "elite" | "brigand" | "crossbow" | "judge"
  | "monk" | "taoist" | "bronze";

// 小怪每种只建一副骨架，逐个写入实例矩阵；首领直接渲染同样的关节层级。
function enemyRig(waist: number, shoulder: number, width: number, reach: number, depth: number) {
  const root = new THREE.Group();
  const joint = (parent: THREE.Group, x = 0, y = 0, z = 0) => {
    const node = new THREE.Group();
    node.position.set(x, y, z);
    node.rotation.order = "YXZ";
    parent.add(node);
    return node;
  };
  const body = joint(root, 0, waist);
  const armR = joint(body, width, shoulder - waist, depth);
  const armL = joint(body, -width, shoulder - waist, depth);
  return { root, waist, body, armR, armL, skirt: joint(root), legR: joint(root), legL: joint(root),
    handR: joint(armR, 0, -reach), handL: joint(armL, 0, -reach) };
}

export type EnemyRig = ReturnType<typeof enemyRig>;

export function createMinionRig(kind: MinionKind): EnemyRig {
  const b = new GeoBuilder(), lower = new GeoBuilder();
  const heavy = kind === "judge" || kind === "elite" || kind === "bronze";
  const rig = enemyRig(0.86, 1.32, heavy ? 0.34 : 0.26, 0.5, 0.03);
  const mat = LPVertex({ roughness: 0.9 });

  if (kind === "wolf") {
    const fur = 0x6a6255;
    b.add(new THREE.BoxGeometry(0.44, 0.42, 1.05), fur, [0, 0.62, 0]);
    b.add(new THREE.BoxGeometry(0.36, 0.34, 0.4), 0x565046, [0, 0.72, 0.62]);
    b.add(new THREE.ConeGeometry(0.16, 0.28, 4), 0x565046, [0, 0.78, 0.86], [Math.PI / 2, 0, 0]);
    for (const s of [-1, 1]) {
      b.add(new THREE.ConeGeometry(0.07, 0.22, 3), 0x3b3731, [s * 0.12, 0.92, 0.6]);
      b.add(new THREE.BoxGeometry(0.12, 0.42, 0.12), fur, [s * 0.16, 0.28, 0.34]);
      b.add(new THREE.BoxGeometry(0.12, 0.42, 0.12), fur, [s * 0.16, 0.28, -0.34]);
      b.add(new THREE.BoxGeometry(0.05, 0.05, 0.03), 0xff5b3c, [s * 0.09, 0.78, 0.83]);
    }
    b.add(new THREE.ConeGeometry(0.1, 0.6, 3), fur, [0, 0.78, -0.62], [-0.9, 0, 0]);
    rig.root.add(new THREE.Mesh(b.build(), mat));
    return rig;
  }

  const robeColor =
    kind === "bandit" ? 0x6b5a48 :
    kind === "archer" ? 0x59684f :
    kind === "brigand" ? 0x5c3a30 :
    kind === "crossbow" ? 0x494336 :
    kind === "judge" ? 0x38323a :
    kind === "monk" ? 0x8a6a38 :
    kind === "taoist" ? 0x333a58 :
    kind === "bronze" ? 0x7a5c24 : 0x6d4046;
  const trim =
    kind === "archer" ? 0x9a7748 :
    kind === "crossbow" ? 0x7a5a34 :
    kind === "judge" ? 0x8f2f37 :
    kind === "monk" ? 0xc9a04e :
    kind === "taoist" ? 0x7a4a8a :
    kind === "bronze" ? 0xc8a050 : 0xa8443e;
  const gold = kind === "bronze" ? 0xffd478 : 0xe0b574;
  const dark = kind === "bronze" ? 0x603c1d : 0x202232;
  const belt = kind === "taoist" ? 0xbd95ff : trim;
  // 锥裙改为分层下摆，腰部与肩部有独立轮廓。
  lower.add(new THREE.CylinderGeometry(0.21, 0.346, 0.57, 8), robeColor, [0, 0.58, 0]);
  lower.add(new THREE.CylinderGeometry(0.334, 0.35, 0.042, 8), belt, [0, 0.313, 0]);
  b.add(new THREE.CylinderGeometry(heavy ? 0.348 : 0.264, 0.208, 0.48, 8), robeColor, [0, 1.12, 0]);
  b.add(new THREE.CylinderGeometry(0.25, 0.25, 0.125, 8), dark, [0, 0.895, 0]);
  b.add(new THREE.OctahedronGeometry(0.081), gold, [0, 0.89, 0.246]);
  for (const side of [-1, 1]) {
    b.add(new THREE.BoxGeometry(0.071, 0.43, 0.043), heavy ? gold : 0xe3cfaf,
      [side * 0.084, 1.15, 0.211], [0.09, 0, -side * 0.46]);
    lower.add(new THREE.BoxGeometry(0.109, 0.46, 0.031), belt,
      [side * 0.091, 0.632, 0.287], [-0.23, 0, side * 0.21]);
    if (heavy) {
      for (let j = 0; j < 2; j++) {
        b.add(new THREE.CylinderGeometry(0.093 + j * 0.044, 0.195, 0.126, 6), j ? trim : dark,
          [side * (0.32 + j * 0.025), 1.38 - j * 0.108, 0], [0, 0, -side * 0.24]);
      }
    }
  }
  if (kind === "archer" || kind === "crossbow") {
    b.add(new THREE.CylinderGeometry(0.126, 0.083, 0.66, 6), dark, [-0.195, 1.24, -0.174], [0, 0, 0.4]);
    for (let i = 0; i < 3; i++) b.add(new THREE.ConeGeometry(0.04, 0.29, 4), i === 1 ? trim : 0xe8e9c6,
      [-0.28 - i * 0.066, 1.625, -0.174], [0, 0, Math.PI + 0.18 * i]);
  } else if (kind === "monk") {
    for (let i = -4; i <= 4; i++) b.add(new THREE.IcosahedronGeometry(0.051), 0x592f21, [i * 0.057, 1.13 + i * i * 0.013, 0.255 - 0.007 * i * i]);
  } else if (kind === "taoist") {
    for (const s of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.102, 0.5, 0.028), 0xffcc66, [s * 0.275, 1.207, 0.092], [-0.26, 0, s * 0.19]);
      b.add(new THREE.OctahedronGeometry(0.048), 0xae274a, [s * 0.284, 1.145, 0.136]);
    }
  } else if (kind !== "bronze") {
    b.add(new THREE.CylinderGeometry(0.186, 0.25, 0.14, 8), trim, [0, 1.37, 0]);
    for (const side of [-1, 1]) b.add(new THREE.ConeGeometry(0.095, 0.64, 4), trim,
      [side * 0.15, 1.218, -0.334], [-2.05, 0, side * 0.44]);
  }
  // 头
  b.add(new THREE.IcosahedronGeometry(0.155, 0), 0xb98b68, [0, 1.46, 0]);
  // 头巾 / 斗笠
  if (kind === "judge") {
    // 铁面：面色遮挡 + 两道赤目 + 铁盔
    b.add(new THREE.BoxGeometry(0.26, 0.17, 0.1), 0x6f747a, [0, 1.47, 0.14]);
    for (const sx of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.075, 0.028, 0.03), 0xff4a2a, [sx * 0.07, 1.5, 0.2]);
    }
    b.add(new THREE.CylinderGeometry(0.2, 0.19, 0.16, 6), 0x4a464e, [0, 1.6, 0]);
    b.add(new THREE.ConeGeometry(0.11, 0.22, 4), 0x8f2f37, [0, 1.76, 0]);
  } else if (kind === "archer") {
    b.add(new THREE.ConeGeometry(0.34, 0.22, 8, 1, true), 0x6b5c3c, [0, 1.6, 0]);
  } else if (kind === "crossbow") {
    b.add(new THREE.ConeGeometry(0.32, 0.26, 7, 1, true), 0x3f3a2c, [0, 1.58, 0]);
  } else if (kind === "brigand") {
    // 红布包头 + 垂带
    b.add(new THREE.CylinderGeometry(0.17, 0.155, 0.13, 6), 0x8f2f37, [0, 1.58, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.22, 0.02), 0x8f2f37, [0.12, 1.42, -0.1], [0, 0, 0.5]);
  } else if (kind === "monk") {
    // 光头 + 三颗戒疤
    b.add(new THREE.IcosahedronGeometry(0.17, 0), 0xc99e72, [0, 1.5, 0]);
    for (const sx of [-0.06, 0, 0.06]) {
      b.add(new THREE.BoxGeometry(0.028, 0.02, 0.028), 0x4a3a2a, [sx, 1.63, 0.02]);
    }
    b.add(new THREE.BoxGeometry(0.3, 0.06, 0.16), 0x6a5228, [0, 1.32, 0.02]);
  } else if (kind === "taoist") {
    // 高道冠 + 符带
    b.add(new THREE.CylinderGeometry(0.1, 0.14, 0.3, 6), 0x22243a, [0, 1.66, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.5, 0.02), 0x7a4a8a, [0, 1.3, -0.16], [0.2, 0, 0]);
    b.add(new THREE.BoxGeometry(0.26, 0.12, 0.08), 0x2a2c44, [0, 1.46, 0.12]);
  } else if (kind === "bronze") {
    // 铜人头 + 背光轮
    b.add(new THREE.IcosahedronGeometry(0.18, 0), 0xb08a3a, [0, 1.52, 0]);
    for (const sx of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.16, 0.05, 0.03), 0x3a2a10, [sx * 0.08, 1.55, 0.14]);
    }
    b.add(new THREE.TorusGeometry(0.34, 0.045, 4, 14), 0xc8a050, [0, 1.56, -0.2]);
  } else {
    b.add(new THREE.CylinderGeometry(0.165, 0.15, 0.14, 6), 0x2a2622, [0, 1.58, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.3, 0.05), trim, [0.1, 1.36, -0.12], [0, 0, 0.5]);
  }
  for (const s of [-1, 1]) {
    if (!["judge","bronze","taoist"].includes(kind)) {
      b.add(new THREE.BoxGeometry(0.084, 0.026, 0.032), dark, [s * 0.063, 1.49, 0.139], [0, 0, s * 0.18]);
    }
    const arm = new GeoBuilder(), leg = new GeoBuilder();
    arm.add(new THREE.CylinderGeometry(0.1, 0.115, 0.46, 6), robeColor, [0, -0.21, 0]);
    arm.add(new THREE.CylinderGeometry(0.12, 0.115, 0.063, 6), heavy ? gold : belt, [0, -0.406, 0]);
    arm.add(new THREE.IcosahedronGeometry(kind === "bronze" ? 0.17 : 0.098),
      kind === "bronze" ? gold : heavy ? dark : 0xbe8759, [0, -0.5, 0]);
    leg.add(new THREE.BoxGeometry(0.135, 0.43, 0.142), dark, [s * 0.138, 0.277, 0]);
    leg.add(new THREE.BoxGeometry(0.158, 0.126, 0.247), dark, [s * 0.14, 0.064, 0.044]);
    (s > 0 ? rig.armR : rig.armL).add(new THREE.Mesh(arm.build(), mat));
    (s > 0 ? rig.legR : rig.legL).add(new THREE.Mesh(leg.build(), mat));
  }
  // 以手心为原点，独立转腕，举手时道具不随袖子翻到背面。
  const prop = new GeoBuilder();
  if (kind === "brigand") {
    prop.add(new THREE.BoxGeometry(0.087, 0.75, 0.036), 0xb9c0c8, [0, 0.44, 0]);
    prop.add(new THREE.CylinderGeometry(0.034, 0.031, 0.3, 5), 0x4a3a2c);
    prop.add(new THREE.BoxGeometry(0.24, 0.05, 0.064), gold, [0, 0.12, 0]);
    const pair = prop.build().rotateX(Math.PI / 2);
    rig.handL.add(new THREE.Mesh(pair, mat));
    rig.handR.add(new THREE.Mesh(pair, mat));
  } else if (kind === "bronze") {
    b.add(new THREE.BoxGeometry(0.42, 0.34, 0.3), 0x9a7a30, [0, 1.1, 0]);
    for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.2, 0.22, 4), 0x8a6a2e, [s * 0.32, 1.4, 0], [0, 0, s * Math.PI / 2]);
  } else {
    if (kind === "archer") {
      prop.add(new THREE.TorusGeometry(0.42, 0.028, 4, 12, Math.PI), 0x9e6738, [0, -0.36, 0], [0, Math.PI / 2, 0]);
      prop.add(new THREE.BoxGeometry(0.012, 0.012, 0.84), 0xf5deb5, [0, -0.36, 0]);
    } else if (kind === "crossbow") {
      prop.add(new THREE.BoxGeometry(0.72, 0.072, 0.07), 0x935f38, [0, 0.23, 0]);
      prop.add(new THREE.BoxGeometry(0.1, 0.63, 0.1), 0x3f3428, [0, 0.08, 0]);
      prop.add(new THREE.BoxGeometry(0.65, 0.022, 0.023), 0xd8cdb4, [0, 0.18, 0]);
      prop.add(new THREE.ConeGeometry(0.044, 0.19, 4), 0xb9c0c8, [0, 0.42, 0]);
    } else if (kind === "taoist") {
      prop.add(new THREE.BoxGeometry(0.175, 0.021, 0.32), 0xffdf8b, [0, 0.1, 0]);
      prop.add(new THREE.BoxGeometry(0.05, 0.026, 0.24), 0x982737, [0, 0.1, 0]);
      rig.handL.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 4), LP(0x4a3a2c)));
    } else if (kind === "monk") {
      prop.add(new THREE.CylinderGeometry(0.045, 0.045, 2, 6), 0x5a4228, [0, 0.48, 0]);
      for (const y of [-0.42, 1.38]) prop.add(new THREE.CylinderGeometry(0.052, 0.052, 0.1, 6), gold, [0, y, 0]);
    } else {
      const long = kind === "judge", length = long ? 1.95 : heavy ? 1.38 : 1.06;
      prop.add(new THREE.CylinderGeometry(0.047, 0.042, length, 5), 0x65432e, [0, length * 0.23, 0]);
      prop.add(bladeGeometry({ length: length * 0.57, halfWidth: heavy ? 0.106 : 0.075, thickness: 0.04 }),
        0xc6ccd2, [0, length * 0.46, 0]);
      prop.add(new THREE.BoxGeometry(0.25, 0.054, 0.09), gold, [0, length * 0.46, 0]);
      if (heavy) for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.14, 0.23, 4), 0x5a545c, [s * 0.32, 1.42, 0]);
    }
    rig.handR.add(new THREE.Mesh(prop.build().rotateX(Math.PI / 2), mat));
  }
  rig.body.add(new THREE.Mesh(b.build().translate(0, -rig.waist, 0), mat));
  rig.skirt.add(new THREE.Mesh(lower.build(), mat));
  return rig;
}

export interface BossRig extends EnemyRig {
  glow: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  crest: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  eyes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

export function createBoss(variant: "judge" | "zen" = "judge"): BossRig {
  const rig = enemyRig(1.29, 2.044, 0.81, 1, 0.144);
  const { root, body, waist } = rig;
  const zen = variant === "zen";
  const gold = 0xffc56a, iron = 0x273047, red = 0xc83130, black = 0x1c1427;
  const robe = zen ? 0x653150 : 0x34243b;
  const trim = zen ? 0xef8030 : red;
  const b = new GeoBuilder(), wheel = new GeoBuilder(), face = new GeoBuilder();
  const steel = LPVertex({ roughness: 0.54, metalness: 0.24 });
  const lower = new GeoBuilder();
  lower.add(new THREE.CylinderGeometry(0.49, 0.92, 1.21, 10), robe, [0, 0.78, 0]);
  lower.add(new THREE.CylinderGeometry(0.906, 0.94, 0.085, 10), gold, [0, 0.193, 0]);
  b.add(new THREE.CylinderGeometry(0.7, 0.478, 0.94, 8), zen ? 0xb46c3f : iron, [0, 1.78, 0]);
  b.add(new THREE.CylinderGeometry(0.553, 0.597, 0.22, 10), black, [0, 1.29, 0]);
  b.add(new THREE.OctahedronGeometry(0.19), gold, [0, 1.27, 0.565]);
  for (const s of [-1, 1]) {
    const leg = new GeoBuilder();
    leg.add(new THREE.BoxGeometry(0.38, 0.24, 0.53), black, [s * 0.41, 0.12, 0.14]);
    leg.add(new THREE.BoxGeometry(0.31, 0.54, 0.31), black, [s * 0.41, 0.39, 0]);
    (s > 0 ? rig.legR : rig.legL).add(new THREE.Mesh(leg.build(), steel));
    lower.add(new THREE.BoxGeometry(0.26, 1.04, 0.088), trim, [s * 0.237, 0.778, 0.694], [-0.34, 0, s * 0.19]);
    b.add(new THREE.BoxGeometry(0.23, 1.02, 0.115), trim, [s * 0.215, 1.834, 0.54], [0.19, 0, -s * 0.51]);
    b.add(new THREE.BoxGeometry(0.052, 1, 0.13), gold, [s * 0.304, 1.834, 0.515], [0.19, 0, -s * 0.51]);
    const arm = new GeoBuilder();
    arm.add(new THREE.CylinderGeometry(0.21, 0.255, 0.84, 7), robe, [0, -0.48, 0]);
    arm.add(new THREE.IcosahedronGeometry(0.226), zen ? 0xc88d65 : iron, [0, -1, 0]);
    for (const h of [-0.86, -0.68]) arm.add(new THREE.CylinderGeometry(0.26, 0.27, 0.073, 7), gold, [0, h, 0]);
    if (!zen) {
      for (let i = 0; i < 3; i++) {
        b.add(new THREE.CylinderGeometry(0.216, 0.414, 0.23, 6), i === 1 ? 0xb04430 : iron,
          [s * (0.708 + 0.064 * i), 2.22 - i * 0.157, 0], [0, 0, -s * 0.5]);
      }
      b.add(new THREE.ConeGeometry(0.157, 0.71, 5), gold, [s * 1.012, 2.395, 0], [0, 0, -s * 0.89]);
      b.add(new THREE.BoxGeometry(0.7, 2.18, 0.094), red, [s * 0.6, 1.394, -0.81], [0.47, 0, s * 0.345]);
      if (s > 0) {
        const prop = new GeoBuilder();
        prop.add(new THREE.CylinderGeometry(0.066, 0.066, 0.94, 6), black, [0, -1, 0.06], [Math.PI / 2, 0, 0]);
        prop.add(new THREE.BoxGeometry(0.79, 0.19, 0.116), gold, [0, -1, 0.4]);
        prop.add(bladeGeometry({length: 2.16, halfWidth: 0.31, thickness: 0.11, curve:t=>t*t*0.4}), 0xa8bad0,
          [0, -1, 0.43], [Math.PI/2, 0, 0]);
        prop.add(new THREE.ConeGeometry(0.104, 1.68, 4), red, [0.035, -1.11, 1.29], [Math.PI/2, 0.1, 0]);
        rig.handR.add(new THREE.Mesh(prop.build().translate(0, 1, 0), steel));
      }
    } else {
      b.add(new THREE.IcosahedronGeometry(0.319), trim, [s * 0.615, 2.114, 0]);
    }
    (s > 0 ? rig.armR : rig.armL).add(new THREE.Mesh(arm.build(), steel));
    face.add(new THREE.BoxGeometry(0.166, 0.043, 0.068), 0xffffff, [s * 0.148, 2.59, 0.342], [0, 0, s * 0.225]);
  }
  b.add(new THREE.IcosahedronGeometry(0.377, 1), zen ? 0xd49563 : black, [0, 2.57, 0]);
  if (zen) {
    // 枯荣：法相背轮、十二瓣莲火和念珠。
    for (let i = -6; i <= 6; i++) {
      const a = i * 0.236;
      b.add(new THREE.IcosahedronGeometry(0.117), i % 3 ? 0x41172b : gold,
        [Math.sin(a) * 0.625, 2.358 - Math.cos(a) * 0.58, Math.cos(a) * 0.688]);
    }
    b.add(new THREE.ConeGeometry(0.223, 0.64, 6), 0xf7e4c6, [0, 2.043, 0.483], [-2.57, 0, 0]);
    for (const s of [-1, 1]) {
      b.add(new THREE.ConeGeometry(0.087, 0.376, 4), 0xffeacb, [s * 0.246, 2.69, 0.308], [0, 0, -s * 1.34]);
      b.add(new THREE.TorusGeometry(0.117, 0.036, 4, 10), gold, [s * 0.38, 2.404, 0.06]);
    }
    face.add(new THREE.OctahedronGeometry(0.065), 0xffffff, [0, 2.756, 0.315]);
    for (const r of [0.875, 1.033]) wheel.add(new THREE.TorusGeometry(r, 0.034, 4, 36), gold);
    for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12;
      wheel.add(new THREE.OctahedronGeometry(0.19), i % 2 ? gold : 0xff8735, [1.218 * Math.sin(a), 1.218 * Math.cos(a), 0],
        [0, 0, -a], [0.86, i % 2 ? 1.62 : 2.21, 0.37]);
    }
  } else {
    // 黑风：鬼面、金角和高挑的两束赤缨。
    b.add(new THREE.CylinderGeometry(0.26, 0.48, 0.4, 8), iron, [0, 2.89, -0.026]);
    b.add(new THREE.CylinderGeometry(0.49, 0.49, 0.072, 8), gold, [0, 2.72, 0]);
    b.add(new THREE.OctahedronGeometry(0.159), red, [0, 2.811, 0.41]);
    for (const s of [-1, 1]) {
      wheel.add(bladeGeometry({length: 0.89, halfWidth: 0.15, thickness: 0.103, curve:t=>s*(0.66*t-0.4*t*t), tipStart:0.12}),
        gold, [s * 0.29, 0, 0], [0, 0, -s * 0.31]);
      wheel.add(new THREE.ConeGeometry(0.135, 1.11, 5), red, [s * 0.17, 0.532, -0.51], [-0.84, 0, -s * 0.25]);
      b.add(new THREE.OctahedronGeometry(0.145), 0x778999, [s * 0.183, 2.405, 0.257]);
      b.add(new THREE.ConeGeometry(0.06, 0.225, 4), gold, [s * 0.128, 2.33, 0.355], [Math.PI, 0, 0]);
    }
  }
  const crest = new THREE.Mesh(wheel.build(), LPVertex({metalness: 0.36}));
  crest.position.set(0, zen ? 2.426 : 2.8, zen ? -0.57 : 0.096);
  const eyes = new THREE.Mesh(face.build(), new THREE.MeshBasicMaterial({color: zen ? 0xffb335 : 0xff4025}));
  eyes.material.color.multiplyScalar(4);
  crest.position.y -= waist;
  eyes.position.y = -waist;
  rig.skirt.add(new THREE.Mesh(lower.build(), steel));
  body.add(new THREE.Mesh(b.build().translate(0, -waist, 0), steel), crest, eyes);
  const glow = new THREE.Mesh(
    new THREE.RingGeometry(1.0, 1.4, 32),
    new THREE.MeshBasicMaterial({ color: 0xff4a2a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.08;
  root.add(glow);

  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  root.scale.setScalar(1.3);
  glow.castShadow = false;
  return { ...rig, glow, crest, eyes };
}

/* =======================================================================
 *  五、投射物 / 特效几何
 * ===================================================================== */

export function createArrowGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.022, 0.022, 0.9, 4), 0x9a7a52, [0, 0, 0], [Math.PI / 2, 0, 0]);
  b.add(new THREE.ConeGeometry(0.055, 0.2, 4), 0xcfd6dd, [0, 0, 0.5], [Math.PI / 2, 0, 0]);
  b.add(new THREE.ConeGeometry(0.075, 0.18, 4), 0xe8e2d2, [0, 0, -0.4], [-Math.PI / 2, 0, 0]);
  return b.build();
}

export function createShurikenGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    b.add(new THREE.ConeGeometry(0.084, 0.24, 4), i % 2 ? 0x8adfff : 0xe1fbff,
      [Math.sin(a) * 0.154, 0, Math.cos(a) * 0.154], [Math.PI / 2, 0, -a + 0.42], [1, 1, 0.32]);
  }
  b.add(new THREE.TorusGeometry(0.084, 0.03, 4, 12), 0xffbd60, [0, 0, 0], [Math.PI / 2, 0, 0]);
  b.add(new THREE.OctahedronGeometry(0.057), 0x27bbff);
  return b.build();
}

export function createClawHeadGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.OctahedronGeometry(0.216), 0xd32146);
  b.add(new THREE.TorusGeometry(0.182, 0.032, 4, 10), 0xf5ae57, [0, 0, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5;
    const hook = bladeGeometry({length: 0.46, halfWidth: 0.08, thickness: 0.05, segments: 7,
      curve: t => 0.165 * Math.sin(t * Math.PI) - 0.09 * t, tipStart: 0.48});
    hook.rotateX(Math.PI).rotateY(a);
    b.add(hook, 0xd6eaff, [Math.cos(a) * 0.15, 0.12, -Math.sin(a) * 0.15]);
  }
  return b.build();
}

/** 掉落物光柱（单位高，顶部渐隐，实例化时缩放） */
export function createPillarGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.17, 0.3, 1, 10, 3, true);
  g.translate(0, 0.5, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const k = Math.pow(Math.max(0, 1 - y), 1.7) * (0.7 + 0.3 * Math.sin(y * 24));
    colors[i * 3] = k;
    colors[i * 3 + 1] = k;
    colors[i * 3 + 2] = k;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

export function createGemGeometry(): THREE.BufferGeometry {
  const g = new THREE.OctahedronGeometry(0.16, 0);
  g.translate(0, 0.34, 0);
  return g;
}
