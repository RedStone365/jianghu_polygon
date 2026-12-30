import * as THREE from "three";
import { GeoBuilder, LP, LPVertex } from "./meshFactory";
import { WuxiaCharacterBuilder, type HeroRig, type Palette } from "./WuxiaCharacterBuilder";
import { C } from "./palette";
import { clamp, rand, smoothstep, TAU, terrainHeight } from "./mathx";
import { applyWindSoft } from "./world";

/* =====================================================================
 *  3D 值噪声（用于岩石 / 地表扰动）
 * ===================================================================== */
function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
const fade = (t: number) => t * t * (3 - 2 * t);

export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c000 = hash3(xi, yi, zi), c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1), c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);
  return (
    lerp(
      lerp(lerp(c000, c100, u), lerp(c010, c110, u), v),
      lerp(lerp(c001, c101, u), lerp(c011, c111, u), v),
      w
    ) * 2 - 1
  );
}

export function fbm3(x: number, y: number, z: number, oct = 3): number {
  let sum = 0, amp = 0.55, f = 1;
  for (let i = 0; i < oct; i++) {
    sum += noise3(x * f, y * f, z * f) * amp;
    f *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

/* =====================================================================
 *  岩石（细分二十面体 + 噪声扰动 + 顶点色苔藓）
 * ===================================================================== */
const ROCK_TOP = new THREE.Color(0x9aa0a0);
const ROCK_MID = new THREE.Color(0x7c807c);
const ROCK_LOW = new THREE.Color(0x4b4638);
const ROCK_MOSS = new THREE.Color(0x5d7548);

export function createDetailedRock(seed = 0): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = fbm3(x * 1.7 + seed, y * 1.7 + seed * 0.7, z * 1.7, 3);
    const r = 1 + n * 0.42;
    x *= r * (1.12 + n * 0.12);
    y *= r * 0.78;
    z *= r * 0.95;
    // 压平底部
    if (y < -0.22) y = -0.22 - (y + 0.22) * 0.18;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();

  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = clamp((y + 0.22) / 1.05, 0, 1);
    c.copy(ROCK_LOW).lerp(ROCK_MID, smoothstep(0, 0.55, t)).lerp(ROCK_TOP, smoothstep(0.5, 1, t));
    // 底部 25% 混苔藓
    if (t < 0.3) {
      const moss = (noise3(pos.getX(i) * 3.1, pos.getY(i) * 3.1, pos.getZ(i) * 3.1) * 0.5 + 0.5);
      c.lerp(ROCK_MOSS, (1 - t / 0.3) * 0.55 * moss);
    }
    // 细微色差
    const tint = 0.94 + (noise3(pos.getX(i) * 6, pos.getY(i) * 6, pos.getZ(i) * 6) * 0.5 + 0.5) * 0.12;
    colors[i * 3] = c.r * tint;
    colors[i * 3 + 1] = c.g * tint;
    colors[i * 3 + 2] = c.b * tint;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** 主石 + 2~4 块半埋碎石 */
export function createRockCluster(seed = 0): THREE.Group {
  const g = new THREE.Group();
  const main = new THREE.Mesh(createDetailedRock(seed), LPVertex({ roughness: 0.96 }));
  const s = rand(0.85, 1.7);
  main.scale.set(s * rand(0.9, 1.2), s * rand(0.7, 1.05), s * rand(0.9, 1.2));
  main.position.y = s * 0.34;
  main.rotation.y = rand(0, TAU);
  main.castShadow = main.receiveShadow = true;
  g.add(main);

  const n = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), d = s * rand(0.9, 1.7);
    const m = new THREE.Mesh(createDetailedRock(seed + i * 3.3 + 1), LPVertex({ roughness: 0.97 }));
    const ms = s * rand(0.22, 0.45);
    m.scale.setScalar(ms);
    m.position.set(Math.cos(a) * d, ms * rand(0.1, 0.3), Math.sin(a) * d);
    m.rotation.set(rand(-0.3, 0.3), rand(0, TAU), rand(-0.25, 0.25));
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

/* =====================================================================
 *  中式屋顶（凹曲屋面 + 翼角上翘）
 * ===================================================================== */
/** 村屋与城楼共用的双坡瓦顶，整座合批后统一抬升两端翼角。 */
export function gableRoof(
  g: THREE.Group, x: number, y: number, z: number, w: number, d: number, rise: number, tile = 0x374b5b
) {
  const b = new GeoBuilder();
  const gold = 0xd79951, ridge = 0x263746, wood = 0x782e26;
  const half = d / 2, slope = Math.hypot(half, rise), angle = Math.atan2(rise, half);
  const n = Math.max(6, Math.round(w / 0.34));
  for (const s of [-1, 1]) {
    const rz = s * half;
    b.add(new THREE.BoxGeometry(w, 0.15, slope, n), tile, [0, rise / 2, rz / 2], [s * angle, 0, 0]);
    b.add(new THREE.BoxGeometry(w, 0.23, 0.2, n), wood, [0, -0.12, rz]);
    b.add(new THREE.BoxGeometry(w, 0.047, 0.23, n), gold, [0, -0.03, rz]);
    for (let i = 0; i < n; i++) {
      const px = w * ((i + 0.5) / n - 0.5);
      b.add(new THREE.BoxGeometry(0.12, 0.08, slope), ridge, [px, rise / 2 + 0.09, rz / 2], [s * angle, 0, 0]);
      b.add(new THREE.CylinderGeometry(0.076, 0.076, 0.13, 6), i % 3 ? tile : gold,
        [px, 0.08, rz], [Math.PI / 2, 0, 0]);
    }
    for (const side of [-1, 1]) {
      const px = side * w / 2;
      b.add(new THREE.BoxGeometry(0.2, 0.19, slope), ridge, [px, rise / 2 + 0.1, rz / 2], [s * angle, 0, 0]);
      b.add(new THREE.ConeGeometry(0.14, 0.64, 5), gold, [px, 0.27, rz], [s * 0.5, 0, -side * 0.65]);
      // 挂穗的朱色宫灯
      const lx = px - side * 0.66;
      b.add(new THREE.CylinderGeometry(0.025, 0.025, 1.14, 5), gold, [lx, -0.73, rz]);
      b.add(new THREE.SphereGeometry(0.267, 8, 5), 0xe43526, [lx, -0.71, rz], [0, 0, 0], [1, 1.32, 1]);
      for (const h of [-0.4, -1.02]) b.add(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 8), gold, [lx, h, rz]);
      b.add(new THREE.ConeGeometry(0.08, 0.32, 5), 0xd52020, [lx, -1.23, rz]);
    }
  }
  b.add(new THREE.BoxGeometry(w + 0.12, 0.25, 0.32, n), ridge, [0, rise + 0.12, 0]);
  b.add(new THREE.BoxGeometry(w + 0.18, 0.06, 0.34, n), gold, [0, rise + 0.22, 0]);
  for (const s of [-1, 1]) {
    b.add(new THREE.ConeGeometry(0.23, 0.84, 5), gold, [s * w / 2, rise + 0.48, 0], [0, 0, -s * 0.6]);
  }
  const geo = b.build();
  const v = geo.attributes.position;
  for (let i = 0; i < v.count; i++) {
    const t = Math.min(1, Math.abs(v.getX(i)) * 2 / w);
    v.setY(i, v.getY(i) + t ** 6 * (0.22 + 0.24 * Math.abs(v.getZ(i)) / half));
  }
  geo.computeVertexNormals();
  const roof = new THREE.Mesh(geo, LPVertex());
  roof.position.set(x, y, z);
  roof.receiveShadow = roof.castShadow = true;
  g.add(roof);
}

export function chineseRoof(
  sides: number, radius: number, height: number, eaveY: number, upturn = 0.6
): THREE.BufferGeometry {
  const arcs = sides * 3;
  const rings = 7;
  const pos: number[] = [];
  const idx: number[] = [];
  const step = TAU / sides;

  for (let i = 0; i <= arcs; i++) {
    const a = (i / arcs) * TAU;
    // 到最近屋角的角距（0=角，1=檐中）
    const k = Math.round(a / step);
    const distCorner = Math.min(1, Math.abs(a - k * step) / (step * 0.5));
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const r = radius * Math.pow(t, 0.92);
      const sag = height * (1 - Math.pow(t, 1.65));
      const lift = upturn * Math.pow(t, 3.6) * Math.pow(1 - distCorner, 1.1);
      pos.push(Math.cos(a) * r, eaveY + sag + lift, Math.sin(a) * r);
    }
  }
  const row = rings + 1;
  for (let i = 0; i < arcs; i++) {
    for (let j = 0; j < rings; j++) {
      const a = i * row + j;
      const b = a + row;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 攒尖顶 + 垂脊 + 宝顶 */
export function createRoof(
  sides: number, radius: number, height: number, eaveY: number, color = 0x333b44
): THREE.Group {
  const g = new THREE.Group();
  const tileMat = LP(color, { roughness: 0.68, metalness: 0.14, side: THREE.DoubleSide });
  const roof = new THREE.Mesh(chineseRoof(sides, radius, height, eaveY, 0.62), tileMat);
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  // 檐口一圈
  const eave = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.995, 0.075, 3, sides * 4),
    LP(color, { roughness: 0.6, metalness: 0.2 })
  );
  eave.rotation.x = Math.PI / 2;
  eave.position.y = eaveY + 0.02;
  eave.castShadow = true;
  g.add(eave);

  // 垂脊
  const ridgeMat = LP(0x262b31, { roughness: 0.7 });
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * TAU;
    const pts: THREE.Vector3[] = [];
    for (let j = 0; j <= 5; j++) {
      const t = j / 5;
      const r = radius * Math.pow(t, 0.92);
      const sag = height * (1 - Math.pow(t, 1.65));
      pts.push(new THREE.Vector3(Math.cos(a) * r, eaveY + sag + 0.62 * Math.pow(t, 3.6), Math.sin(a) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.TubeGeometry(curve, 6, 0.055, 4, false);
    const m = new THREE.Mesh(tube, ridgeMat);
    m.castShadow = true;
    g.add(m);
    // 翼角翘头
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.34, 4), ridgeMat);
    const end = pts[pts.length - 1];
    tip.position.set(end.x * 1.04, end.y + 0.16, end.z * 1.04);
    tip.rotation.set(Math.cos(a) * 0.5, -a, Math.sin(a) * 0.5);
    tip.castShadow = true;
    g.add(tip);
  }

  // 宝顶
  const finial = new THREE.Group();
  finial.position.y = eaveY + height;
  const gold = new THREE.MeshStandardMaterial({ color: C.gold, flatShading: true, metalness: 0.65, roughness: 0.32, emissive: 0x2a1e06 });
  const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), gold);
  const b2 = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.42, 8), gold);
  b2.position.y = 0.3;
  const b3 = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.16, 8), gold);
  b3.position.y = -0.18;
  finial.add(b1, b2, b3);
  finial.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  g.add(finial);
  return g;
}

/* =====================================================================
 *  精致六角凉亭
 * ===================================================================== */
export interface LanternRef {
  pivot: THREE.Object3D;
  light: THREE.PointLight;
  phase: number;
}

export function createDetailedPavilion(lanterns: LanternRef[]): THREE.Group {
  const g = new THREE.Group();
  const stone = LP(0x9b988b, { roughness: 0.96 });
  const stoneDark = LP(0x7d7a6e, { roughness: 0.97 });
  const wood = LP(0x8f3f3c, { roughness: 0.72 });
  const woodDark = LP(0x5c2a28, { roughness: 0.8 });

  // 须弥座：两层
  const base1 = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.85, 0.34, 6), stoneDark);
  base1.position.y = 0.17;
  const base2 = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.45, 0.28, 6), stone);
  base2.position.y = 0.46;
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.0, 0.14, 6), LP(0xa6a294));
  floor.position.y = 0.65;
  g.add(base1, base2, floor);

  // 台阶
  for (let i = 0; i < 3; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(2.2 - i * 0.1, 0.17, 0.7), stone);
    st.position.set(0, 0.09 + i * 0.17, 3.3 - i * 0.62);
    g.add(st);
  }

  // 柱础（车削）+ 朱柱
  const plinthProfile = [
    new THREE.Vector2(0.0, 0),
    new THREE.Vector2(0.3, 0),
    new THREE.Vector2(0.3, 0.08),
    new THREE.Vector2(0.22, 0.12),
    new THREE.Vector2(0.26, 0.22),
    new THREE.Vector2(0.2, 0.28),
    new THREE.Vector2(0.0, 0.28),
  ];
  const plinthGeo = new THREE.LatheGeometry(plinthProfile, 8);
  const pillars: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + Math.PI / 6;
    const x = Math.cos(a) * 2.45, z = Math.sin(a) * 2.45;
    pillars.push(new THREE.Vector3(x, 0, z));
    const plinth = new THREE.Mesh(plinthGeo, stone);
    plinth.position.set(x, 0.7, z);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 2.9, 8), wood);
    col.position.set(x, 2.3, z);
    g.add(plinth, col);
  }

  // 美人靠（栏杆 + 回纹格）
  for (let i = 0; i < 6; i++) {
    const a = pillars[i], b = pillars[(i + 1) % 6];
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const ang = Math.atan2(dir.x, dir.z);
    for (const [y, h] of [[1.55, 0.07], [0.95, 0.05]] as const) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, h, len * 0.94), woodDark);
      rail.position.set(mid.x, y, mid.z);
      rail.rotation.y = ang;
      g.add(rail);
    }
    // 回纹竖棂
    const n = 4;
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1);
      const p = a.clone().lerp(b, t);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.62, 0.045), woodDark);
      bar.position.set(p.x, 1.25, p.z);
      g.add(bar);
    }
  }

  // 屋顶
  const roof = createRoof(6, 3.55, 1.85, 3.86);
  roof.position.y = 0.7;
  g.add(roof);

  // 檐下宫灯（对角两盏）
  for (const i of [0, 3]) {
    const a = (i / 6) * TAU + Math.PI / 6;
    const pivot = new THREE.Group();
    pivot.position.set(Math.cos(a) * 2.2, 4.0, Math.sin(a) * 2.2);
    g.add(pivot);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), LP(0x2b2b2b));
    cord.position.y = -0.25;
    pivot.add(cord);
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.26, 0.5, 8),
      new THREE.MeshStandardMaterial({ color: 0xffd7a0, emissive: 0xffa938, emissiveIntensity: 1.9, flatShading: true })
    );
    body.position.y = -0.72;
    pivot.add(body);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.18, 8), LP(0x3a2a1c));
    cap.position.y = -0.44;
    pivot.add(cap);
    const tassel = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.24, 4), LP(C.cinnabar));
    tassel.position.y = -1.06;
    tassel.rotation.x = Math.PI;
    pivot.add(tassel);

    const light = new THREE.PointLight(0xffb45a, 14, 12, 2);
    light.position.set(0, -0.7, 0);
    pivot.add(light);
    lanterns.push({ pivot, light, phase: rand(0, TAU) });
  }

  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
  });
  return g;
}

/* =====================================================================
 *  村落建筑：铁匠铺 / 民居
 * ===================================================================== */
export interface ForgeRefs {
  fire: THREE.Mesh[];
  light: THREE.PointLight;
}

export function createForge(refs: ForgeRefs): THREE.Group {
  const g = new THREE.Group();
  const wood = LP(0x6b503a, { roughness: 0.88 });
  const woodDark = LP(0x463326, { roughness: 0.9 });
  const brick = LP(0x8a4b3c, { roughness: 0.95 });
  const stone = LP(0x8b8779, { roughness: 0.96 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x6f767e, flatShading: true, metalness: 0.85, roughness: 0.35 });

  // 台基
  const base = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.3, 6.4), stone);
  base.position.y = 0.15;
  g.add(base);

  // 后墙 + 侧墙（半开放）
  const back = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.6, 0.3), woodDark);
  back.position.set(0, 1.6, -3.05);
  const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.6, 3.0), woodDark);
  sideL.position.set(-3.5, 1.6, -1.5);
  const sideR = sideL.clone();
  sideR.position.x = 3.5;
  g.add(back, sideL, sideR);

  // 立柱 + 横梁
  for (const [x, z] of [[-3.5, 3.0], [3.5, 3.0], [-3.5, -3.0], [3.5, -3.0]] as const) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 3.1, 6), wood);
    post.position.set(x, 1.7, z);
    g.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.24, 0.24), wood);
  beam.position.set(0, 3.2, 3.0);
  g.add(beam);

  // 屋顶（两坡）
  const roofGeo = new THREE.BoxGeometry(7.8, 0.16, 3.6);
  for (const s of [-1, 1]) {
    const r = new THREE.Mesh(roofGeo, LP(0x2f363d, { roughness: 0.7 }));
    r.position.set(0, 3.9 + 0.35, s * 1.55);
    r.rotation.x = s * 0.38;
    g.add(r);
  }
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(7.9, 0.2, 0.3), LP(0x23292f));
  ridge.position.set(0, 4.32, 0);
  g.add(ridge);

  // 锻炉
  const furnace = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.5, 1.5), brick);
  furnace.position.set(-1.6, 1.05, -1.9);
  g.add(furnace);
  const mouth = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.75, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x2a1208, emissive: 0xff5a12, emissiveIntensity: 2.2, flatShading: true })
  );
  mouth.position.set(-1.6, 0.95, -1.12);
  g.add(mouth);
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 2.2, 6), brick);
  chimney.position.set(-1.6, 2.9, -2.1);
  g.add(chimney);
  refs.fire.push(mouth);

  const fireLight = new THREE.PointLight(0xff7a2a, 16, 10, 2);
  fireLight.position.set(-1.6, 1.3, -0.6);
  g.add(fireLight);
  refs.light = fireLight;

  // 铁砧
  const anvilGroup = new THREE.Group();
  anvilGroup.position.set(1.4, 0.3, -0.6);
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.55, 7), woodDark);
  stump.position.y = 0.27;
  const anvil = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.26, 0.42), metal);
  anvil.position.y = 0.68;
  const horn = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.5, 4), metal);
  horn.position.set(0.62, 0.68, 0);
  horn.rotation.z = -Math.PI / 2;
  const anvilBase = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.34), metal);
  anvilBase.position.y = 0.5;
  anvilGroup.add(stump, anvil, horn, anvilBase);
  g.add(anvilGroup);

  // 武器架
  const rack = new THREE.Group();
  rack.position.set(2.4, 0.3, -2.6);
  rack.rotation.y = -0.2;
  for (const x of [-0.8, 0.8]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.7, 5), wood);
    p.position.set(x, 0.85, 0);
    rack.add(p);
  }
  for (const y of [0.7, 1.5]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.1), woodDark);
    bar.position.y = y;
    rack.add(bar);
  }
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.15, 0.02), new THREE.MeshStandardMaterial({
      color: 0xb9c0c8, flatShading: true, metalness: 0.7, roughness: 0.3,
    }));
    blade.position.set(-0.55 + i * 0.55, 1.0, 0.04);
    blade.rotation.z = rand(-0.06, 0.06);
    rack.add(blade);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.06), metal);
    guard.position.set(-0.55 + i * 0.55, 0.45, 0.04);
    rack.add(guard);
  }
  g.add(rack);

  // 淬火水桶
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 0.72, 8), woodDark);
  barrel.position.set(0.6, 0.66, 1.5);
  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.4, 0.04, 8),
    new THREE.MeshStandardMaterial({ color: 0x2c4a52, metalness: 0.3, roughness: 0.25 })
  );
  water.position.set(0.6, 1.0, 1.5);
  g.add(barrel, water);

  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
  });
  return g;
}

export function createHouse(variant = 0): THREE.Group {
  const g = new THREE.Group();
  const stone = LP(0x8f8c7f, { roughness: 0.96 });
  const wall = LP(variant === 0 ? 0xe6e0d0 : 0xd9d2c0, { roughness: 0.94 });
  const wood = LP(0x5b4432, { roughness: 0.88 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.5, 5.2), stone);
  base.position.y = 0.25;
  const body = new THREE.Mesh(new THREE.BoxGeometry(6.0, 2.6, 4.8), wall);
  body.position.y = 1.8;
  g.add(base, body);

  // 木构梁柱
  for (const [x, z] of [[-2.9, 2.3], [2.9, 2.3], [-2.9, -2.3], [2.9, -2.3]] as const) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.6, 0.22), wood);
    post.position.set(x, 1.8, z);
    g.add(post);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.2, 0.2), wood);
  lintel.position.set(0, 3.05, 2.35);
  g.add(lintel);

  // 屋顶
  const roof = createRoof(4, 4.15, 1.4, 3.05, 0x2c3238);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.0, 1, 0.78);
  g.add(roof);

  // 门
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.9, 0.12), LP(0x3d2c1f));
  door.position.set(0, 1.35, 2.44);
  g.add(door);
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.05), wood);
    bar.position.set(0, 0.65 + i * 0.36, 2.5);
    g.add(bar);
  }

  // 窗棂
  for (const x of [-2.0, 2.0]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.0, 0.1), wood);
    frame.position.set(x, 1.9, 2.44);
    g.add(frame);
    for (let i = 0; i < 3; i++) {
      const vb = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 0.06), LP(0xded6c2));
      vb.position.set(x - 0.35 + i * 0.35, 1.9, 2.5);
      g.add(vb);
      const hb = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.04, 0.06), LP(0xded6c2));
      hb.position.set(x, 1.6 + i * 0.3, 2.5);
      g.add(hb);
    }
  }

  // 门口石磨
  const mill = new THREE.Group();
  mill.position.set(3.6, 0, 2.6);
  const mBase = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.75, 0.18, 10), stone);
  mBase.position.y = 0.09;
  const mTop = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.22, 10), LP(0x9d9a8b));
  mTop.position.y = 0.3;
  mill.add(mBase, mTop);
  g.add(mill);

  // 木栅栏
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 1.0, 4), wood);
    p.position.set(-4.2 + i * 0.42, 0.5, 3.2);
    g.add(p);
  }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.07, 0.07), wood);
  rail.position.set(-3.35, 0.82, 3.2);
  g.add(rail);

  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
  });
  return g;
}

/* =====================================================================
 *  NPC / 传送光圈 / 路碑
 * ===================================================================== */
const ELDER_PALETTE: Palette = {
  name: "青溪村长",
  outer: 0xd6cfbc, inner: 0xf2eee0, trim: 0x7c8f6a, sash: 0x6f7f52,
  pants: 0x4a4a44, hat: 0xc9bb9a, skin: 0xd7b08d, hair: 0xd6d0c2,
  metal: 0xb0b6bc, jade: 0x7fa88f, leather: 0x8a7350,
};

const SMITH_PALETTE: Palette = {
  name: "青溪铁匠",
  outer: 0x4a3a2e, inner: 0x8a7a62, trim: 0x9a6a3a, sash: 0x8f2f37,
  pants: 0x2b2622, hat: 0x6b5038, skin: 0xcb9b76, hair: 0x211a15,
  metal: 0x9aa2aa, jade: 0x8fa87f, leather: 0x7a5236,
};

export interface NpcRef {
  root: THREE.Group;
  rig: HeroRig;
}

/** NPC：复用侠客构建器（四肢 / 呼吸 / 飘动全都有），再挂身份道具 */
export type NpcKind =
  | "elder" | "smith" | "master" | "peddler" | "innkeeper"
  | "escort" | "sage" | "doctor" | "coach" | "carter" | "groom" | "recruiter";

interface NpcLook {
  palette: Palette;
  hat: "douli" | "guan" | "none";
  beard?: boolean;
  apron?: boolean;
  prop?: "staff" | "hammer" | "carry" | "abacus" | "blade" | "scroll" | "medicine" | "baton" | "whip";
}

const P = (o: Partial<Palette> & { name: string }): Palette => ({
  outer: 0x4a4a44, inner: 0xe8e2d2, trim: 0x8a8a7a, sash: 0x8f2f37,
  pants: 0x2b2b2b, hat: 0xc4a86e, skin: 0xd9b28f, hair: 0x1d1a18,
  metal: 0x9aa2aa, jade: 0x7fa88f, leather: 0x6b4a32, ...o,
});

const NPC_LOOKS: Record<NpcKind, NpcLook> = {
  elder: { palette: ELDER_PALETTE, hat: "guan", beard: true, prop: "staff" },
  smith: { palette: SMITH_PALETTE, hat: "none", apron: true, prop: "hammer" },
  master: {
    palette: P({ name: "神匠", outer: 0x5a4a38, inner: 0xa89578, trim: 0xc08a3e, sash: 0x7a3a2e, hat: 0x8a6a44, hair: 0x2a231c }),
    hat: "guan", beard: true, apron: true, prop: "hammer",
  },
  peddler: {
    palette: P({ name: "货郎", outer: 0x6b7a5a, inner: 0xd8d0b8, trim: 0xa8763e, sash: 0xb4572f, hat: 0xc9b07a }),
    hat: "douli", prop: "carry",
  },
  innkeeper: {
    palette: P({ name: "掌柜", outer: 0x7a4a3a, inner: 0xf0e2c8, trim: 0xd8a657, sash: 0xc9863c, hat: 0x6b4a32 }),
    hat: "guan", prop: "abacus",
  },
  escort: {
    palette: P({ name: "总镖头", outer: 0x2e3a48, inner: 0xc9d3d8, trim: 0x8f9aa8, sash: 0x8f2f37, hat: 0x2b3339, hair: 0x14110f }),
    hat: "none", beard: true, prop: "blade",
  },
  sage: {
    palette: P({ name: "隐士", outer: 0xe8e2d2, inner: 0xc9d3d8, trim: 0x789262, sash: 0x789262, hat: 0xd8c79e, hair: 0xd6d0c2 }),
    hat: "guan", beard: true, prop: "scroll",
  },
  doctor: {
    palette: P({ name: "郎中", outer: 0xd8d0c0, inner: 0xf7f2e6, trim: 0x6f9f7f, sash: 0x4a7a5a, hat: 0x8a7a5a }),
    hat: "guan", beard: true, prop: "medicine",
  },
  coach: {
    palette: P({ name: "教头", outer: 0x3a3a32, inner: 0xd8c8a8, trim: 0xb4572f, sash: 0xb4572f, hat: 0x3b352d }),
    hat: "none", beard: true, prop: "baton",
  },
  carter: {
    palette: P({ name: "车夫", outer: 0x6a5a42, inner: 0xc8bda0, trim: 0x8a6a44, sash: 0x7a5a3a, hat: 0xb89a62 }),
    hat: "douli", prop: "whip",
  },
  recruiter: {
    // 门派接引人：青蓝长衫 + 儒巾长须 + 名册卷轴
    palette: P({
      name: "接引人", outer: 0x3a506a, inner: 0xe8e2d2, trim: 0xd8a657,
      sash: 0x8f2f37, pants: 0x2b3038, hat: 0x2e4258, skin: 0xd9b28f, hair: 0x2a2622,
    }),
    hat: "guan", beard: true, prop: "scroll",
  },
  groom: {
    // 驿站马夫：褐灰粗布短打 + 束腰 + 草帽 + 汗巾 + 马鞭
    palette: P({
      name: "马夫", outer: 0x6d5a44, inner: 0x9aa6a4, trim: 0x8a7a62,
      sash: 0x4a5a62, pants: 0x5a5044, hat: 0xd2b878, skin: 0xc98f62, hair: 0x1a1512,
      metal: 0x9aa2aa, jade: 0x7fa88f, leather: 0x6a4a32,
    }),
    hat: "douli", prop: "whip",
  },
};

function buildNpcProp(kind?: string): THREE.Group | null {
  if (!kind) return null;
  const g = new THREE.Group();
  const wood = LP(0x6b4a2e, { roughness: 0.95 });
  const shade = (o: THREE.Object3D) => o.traverse((x) => {
    const m = x as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });

  if (kind === "staff") {
    // 竹杖
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 1.78, 6), wood);
    pole.position.y = -0.12;
    const crook = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.026, 4, 10, Math.PI * 1.15), LP(0x8a6a3f));
    crook.position.set(0, 0.78, 0);
    crook.rotation.z = Math.PI * 0.1;
    const knob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.045, 0), LP(0xc9b07a));
    knob.position.y = 0.9;
    g.add(pole, crook, knob);
    g.rotation.z = -0.06;
  } else if (kind === "hammer") {
    // 铁锤
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.6, 6), LP(0x5b4432, { roughness: 0.92 }));
    handle.position.y = 0.1;
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.13, 0.13),
      new THREE.MeshStandardMaterial({ color: 0x7a828a, flatShading: true, metalness: 0.82, roughness: 0.34 })
    );
    head.position.y = 0.41;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.05, 6), LP(0x9aa2aa));
    collar.position.y = 0.32;
    g.add(handle, head, collar);
    g.rotation.x = 0.2;
  } else if (kind === "carry") {
    // 货担：横棍 + 两端箱笼
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.7, 6), wood);
    bar.rotation.z = Math.PI / 2;
    bar.position.y = 0.55;
    g.add(bar);
    for (const sx of [-0.78, 0.78]) {
      const basket = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.34), LP(0x9a7a4a, { roughness: 0.95 }));
      basket.position.set(sx, 0.28, 0);
      const lid = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.16, 4), LP(0x7a5a38));
      lid.position.set(sx, 0.5, 0);
      lid.rotation.y = Math.PI / 4;
      g.add(basket, lid);
    }
  } else if (kind === "abacus") {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.04), LP(0x7a4a2e));
    frame.position.y = 0.05;
    const beads = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.16, 0.02),
      new THREE.MeshStandardMaterial({ color: 0xd8a657, flatShading: true, metalness: 0.5, roughness: 0.5 })
    );
    beads.position.set(0, 0.05, 0.03);
    g.add(frame, beads);
    g.rotation.x = -0.4;
  } else if (kind === "blade") {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.02), LP(0xc8d0d8, { metalness: 0.7, roughness: 0.3 }));
    blade.position.y = 0.5;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.06), LP(0x8a6a3f));
    guard.position.y = 0.06;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.2, 6), LP(0x3a2a1e));
    grip.position.y = -0.06;
    g.add(blade, guard, grip);
    g.rotation.x = 0.3;
  } else if (kind === "scroll") {
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.42, 8), LP(0xe8ddc2));
    roll.rotation.z = Math.PI / 2;
    roll.position.y = 0.1;
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.012, 4, 10), LP(0x8f2f37));
    tie.rotation.y = Math.PI / 2;
    tie.position.y = 0.1;
    g.add(roll, tie);
  } else if (kind === "medicine") {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.24), LP(0x8a6a44));
    box.position.y = 0.05;
    const cross1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.02), LP(0x8f2f37));
    cross1.position.set(0, 0.1, 0.125);
    const cross2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.02), LP(0x8f2f37));
    cross2.position.set(0, 0.1, 0.125);
    g.add(box, cross1, cross2);
  } else if (kind === "baton") {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.8, 6), LP(0x8a6a3f));
    stick.position.y = 0.28;
    g.add(stick);
    g.rotation.x = 0.15;
  } else if (kind === "whip") {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.3, 6), LP(0x5a3e26));
    handle.position.y = 0.12;
    const lash = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.008, 0.9, 5), LP(0x3a2a1e));
    lash.position.set(0.04, -0.36, 0.06);
    lash.rotation.z = 0.12;
    g.add(handle, lash);
  }
  shade(g);
  return g;
}

export function createNpc(kind: NpcKind): NpcRef {
  const look = NPC_LOOKS[kind] ?? NPC_LOOKS.elder;
  const rig = new WuxiaCharacterBuilder(look.palette, {
    npc: true,
    hat: look.hat,
    beard: look.beard,
    apron: look.apron,
  }).build();
  const root = rig.root;
  const prop = buildNpcProp(look.prop);
  if (prop) {
    if (look.prop === "staff" || look.prop === "scroll") rig.sockets.handL.add(prop);
    else rig.sockets.handR.add(prop);
  }
  // 马夫：肩搭白汗巾
  if (kind === "groom") {
    const towel = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.5, 0.09), LP(0xe8e2d2, { roughness: 0.98 }));
    towel.position.set(0.1, 1.16, -0.16);
    towel.rotation.z = 0.35;
    towel.rotation.x = 0.12;
    towel.castShadow = true;
    rig.torso.add(towel);
  }
  if (kind === "elder") {
    rig.torso.rotation.x = 0.09;
    rig.head.rotation.x = -0.06;
  }
  return { root, rig };
}

export interface PortalRef {
  group: THREE.Group;
  ring: THREE.Mesh;
  runes: THREE.Mesh;
}

export function createPortal(color = 0x8fd6c0): PortalRef {
  const group = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.15, 1.55, 28),
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.5, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.09;
  group.add(ring);

  const runes = new THREE.Mesh(
    new THREE.TorusGeometry(1.35, 0.05, 4, 24),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  runes.rotation.x = -Math.PI / 2;
  runes.position.y = 0.14;
  group.add(runes);

  // 碑
  const stele = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.7, 0.22), LP(0xa9a496, { roughness: 0.95 }));
  stele.position.set(1.9, 0.85, 0);
  stele.rotation.y = -0.3;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.3, 4), LP(0x8a8578));
  cap.position.set(1.9, 1.82, 0);
  cap.rotation.y = -0.3 + Math.PI / 4;
  group.add(stele, cap);

  return { group, ring, runes };
}

/**
 * 木色牌匾贴图：暖棕木纹 + 木节 + 暗红刻字。
 * 全项目唯一的位图资产，只用在匾额这类平面招牌上，不参与低多边形的顶点色体系。
 */
export function createWoodPlaqueTexture(text: string, w = 512, h = 192): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d") as CanvasRenderingContext2D;

  // 底色：上浅下深的栗木渐变
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#9c6a3e");
  bg.addColorStop(0.45, "#86532e");
  bg.addColorStop(1, "#6c4024");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // 横向木纹（深浅交替的波状线，条数不宜多，否则缩到 2.7m 宽会糊成一片）
  for (let i = 0; i < 18; i++) {
    const y0 = (i / 18) * h + rand(-6, 6);
    const dark = Math.random() < 0.55;
    g.strokeStyle = dark
      ? `rgba(66,38,20,${rand(0.16, 0.34).toFixed(3)})`
      : `rgba(196,148,96,${rand(0.12, 0.24).toFixed(3)})`;
    g.lineWidth = rand(1.4, 3.6);
    const freq = rand(1.4, 2.4);
    const amp = rand(3, 8);
    g.beginPath();
    for (let x = 0; x <= w; x += 12) {
      const yy = y0 + Math.sin((x / w) * Math.PI * freq + i * 0.7) * amp;
      if (x === 0) g.moveTo(x, yy);
      else g.lineTo(x, yy);
    }
    g.stroke();
  }

  // 木节：几圈同心椭圆
  for (let k = 0; k < 3; k++) {
    const cx = rand(50, w - 50), cy = rand(26, h - 26);
    g.strokeStyle = "rgba(62,38,20,0.32)";
    g.lineWidth = 2;
    for (let r = 5; r < 16; r += 3.5) {
      g.beginPath();
      g.ellipse(cx, cy, r * 1.7, r * 0.8, 0, 0, TAU);
      g.stroke();
    }
  }

  // 深色外框 + 细内框
  g.strokeStyle = "#412612";
  g.lineWidth = 12;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.strokeStyle = "rgba(212,170,114,0.26)";
  g.lineWidth = 3;
  g.strokeRect(20, 20, w - 40, h - 40);

  // 暗红刻字（先压一层深色阴刻，再叠主色，远看更有凿刻感）
  const fontPx = Math.round(h * 0.5);
  g.font = `bold ${fontPx}px "KaiTi","STKaiti","Songti SC","SimSun",serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "rgba(38,14,10,0.65)";
  g.fillText(text, w / 2, h / 2 + h * 0.035 + 2);
  g.fillStyle = "#7d1f18";
  g.fillText(text, w / 2, h / 2 + h * 0.035);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/* =====================================================================
 *  地表遮罩：青石板 / 黄土小径 / 草地（颜色与植被密度共用同一函数）
 * ===================================================================== */
export type GroundMode = "village" | "wilderness" | "canyon";

type Seg = readonly [number, number, number, number];

/** 村庄土径：广场 → 铁匠铺 / 凉亭 / 民居 */
const VILLAGE_PATHS: Seg[] = [
  [0, -5, 10, -6],
  [0.5, -5, -8.5, -7.5],
  [0, 8, 14, 10],
];
/** 峡谷沙径：入口 → 祭坛 */
const CANYON_PATHS: Seg[] = [
  [0, 26, 0, -30],
  [0, 2, -12, -12],
  [0, -10, 12, -16],
];
/** 荒郊土径：村口 → 各处刷新点 */
const WILD_PATHS: Seg[] = [
  [0, 24, 0, -26],
  [0, 11, -13, 6],
  [0, 3, 12, 3.5],
  [0, -8, -14, -12],
  [0, -15, 12, -14],
];
/** 古栈道：村口 → 西北角黑风峡谷谷口（比普通土径更宽更实，一眼能认） */
const GATE_PATH: Seg = [1.5, 20, -24, -17.5];

function distToSeg(x: number, z: number, s: Seg) {
  const [ax, az, bx, bz] = s;
  const abx = bx - ax, abz = bz - az;
  const apx = x - ax, apz = z - az;
  const len = abx * abx + abz * abz;
  const t = len < 1e-6 ? 0 : clamp((apx * abx + apz * abz) / len, 0, 1);
  return Math.hypot(apx - abx * t, apz - abz * t);
}

export interface GroundMask {
  stone: number;
  dirt: number;
  grass: number;
  /** 是否适合长草（用于植被散布） */
  green: number;
}

export function groundMask(x: number, z: number, mode: GroundMode): GroundMask {
  let stone = 0;
  let dirt = 0;

  if (mode === "village") {
    // 主街（沿 Z 轴）
    stone = smoothstep(3.6, 2.0, Math.abs(x)) * smoothstep(34, 28, Math.abs(z));
    // 中央广场
    stone = Math.max(stone, smoothstep(9.8, 7.0, Math.hypot(x, z)));
    for (const s of VILLAGE_PATHS) {
      dirt = Math.max(dirt, smoothstep(2.2, 0.6, distToSeg(x, z, s)));
    }
  } else if (mode === "wilderness") {
    for (const s of WILD_PATHS) {
      dirt = Math.max(dirt, smoothstep(2.6, 0.8, distToSeg(x, z, s)));
    }
    // 古栈道：路心 4.4m 纯土，边缘 7.2m 收口，边界干净利落
    dirt = Math.max(dirt, smoothstep(3.6, 2.2, distToSeg(x, z, GATE_PATH)));
    // 村口空地
    dirt = Math.max(dirt, smoothstep(5.6, 1.8, Math.hypot(x, z - 22)));
  } else {
    // 峡谷：以沙径为主，几乎无草地
    for (const s of CANYON_PATHS) {
      dirt = Math.max(dirt, smoothstep(3.4, 1.0, distToSeg(x, z, s)));
    }
    // 祭坛前的圆形沙场
    dirt = Math.max(dirt, smoothstep(10.5, 4.0, Math.hypot(x, z + 18)) * 0.9);
    stone = Math.max(stone, smoothstep(6.2, 3.4, Math.hypot(x, z + 18)) * 0.75);
  }

  dirt *= 1 - stone;
  const grass = clamp(1 - stone - dirt, 0, 1);
  return { stone, dirt, grass, green: clamp(1 - stone - dirt * 1.15, 0, 1) };
}

/* =====================================================================
 *  地表：顶点色过渡
 * ===================================================================== */
export function buildGround(
  size: number, seg: number, heightFn: (x: number, z: number) => number,
  mode: GroundMode
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const canyon = mode === "canyon";
  const grass = new THREE.Color(canyon ? 0x7d6a44 : mode === "village" ? 0x5b825b : 0x38705a);
  const grass2 = new THREE.Color(canyon ? 0x8d7a52 : mode === "village" ? 0x98af72 : 0x74a56a);
  const grass3 = new THREE.Color(canyon ? 0x6a5638 : mode === "village" ? 0x376853 : 0x25584a);
  const stone = new THREE.Color(canyon ? 0x8c6f5c : 0x878a84);
  const stone2 = new THREE.Color(canyon ? 0x74584a : 0x74766e);
  const dirt = new THREE.Color(canyon ? 0xa9805a : mode === "village" ? 0x9e8e70 : 0x8d8067);
  const dark = new THREE.Color(canyon ? 0x5a4436 : 0x44503a);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = heightFn(x, z);
    pos.setY(i, y);

    const r = Math.hypot(x, z);
    const n1 = Math.sin(x * 0.42) * Math.cos(z * 0.37) * 0.5 + 0.5;
    const n2 = Math.sin(x * 1.31 + 2.1) * Math.cos(z * 1.17 - 0.7) * 0.5 + 0.5;
    tmp.copy(grass).lerp(grass2, n1);
    tmp.lerp(grass3, n2 * 0.45);

    if (mode === "wilderness") {
      tmp.lerp(dark, 0.18 * (1 - Math.min(1, r / 14)));
      if (y > 1.4) tmp.lerp(stone2, smoothstep(1.4, 7.5, y) * 0.85);
    } else if (canyon) {
      // 赤褐岩色：越高越偏红岩，低处偏沙
      tmp.lerp(stone2, smoothstep(0.1, 1.3, y) * 0.7);
      tmp.lerp(dark, 0.2 * (1 - Math.min(1, r / 16)));
    }

    const m = groundMask(x, z, mode);
    if (m.dirt > 0) tmp.lerp(dirt, m.dirt * 0.72);
    if (m.stone > 0) tmp.lerp(stone, m.stone * 0.86);
    // 石板缝隙
    if (m.stone > 0.5) {
      const joint = Math.abs(Math.sin(x * 2.05) * Math.cos(z * 2.05));
      tmp.lerp(stone2, (1 - joint) * 0.55 * m.stone);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, LPVertex({ roughness: 1, metalness: 0 }));
  mesh.receiveShadow = true;
  return mesh;
}

/* =====================================================================
 *  灌木 / 石块 / 竹林点缀（实例化数据）
 * ===================================================================== */
export function createBushGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.IcosahedronGeometry(0.42), 0x4f6a42, [0, 0.32, 0], [0, 0, 0], [1, 0.85, 1]);
  b.add(new THREE.IcosahedronGeometry(0.34), 0x5d7a4a, [0.35, 0.26, 0.15], [0, 0, 0], [1, 0.85, 1]);
  b.add(new THREE.IcosahedronGeometry(0.3), 0x44603c, [-0.3, 0.24, -0.2], [0, 0, 0], [1, 0.85, 1]);
  return b.build();
}

/* =====================================================================
 *  植被：草叶 / 高草 / 野花 / 蕨类（顶点色 + 风场实例化）
 * ===================================================================== */
interface RibbonOutput {
  pos: number[];
  col: number[];
  idx: number[];
}

/** 生成一条带弧度的锥形叶片（分段四边形，顶端收尖） */
function pushRibbon(
  out: RibbonOutput,
  ox: number, oy: number, oz: number,
  dirX: number, dirZ: number,
  height: number, width: number, lean: number,
  c0: THREE.Color, c1: THREE.Color,
  seg = 2, curve = 1.7
) {
  const perpX = -dirZ, perpZ = dirX;
  const start = out.pos.length / 3;
  const tmp = new THREE.Color();
  for (let k = 0; k <= seg; k++) {
    const t = k / seg;
    const off = lean * Math.pow(t, curve);
    const y = oy + height * Math.pow(t, 0.92);
    const wx = ox + dirX * off;
    const wz = oz + dirZ * off;
    const w = width * (1 - t * 0.82);
    out.pos.push(wx + perpX * w, y, wz + perpZ * w);
    out.pos.push(wx - perpX * w, y, wz - perpZ * w);
    tmp.copy(c0).lerp(c1, Math.pow(t, 0.8));
    out.col.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
  }
  for (let k = 0; k < seg; k++) {
    const a0 = start + k * 2, b0 = a0 + 1, a1 = a0 + 2, b1 = a0 + 3;
    out.idx.push(a0, b0, a1, b0, b1, a1);
  }
}

function buildRibbonGeometry(out: RibbonOutput): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(out.col, 3));
  g.setIndex(out.idx);
  g.computeVertexNormals();
  return g;
}

const C_GRASS_BASE = new THREE.Color(0x2b3a22);
const C_GRASS_TIP = new THREE.Color(0x7d9947);

/** 短草丛：6 片叶，向四周散开（叶宽加大，远景才不至于碎成锯齿） */
export function createGrassTuftGeometry(): THREE.BufferGeometry {
  const out: RibbonOutput = { pos: [], col: [], idx: [] };
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rand(-0.35, 0.35);
    const h = rand(0.2, 0.32);
    const lean = rand(0.05, 0.15);
    const tip = C_GRASS_TIP.clone().offsetHSL(rand(-0.03, 0.03), rand(-0.06, 0.06), rand(-0.08, 0.05));
    pushRibbon(out, rand(-0.04, 0.04), 0, rand(-0.04, 0.04),
      Math.cos(a), Math.sin(a), h, rand(0.032, 0.05), lean,
      C_GRASS_BASE, tip, 2);
  }
  return buildRibbonGeometry(out);
}

/** 高草 / 芦苇：更高更挺，用于路缘与林下 */
export function createTallGrassGeometry(): THREE.BufferGeometry {
  const out: RibbonOutput = { pos: [], col: [], idx: [] };
  const base = new THREE.Color(0x33442a);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rand(-0.4, 0.4);
    const h = rand(0.62, 0.9);
    const tip = new THREE.Color(0x9cb35f).offsetHSL(rand(-0.04, 0.03), 0, rand(-0.06, 0.05));
    pushRibbon(out, rand(-0.05, 0.05), 0, rand(-0.05, 0.05),
      Math.cos(a), Math.sin(a), h, rand(0.026, 0.038), rand(0.1, 0.28),
      base, tip, 3, 1.5);
  }
  return buildRibbonGeometry(out);
}

/** 野花：细茎 + 四瓣花冠（花瓣顶点色为白，靠实例色染色） */
export function createFlowerGeometry(petalColor = 0xf4f2e2): THREE.BufferGeometry {
  const out: RibbonOutput = { pos: [], col: [], idx: [] };
  const stemBase = new THREE.Color(0x40542e);
  const stemTip = new THREE.Color(0x6d8a44);
  const h = 0.34;
  pushRibbon(out, 0, 0, 0, 0.12, 0.05, h, 0.012, 0.04, stemBase, stemTip, 2);

  const petal = new THREE.Color(petalColor);
  const heart = petal.clone().lerp(new THREE.Color(0xd8bb52), 0.55);
  const cy = h + 0.005;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.3;
    const dx = Math.cos(a), dz = Math.sin(a);
    const px = -dz, pz = dx;
    const r0 = 0.014, r1 = 0.075;
    const start = out.pos.length / 3;
    out.pos.push(dx * r0 + px * 0.016, cy, dz * r0 + pz * 0.016);
    out.pos.push(dx * r0 - px * 0.016, cy, dz * r0 - pz * 0.016);
    out.pos.push(dx * r1 + px * 0.03, cy + 0.018, dz * r1 + pz * 0.03);
    out.pos.push(dx * r1 - px * 0.03, cy + 0.018, dz * r1 - pz * 0.03);
    out.col.push(heart.r, heart.g, heart.b, heart.r, heart.g, heart.b);
    out.col.push(petal.r, petal.g, petal.b, petal.r, petal.g, petal.b);
    out.idx.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
  }
  // 花心
  const s2 = out.pos.length / 3;
  out.pos.push(-0.022, cy + 0.03, -0.022, 0.022, cy + 0.03, -0.022, 0.022, cy + 0.03, 0.022);
  out.pos.push(-0.022, cy + 0.03, 0.022);
  const hc = new THREE.Color(0xf6d76a);
  for (let i = 0; i < 4; i++) out.col.push(hc.r, hc.g, hc.b);
  out.idx.push(s2, s2 + 1, s2 + 2, s2, s2 + 2, s2 + 3);
  return buildRibbonGeometry(out);
}

/** 蕨类 / 羊齿：向外垂落的羽状叶 */
export function createFernGeometry(): THREE.BufferGeometry {
  const out: RibbonOutput = { pos: [], col: [], idx: [] };
  const base = new THREE.Color(0x2f4429);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + rand(-0.3, 0.3);
    const tip = new THREE.Color(0x7fa055).offsetHSL(rand(-0.04, 0.04), 0, rand(-0.05, 0.08));
    pushRibbon(out, rand(-0.02, 0.02), 0.02, rand(-0.02, 0.02),
      Math.cos(a), Math.sin(a), rand(0.36, 0.52), rand(0.04, 0.065), rand(0.18, 0.36),
      base, tip, 3, 1.9);
  }
  return buildRibbonGeometry(out);
}

/* ---------------------------------------------------------------------
 *  植被散布
 * ------------------------------------------------------------------- */
export interface CoverOpts {
  rMin: number;
  rMax: number;
  accept: (x: number, z: number) => boolean;
  wind: { uTime: { value: number } };
  sway?: number;
  /** 统一缩放范围 */
  scale?: [number, number];
  /** 纵向额外缩放范围（控制高矮差异） */
  scaleY?: [number, number];
  /** 实例色明度扰动 */
  tint?: [number, number];
  castShadow?: boolean;
}

/**
 * 在环形区域里撒植被：拒绝采样 + 逐实例色差，单 draw call
 * 返回实际落地的数量（供调试）
 */
export function createCoverLayer(
  geo: THREE.BufferGeometry,
  count: number,
  opts: CoverOpts
): { mesh: THREE.InstancedMesh; placed: number } {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness: 0.95, metalness: 0,
    side: THREE.DoubleSide, flatShading: true,
  });
  applyWindSoft(mat, opts.wind, opts.sway ?? 0.35);

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;

  const d = new THREE.Object3D();
  const col = new THREE.Color();
  const [sMin, sMax] = opts.scale ?? [1, 1];
  const [yMin, yMax] = opts.scaleY ?? [sMin, sMax];
  const [tMin, tMax] = opts.tint ?? [0.86, 1.02];

  let i = 0, guard = 0;
  const maxTries = count * 22;
  while (i < count && guard < maxTries) {
    guard++;
    const a = rand(0, TAU);
    const r = Math.sqrt(rand(opts.rMin * opts.rMin, opts.rMax * opts.rMax));
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (!opts.accept(x, z)) continue;
    d.position.set(x, terrainHeight(x, z) - 0.02, z);
    d.rotation.set(0, rand(0, TAU), 0);
    const s = rand(sMin, sMax);
    d.scale.set(s, rand(yMin, yMax), s);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    const t = rand(tMin, tMax);
    col.setRGB(t, t * rand(0.98, 1.02), t * rand(0.94, 1.02));
    mesh.setColorAt(i, col);
    i++;
  }
  mesh.count = i;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return { mesh, placed: i };
}

/* =====================================================================
 *  青石板铺装：错缝方砖（给广场与主街做出实体质感）
 * ===================================================================== */
/** 嵌铜石雕：外圈回纹、双层莲瓣。与发光的战斗预警分开着色。 */
export function createLotusInlay(radius: number) {
  const b = new GeoBuilder();
  const ink = 0x364954, jade = 0x668789, brass = 0xc19c62;
  b.add(new THREE.CylinderGeometry(1, 1.035, 0.15, 32), ink, [0, -0.075, 0]);
  const ring = (r: number, width: number, color: number) =>
    b.add(new THREE.RingGeometry(r - width, r, 64), color, [0, 0.005, 0], [-Math.PI / 2, 0, 0]);
  ring(0.987, 0.018, brass);
  ring(0.941, 0.084, jade);
  ring(0.833, 0.012, brass);
  ring(0.202, 0.021, brass);
  ring(0.16, 0.16, jade);
  for (let i = 0; i < 16; i++) {
    const a = i * TAU / 16;
    const petal = new THREE.Shape();
    petal.moveTo(0, 0.223);
    petal.quadraticCurveTo(-0.161, 0.48, 0, 0.8);
    petal.quadraticCurveTo(0.161, 0.48, 0, 0.223);
    b.add(new THREE.ShapeGeometry(petal, 5), i % 2 ? 0x516672 : jade, [0, 0.008, 0], [-Math.PI / 2, 0, a]);
    b.add(new THREE.PlaneGeometry(0.034, 0.034), brass,
      [Math.sin(a) * 0.899, 0.012, Math.cos(a) * 0.899], [-Math.PI / 2, 0, a + Math.PI / 4], 2);
    b.add(new THREE.CircleGeometry(1, 4), i % 2 ? jade : brass,
      [Math.sin(a) * 0.51, 0.012, Math.cos(a) * 0.51], [-Math.PI / 2, 0, a], [0.037, 0.155, 1]);
  }
  const mesh = new THREE.Mesh(b.build(), LPVertex({ roughness: 0.9 }));
  mesh.scale.set(radius, 1, radius);
  mesh.receiveShadow = true;
  return mesh;
}

export function createStonePavement(
  x0: number, x1: number, z0: number, z1: number,
  tile = 1.45,
  accept: (x: number, z: number) => boolean,
  baseColor = 0x9d9d95, height = terrainHeight
): THREE.InstancedMesh {
  const rows = Math.ceil((z1 - z0) / tile) + 1;
  const cols = Math.ceil((x1 - x0) / tile) + 1;
  const geo = new THREE.BoxGeometry(tile * 0.97, 0.09, tile * 0.97);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.94, metalness: 0.02, flatShading: true, vertexColors: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, rows * cols);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  const d = new THREE.Object3D();
  const col = new THREE.Color();
  const base = new THREE.Color(baseColor);
  let n = 0;
  for (let iz = 0; iz < rows; iz++) {
    const cz = z0 + iz * tile + tile * 0.5;
    for (let ix = 0; ix < cols; ix++) {
      const cx = x0 + ix * tile + tile * 0.5 + (iz % 2 ? tile * 0.5 : 0);
      if (!accept(cx, cz)) continue;
      d.position.set(cx, height(cx, cz) + 0.015, cz);
      d.rotation.set(0, rand(-0.03, 0.03), 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      mesh.setMatrixAt(n, d.matrix);
      const t = rand(0.93, 1.07);
      col.copy(base).multiplyScalar(t);
      if (Math.random() < 0.05) col.lerp(new THREE.Color(0x6b7660), 0.3); // 缝隙里的苔痕
      mesh.setColorAt(n, col);
      n++;
    }
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

/* =====================================================================
 *  黑风峡谷：枯木 / 残破祭坛 / 风沙粒子
 * ===================================================================== */

/** 枯木：主干 + 三四根折断的枝丫，无叶 */
export function createDeadTreeGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const bark = 0x5a4a3c;
  const barkDark = 0x453a30;
  const h = 3.6;
  // 主干（略微倾斜、上细下粗）
  b.add(new THREE.CylinderGeometry(0.12, 0.26, h, 5), bark, [0, h / 2, 0], [0.06, 0, 0.05]);
  // 根部隆起
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + rand(-0.3, 0.3);
    b.add(new THREE.ConeGeometry(0.12, 0.5, 4), barkDark,
      [Math.cos(a) * 0.2, 0.16, Math.sin(a) * 0.2], [Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5]);
  }
  // 枝丫
  const branches: [number, number, number, number][] = [
    [0.9, 1.15, 0.35, 0.55],
    [1.7, 0.85, -0.55, 0.45],
    [2.3, 0.7, 0.5, 0.4],
    [2.9, 0.45, -0.35, 0.3],
  ];
  for (const [y, len, yaw, pitch] of branches) {
    b.add(new THREE.CylinderGeometry(0.035, 0.07, len, 4), bark,
      [Math.sin(yaw) * len * 0.42, y + len * 0.3, Math.cos(yaw) * len * 0.4],
      [pitch, yaw, pitch * 0.5]);
    // 末梢小杈
    b.add(new THREE.CylinderGeometry(0.015, 0.03, len * 0.5, 3), barkDark,
      [Math.sin(yaw) * len * 0.8, y + len * 0.55, Math.cos(yaw) * len * 0.75],
      [pitch * 1.4, yaw + 0.6, 0]);
  }
  return b.build();
}

/** 残破祭坛：三层石台 + 四根断柱 + 台面符文环 */
export interface AltarRefs {
  group: THREE.Group;
  ring: THREE.Mesh;
  glow: THREE.Mesh;
}

const tiers = [[7.2, 0.42, 0.21], [5.6, 0.36, 0.58], [4.2, 0.3, 0.92]];
const stairs = Array.from({ length: 4 }, (_, i) => ({ y: 0.09 + i * 0.18, z: 8 - i * 0.62 }));

/** 八边形顶面和台阶共用建模尺寸。 */
export function altarHeight(x: number, z: number) {
  const ax = Math.abs(x), az = Math.abs(z);
  const r = Math.max(ax, az) + (Math.SQRT2 - 1) * Math.min(ax, az);
  let height = 0;
  for (const [radius, h, y] of tiers) if (r <= radius) height = y + h / 2;
  if (ax <= 1.1) {
    for (const step of stairs) if (Math.abs(z - step.z) <= 0.31) height = Math.max(height, step.y + 0.09);
  }
  return height;
}

export function createRuinAltar(): AltarRefs {
  const group = new THREE.Group();
  const stone = LP(0x8a6f5c, { roughness: 0.96 });
  const stoneDark = LP(0x6d5648, { roughness: 0.97 });

  // 须弥座：三层递减
  for (const [r, h, y] of tiers) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.18, h, 8), stone);
    t.position.y = y;
    t.castShadow = t.receiveShadow = true;
    group.add(t);
  }
  // 台阶（朝向 +Z 入口）
  for (const { y, z } of stairs) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.62), stone);
    step.position.set(0, y, z);
    step.castShadow = step.receiveShadow = true;
    group.add(step);
  }
  // 四根断柱（高低不一）
  const heights = [2.6, 1.4, 3.1, 0.9];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    const px = Math.cos(a) * 3.1, pz = Math.sin(a) * 3.1;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.34, 6), stoneDark);
    base.position.set(px, 1.2, pz);
    group.add(base);
    const h = heights[i];
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, h, 6), stone);
    shaft.position.set(px, 1.35 + h / 2, pz);
    shaft.rotation.z = rand(-0.05, 0.05);
    group.add(shaft);
    // 断口
    const top = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.26, 6), stoneDark);
    top.position.set(px, 1.35 + h + 0.1, pz);
    top.rotation.x = rand(-0.3, 0.3);
    group.add(top);
  }
  // 台面符文环（击杀头目后点亮）
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(2.9, 0.09, 4, 40),
    new THREE.MeshBasicMaterial({
      color: 0xc04851, transparent: true, opacity: 0.32,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 1.12;
  group.add(ring);

  const glow = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6, 3.2, 0.06, 24),
    new THREE.MeshBasicMaterial({
      color: 0xff9a6a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  glow.position.y = 1.14;
  group.add(glow);

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (m.material as THREE.MeshBasicMaterial).blending === undefined) return;
  });
  return { group, ring, glow };
}

/** 风沙粒子：一小片四边形（实例化后随风漂移） */
export function createSandGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.16, 0.05);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** 峡谷岩壁：把细分岩石压扁、拉高，做风化崖面 */
export function createCliffGeometry(seed: number): THREE.BufferGeometry {
  const g = createDetailedRock(seed).clone();
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = g.attributes.color as THREE.BufferAttribute | undefined;
  const c1 = new THREE.Color(0x8c5a44);
  const c2 = new THREE.Color(0xa9765a);
  const c3 = new THREE.Color(0x6a4436);
  const tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    // 拉高 + 上部外扩，形成峡谷崖壁的收腰感
    const k = (y + 1) / 2;
    p.setY(i, y * 2.1);
    p.setX(i, p.getX(i) * (0.72 + k * 0.22));
    p.setZ(i, p.getZ(i) * (0.72 + k * 0.22));
    if (col) {
      tmp.copy(c3).lerp(c1, Math.min(1, k * 1.3)).lerp(c2, Math.max(0, k - 0.55) * 0.8);
      col.setXYZ(i, tmp.r, tmp.g, tmp.b);
    }
  }
  p.needsUpdate = true;
  if (col) col.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}
