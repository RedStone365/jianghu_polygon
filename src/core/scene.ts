import * as THREE from "three";

import { GeoBuilder, LP, LPVertex, createBambooGeometry, createMapleGeometry, createGate } from "./meshFactory";
import {
  altarHeight, buildGround, chineseRoof, createLotusInlay, createBushGeometry, createCliffGeometry, createCoverLayer, createDeadTreeGeometry,
  createDetailedRock, createDetailedPavilion, createFernGeometry, createFlowerGeometry, createForge,
  createGrassTuftGeometry, createHouse, createNpc, createPortal, createRuinAltar, createSandGeometry,
  createStonePavement, createTallGrassGeometry, createWoodPlaqueTexture, gableRoof, groundMask,
  type AltarRefs, type ForgeRefs, type LanternRef, type PortalRef,
} from "./ProceduralProps";
import { CollisionWorld } from "./collision";
import { applyWind } from "./world";
import { rand, randInt, setFlatGround, TAU, terrainHeight } from "./mathx";
import { buildCapitalCity, CAPITAL_DUMMY_POINTS, CAPITAL_PLATFORMS, makeCapitalDummyVisual, type CapitalOut } from "./CapitalCityBuilder";
export { CAPITAL_DUMMY_POINTS };
export type { LiteInteractable } from "./CapitalCityBuilder";
import type { MinionKind } from "./meshFactory";
import type { HeroRig } from "./WuxiaCharacterBuilder";

import type { SceneId } from "./rpg";
export type { SceneId };

/** NPC 头顶名牌（Sprite，始终朝向相机） */
function makeNameTag(text: string, color = "#ffe08a"): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 72;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 72);
  ctx.font = "bold 40px 'KaiTi','STKaiti','SimSun',serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 6;
  ctx.strokeStyle = "rgba(12,10,8,0.72)";
  ctx.strokeText(text, 128, 38);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 38);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  sp.scale.set(2.4, 0.68, 1);
  return sp;
}

/* ---------------- 几何小工具（古刹 / 主城布景用） ---------------- */
function put(g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}
function box(g: THREE.Group, w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) {
  return put(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z, ry);
}
function cyl(g: THREE.Group, rt: number, rb: number, h: number, seg: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) {
  return put(g, new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, ry);
}


/** 练功木桩位置（青溪村广场东南侧空地，安全区内） */
export const DUMMY_POINTS = [
  new THREE.Vector3(4.9, 0, 11.8),
  new THREE.Vector3(4.9, 0, 14.6),
  new THREE.Vector3(4.9, 0, 17.4),
];

export interface ZoneDef {
  id: string;
  pos: THREE.Vector3;
  radius: number;
  kind: MinionKind;
  level: number;
  count: number;
  elite?: boolean;
}

export interface Interactable {
  id: string;
  label: string;
  pos: THREE.Vector3;
  radius: number;
  kind: "npc" | "portal" | "forge" | "rest" | "notice";
  /** 出现在哪些场景（缺省视为村庄） */
  scenes?: SceneId[];
}

interface KeepOut {
  x: number;
  z: number;
  r: number;
}

interface CoverSpec {
  geo: THREE.BufferGeometry;
  count: number;
  rMin: number;
  rMax: number;
  scale: [number, number];
  scaleY: [number, number];
  sway: number;
  castShadow?: boolean;
}

export class SceneManager {
  scene: THREE.Scene;
  village = new THREE.Group();
  wild = new THREE.Group();
  canyon = new THREE.Group();
  capital = new THREE.Group();
  temple = new THREE.Group();
  current: SceneId = "village";
  /** 当前场景的生态刷新点 */
  wildZones: ZoneDef[] = [];
  canyonZones: ZoneDef[] = [];
  templeZones: ZoneDef[] = [];
  private templeLeaves: THREE.Points | null = null;
  private templeFires: { light: THREE.PointLight; base: number }[] = [];
  interactables: Interactable[] = [];
  private stored: Interactable[] = [];
  private altar: AltarRefs | null = null;
  private sand: { mesh: THREE.InstancedMesh; data: { p: THREE.Vector3; v: THREE.Vector3; s: number }[] } | null = null;
  portals: PortalRef[] = [];
  private lanterns: LanternRef[] = [];
  private forgeRefs: ForgeRefs | null = null;
  private fireLight: THREE.PointLight | null = null;
  private windUniforms = { uTime: { value: 0 } };
  private time = 0;
  private npcs: HeroRig[] = [];
  private idleVel = new THREE.Vector3();
  private dummySand = new THREE.Object3D();

  /** 三套独立碰撞世界，切场景时只启用当前那套 */
  private colVillage = new CollisionWorld();
  private colWild = new CollisionWorld();
  private colCanyon = new CollisionWorld();
  private colCapital = new CollisionWorld();
  private colTemple = new CollisionWorld();

  private capitalFx: CapitalOut | null = null;

  /** 可活动半径（超出后贴边） */
  playRadius = 33;

  /** 可登高平台（台基 / 擂台 / 车棚），带 1m 缓坡过渡 */
  private platforms: { x: number; z: number; hw: number; hd: number; h: number }[] = [];

  private readonly villageInlay = createLotusInlay(3.9);
  private readonly templeInlay = createLotusInlay(6.5);

  /** 地面高度：地形 + 祭坛、石雕与可登高平台 */
  groundAt(x: number, z: number): number {
    let h = terrainHeight(x, z);
    if (this.current === "capital") {
      const r = Math.hypot(x, z);
      if (r < 15.3) h = r < 14.6 ? 0.3 : 0.16;
    }
    const disk = this.current === "village" ? this.villageInlay : this.current === "temple" ? this.templeInlay : null;
    if (disk && Math.hypot(x - disk.position.x, z - disk.position.z) < disk.scale.x) return disk.position.y;
    if (this.current === "canyon" && this.altar) {
      const center = this.altar.group.position;
      const platform = altarHeight(x - center.x, z - center.z);
      if (platform > 0) h = Math.max(h, center.y + platform);
    }
    const ramp = 0.9;
    for (const p of this.platforms) {
      const dx = Math.abs(x - p.x), dz = Math.abs(z - p.z);
      if (dx > p.hw + ramp || dz > p.hd + ramp) continue;
      const kx = Math.min(1, Math.max(0, (p.hw + ramp - dx) / ramp));
      const kz = Math.min(1, Math.max(0, (p.hd + ramp - dz) / ramp));
      const k = Math.min(kx, kz);
      h = Math.max(h, p.h * k);
    }
    return h;
  }

  /** 村庄正中广场出生点 */
  readonly villageSpawn = new THREE.Vector3(0, 0, 7);
  /** 从荒郊回村时的落点：牌坊内侧 */
  readonly villageGateSpawn = new THREE.Vector3(0, 0, -16.5);
  /** 竹影荒郊出生点：屏幕左下角（村口牌坊传送过来的落点） */
  readonly wildSpawn = new THREE.Vector3(0, 0, 20.5);
  /** 黑风峡谷入口出生点 */
  readonly canyonSpawn = new THREE.Vector3(0, 0, 22);
  /** 从峡谷返回荒郊的落点（古栈道前） */
  readonly wildCanyonGate = new THREE.Vector3(-22, 0, -17);
  /** 从古刹返回峡谷的落点（古刹山门前，与进入位置一致） */
  readonly canyonTempleGate = new THREE.Vector3(0, 0, -29.5);
  /** 天工城朱雀门内落点 */
  readonly capitalSpawn = new THREE.Vector3(0, 0, 48);
  /** 幽冥古刹山门落点 */
  readonly templeSpawn = new THREE.Vector3(0, 0, 25);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.village.name = "village";
    this.wild.name = "wilderness";
    this.canyon.name = "canyon";
    this.capital.name = "capital";
    this.temple.name = "temple";
    scene.add(this.village, this.wild, this.canyon, this.capital, this.temple);
    // 雾必须在首帧渲染前挂上，否则材质已编译、运行期再赋值会不生效
    this.scene.fog = new THREE.FogExp2(0xd8e0dc, 0.0035);
    this.scene.background = new THREE.Color(0xd7dfdb);
    this.buildVillage();
    this.buildWilderness();
    this.buildCanyon();
    this.buildCapital();
    this.buildTemple();
    this.setScene("village", true);
  }

  get collision(): CollisionWorld {
    if (this.current === "village") return this.colVillage;
    if (this.current === "canyon") return this.colCanyon;
    if (this.current === "capital") return this.colCapital;
    if (this.current === "temple") return this.colTemple;
    return this.colWild;
  }

  /** 当前场景的刷新点 */
  get zones(): ZoneDef[] {
    if (this.current === "canyon") return this.canyonZones;
    if (this.current === "capital") return [];
    if (this.current === "temple") return this.templeZones;
    return this.wildZones;
  }

  /* ================= 青溪村 ================= */
  private buildVillage() {
    const root = this.village;
    const col = this.colVillage;
    const avoid: KeepOut[] = [];

    const ground = buildGround(130, 150, terrainHeight, "village");
    root.add(ground);

    // 广场 + 主街的青石板铺装
    root.add(createStonePavement(-10.5, 10.5, -10.5, 10.5, 1.62,
      (x, z) => Math.hypot(x, z) < 8.8, 0x899290));
    this.villageInlay.position.y = 0.255;
    root.add(this.villageInlay);
    root.add(createStonePavement(-3.9, 3.9, -33, -8, 1.62,
      (x, z) => Math.abs(x) < 3.3, 0x8c8c85));
    root.add(createStonePavement(-3.9, 3.9, 8, 30, 1.62,
      (x, z) => Math.abs(x) < 3.3, 0x8c8c85));

    // 四条入户小径（连到主干道石板路）
    root.add(createStonePavement(-18.6, -3.1, -9.9, -8.1, 1.3, () => true, 0x8c8c85));
    root.add(createStonePavement(-16.2, -3.1, 10.2, 15.8, 1.35, () => true, 0x8c8c85));
    root.add(createStonePavement(3.1, 15.4, 9.8, 17.8, 1.35, () => true, 0x8c8c85));
    root.add(createStonePavement(3.1, 16.4, -15.8, -12.2, 1.35, () => true, 0x8c8c85));

    // 远山（村庄一侧）
    this.addMountains(root, 0x9fb0aa, 84);

    // 广场石灯
    for (const [x, z] of [[7.6, 7.6], [-7.6, 7.6], [7.6, -7.6], [-7.6, -7.6]] as const) {
      const l = this.makeStoneLamp();
      const y = terrainHeight(x, z);
      l.position.set(x, y, z);
      root.add(l);
      col.addCircle(x, z, 0.46);
      avoid.push({ x, z, r: 1.2 });
    }

    // 练功木桩（安全区内，方便试十种武器与切兵连携）
    for (const dp of DUMMY_POINTS) {
      const dg = this.makeTrainingDummy();
      dg.position.set(dp.x, terrainHeight(dp.x, dp.z), dp.z);
      dg.rotation.y = Math.atan2(-dp.x, -dp.z);
      root.add(dg);
      col.addCircle(dp.x, dp.z, 0.44);
      avoid.push({ x: dp.x, z: dp.z, r: 1.8 });
    }

    // 江湖悬赏告示牌（广场东侧，面朝广场）
    const nb = new THREE.Vector3(4.4, 0, 6.4);
    const board = this.makeNoticeBoard();
    board.position.set(nb.x, terrainHeight(nb.x, nb.z), nb.z);
    board.rotation.y = Math.atan2(-nb.x, -nb.z);
    root.add(board);
    col.addCircle(nb.x, nb.z, 0.7);
    avoid.push({ x: nb.x, z: nb.z, r: 2.0 });
    this.stored.push({
      id: "bounty", label: "查看 · 江湖悬赏", kind: "notice",
      pos: nb.clone(), radius: 2.6,
      scenes: ["village"],
    });

    // ===== 江湖驿站（西南侧，紧邻主干道） =====
    const st = new THREE.Vector3(-16, 0, 12);
    const stRot = 1.5;
    const sy = terrainHeight(st.x, st.z);
    const station = this.makeVillageStation();
    station.position.set(st.x, sy, st.z);
    station.rotation.y = stRot;
    root.add(station);
    const stLocal = (lx: number, lz: number) =>
      new THREE.Vector3(
        st.x + lx * Math.cos(stRot) + lz * Math.sin(stRot), 0,
        st.z - lx * Math.sin(stRot) + lz * Math.cos(stRot)
      );
    col.addLocalBox(st.x, st.z, stRot, 0, 0, 5.2, 4.2);
    col.addLocalBox(st.x, st.z, stRot, 1.2, 2.4, 1.6, 1.1);
    col.addLocalCircle(st.x, st.z, stRot, -6.2, -1.2, 1.4);
    col.addCircle(stLocal(-6.2, 1.9).x, stLocal(-6.2, 1.9).z, 0.5);
    avoid.push({ x: st.x, z: st.z, r: 8.6 });

    // 马车可交互（找马夫或直接靠近马车都能传送）
    const cartPos = stLocal(0.8, 3.9);
    this.stored.push({
      id: "carterVillage", label: "青溪驿站 · 马车", kind: "portal",
      pos: cartPos, radius: 3.2, scenes: ["village"],
    });

    // 驿站马夫（车辕右侧）
    const groom = createNpc("groom");
    const groomPos = stLocal(3.6, 4.2);
    groom.root.position.set(groomPos.x, terrainHeight(groomPos.x, groomPos.z), groomPos.z);
    groom.root.rotation.y = Math.atan2(-groomPos.x, -groomPos.z);
    root.add(groom.root);
    const groomTag = makeNameTag("驿站马夫", "#ffe08a");
    groomTag.position.set(0, 2.5, 0);
    groom.root.add(groomTag);
    this.npcs.push(groom.rig);
    col.addCircle(groomPos.x, groomPos.z, 0.42);
    this.stored.push({
      id: "groom", label: "与驿站马夫交谈", kind: "npc",
      pos: groomPos.clone(), radius: 3.0, scenes: ["village"],
    });

    // ===== 村口休息凉亭（东北竹林空地） =====
    const pv = new THREE.Vector3(16, 0, -14);
    const pavRot = 0.45;
    const pav = createDetailedPavilion(this.lanterns);
    pav.position.set(pv.x, terrainHeight(pv.x, pv.z) - 0.1, pv.z);
    pav.rotation.y = pavRot;
    root.add(pav);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + Math.PI / 6;
      col.addLocalCircle(pv.x, pv.z, pavRot, Math.cos(a) * 2.45, Math.sin(a) * 2.45, 0.4);
    }
    this.stored.push({
      id: "rest", label: "在凉亭歇息（回复气血）", kind: "rest",
      pos: new THREE.Vector3(pv.x - 1.4, 0, pv.z + 3.8), radius: 3.0,
      scenes: ["village"],
    });
    avoid.push({ x: pv.x, z: pv.z, r: 6.4 });

    // ===== 铁匠铺（东南侧） =====
    const forgeRefs: ForgeRefs = { fire: [], light: new THREE.PointLight() };
    const forge = createForge(forgeRefs);
    const fv = new THREE.Vector3(16, 0, 12);
    // 朝向左下方（西南）：敞口正对主干道与演武木桩
    const forgeRot = -0.78;
    forge.position.set(fv.x, terrainHeight(fv.x, fv.z), fv.z);
    forge.rotation.y = forgeRot;
    root.add(forge);
    this.forgeRefs = forgeRefs;
    this.fireLight = forgeRefs.light;
    const fLocal = (lx: number, lz: number) =>
      new THREE.Vector3(
        fv.x + lx * Math.cos(forgeRot) + lz * Math.sin(forgeRot), 0,
        fv.z - lx * Math.sin(forgeRot) + lz * Math.cos(forgeRot)
      );
    col.addLocalBox(fv.x, fv.z, forgeRot, 0, -3.05, 3.65, 0.2);
    col.addLocalBox(fv.x, fv.z, forgeRot, -3.5, -1.5, 0.2, 1.55);
    col.addLocalBox(fv.x, fv.z, forgeRot, 3.5, -1.5, 0.2, 1.55);
    col.addLocalBox(fv.x, fv.z, forgeRot, -1.6, -1.9, 1.0, 0.8);
    col.addLocalBox(fv.x, fv.z, forgeRot, 1.4, -0.6, 0.55, 0.25);
    col.addLocalBox(fv.x, fv.z, forgeRot, 2.4, -2.6, 1.0, 0.2);
    col.addLocalCircle(fv.x, fv.z, forgeRot, 0.6, 1.5, 0.5);
    for (const [lx, lz] of [[-3.5, 3.0], [3.5, 3.0], [-3.5, -3.0], [3.5, -3.0]] as const) {
      col.addLocalCircle(fv.x, fv.z, forgeRot, lx, lz, 0.22);
    }
    const forgeSpot = fLocal(-2.6, 2.2);
    this.stored.push({
      id: "forge", label: "神兵锻造 · 铁砧", kind: "forge",
      pos: forgeSpot, radius: 2.6, scenes: ["village"],
    });
    avoid.push({ x: fv.x, z: fv.z, r: 6.2 });

    // 铁匠 NPC
    const smith = createNpc("smith");
    const sv = fLocal(-2.8, 5.5);
    smith.root.position.set(sv.x, terrainHeight(sv.x, sv.z), sv.z);
    // 面朝左下方主干道（玩家来的方向）
    smith.root.rotation.y = -1.22;
    root.add(smith.root);
    const smithTag = makeNameTag("铁匠", "#ffe08a");
    smithTag.position.set(0, 2.5, 0);
    smith.root.add(smithTag);
    this.npcs.push(smith.rig);
    col.addCircle(sv.x, sv.z, 0.42);
    this.stored.push({
      id: "smith", label: "与铁匠交谈", kind: "npc",
      pos: sv.clone(), radius: 2.4,
      scenes: ["village"],
    });
    avoid.push({ x: sv.x, z: sv.z, r: 1.6 });

    // ===== 村长民居（西北独立院落，双坡黛瓦） =====
    const hv = new THREE.Vector3(-18, 0, -16);
    const hRot = Math.atan2(-hv.x, -hv.z);
    const house = this.makeFolkHouse();
    house.position.set(hv.x, terrainHeight(hv.x, hv.z), hv.z);
    house.rotation.y = hRot;
    root.add(house);
    col.addBox(hv.x, hv.z, 4.6, 3.6, hRot);
    col.addBox(hv.x, hv.z + 6.4, 7.4, 0.25);
    col.addBox(hv.x - 7.4, hv.z + 1.0, 0.25, 6.0);
    col.addBox(hv.x + 7.4, hv.z + 1.0, 0.25, 6.0);
    avoid.push({ x: hv.x, z: hv.z, r: 9.0 });
    // 院墙
    const fence = new THREE.Group();
    this.makeFence(fence, hv.x, hv.z + 1.4, 15, 12);
    fence.position.y = terrainHeight(hv.x, hv.z);
    root.add(fence);
    // 院内小物
    const yard = new THREE.Group();
    this.makeYardProps(yard, hv.x - 4.6, hv.z + 3.6);
    yard.position.y = terrainHeight(hv.x, hv.z);
    root.add(yard);
    col.addCircle(hv.x - 4.6, hv.z + 3.6, 0.75);
    col.addCircle(hv.x - 2.8, hv.z + 4.2, 0.5);

    // 远景民居（装饰，无交互）
    const house2 = this.makeFolkHouse();
    house2.position.set(-27, terrainHeight(-27, -27), -27);
    house2.rotation.y = 0.9;
    house2.scale.setScalar(0.92);
    root.add(house2);
    col.addBox(-27, -27, 4.4, 3.4, 0.9);
    avoid.push({ x: -27, z: -27, r: 7.0 });

    // 村长
    const elder = createNpc("elder");
    const ev = new THREE.Vector3(-16.2, 0, -8.2);
    elder.root.position.set(ev.x, terrainHeight(ev.x, ev.z), ev.z);
    elder.root.rotation.y = Math.atan2(-ev.x, -ev.z);
    root.add(elder.root);
    const elderTag = makeNameTag("村长", "#ffe08a");
    elderTag.position.set(0, 2.5, 0);
    elder.root.add(elderTag);
    this.npcs.push(elder.rig);
    col.addCircle(ev.x, ev.z, 0.42);
    this.stored.push({
      id: "elder", label: "与村长交谈", kind: "npc",
      pos: ev.clone(), radius: 2.4,
      scenes: ["village"],
    });
    avoid.push({ x: ev.x, z: ev.z, r: 1.8 });

    // 门派接引人（广场东北侧，拜师 / 判师）
    const recruiter = createNpc("recruiter");
    const rv = new THREE.Vector3(6.0, 0, -6.2);
    recruiter.root.position.set(rv.x, terrainHeight(rv.x, rv.z), rv.z);
    recruiter.root.rotation.y = Math.atan2(-rv.x, -rv.z);
    root.add(recruiter.root);
    const recruiterTag = makeNameTag("门派接引人", "#9fe8ff");
    recruiterTag.position.set(0, 2.5, 0);
    recruiter.root.add(recruiterTag);
    this.npcs.push(recruiter.rig);
    col.addCircle(rv.x, rv.z, 0.42);
    this.stored.push({
      id: "recruiterVillage", label: "门派接引人 · 拜师 / 判师", kind: "npc",
      pos: rv.clone(), radius: 3.0,
      scenes: ["village"],
    });
    avoid.push({ x: rv.x, z: rv.z, r: 1.8 });

    // 村口牌坊 + 传送（屏幕右上角）
    const gate = createGate();
    const gv = new THREE.Vector3(0, 0, -20);
    const gateRot = Math.PI;
    gate.position.set(gv.x, terrainHeight(gv.x, gv.z), gv.z);
    gate.rotation.y = gateRot;
    root.add(gate);
    col.addLocalCircle(gv.x, gv.z, gateRot, -2.4, 0, 0.62);
    col.addLocalCircle(gv.x, gv.z, gateRot, 2.4, 0, 0.62);

    const portal = createPortal(0x8fd6c0);
    portal.group.position.set(0, terrainHeight(0, -22.5), -22.5);
    root.add(portal.group);
    this.portals.push(portal);
    this.stored.push({
      id: "toWild", label: "前往 · 竹影荒郊", kind: "portal",
      pos: new THREE.Vector3(0, 0, -22.5), radius: 3.0,
      scenes: ["village"],
    });
    col.addCircle(1.9, -22.5, 0.55); // 路碑
    avoid.push({ x: 0, z: -21.5, r: 4.4 });

    // 竹丛 / 灌木 / 碎石
    this.scatterBushes(root, 46, 11, 36, (x, z) =>
      groundMask(x, z, "village").green < 0.45 ||
      avoid.some((k) => Math.hypot(x - k.x, z - k.z) < k.r * 0.8));
    this.scatterRocks(root, 8, 12, 32, col, avoid);

    // 植被
    this.scatterCover(root, "village", avoid, [
      { geo: createGrassTuftGeometry(), count: 22000, rMin: 4, rMax: 40, scale: [0.95, 1.6], scaleY: [0.7, 1.25], sway: 0.3 },
      { geo: createTallGrassGeometry(), count: 900, rMin: 7, rMax: 38, scale: [0.8, 1.35], scaleY: [0.6, 1.0], sway: 0.4 },
      { geo: createFlowerGeometry(0xf7f3e2), count: 1700, rMin: 5, rMax: 38, scale: [0.85, 1.5], scaleY: [0.75, 1.3], sway: 0.28 },
      { geo: createFernGeometry(), count: 480, rMin: 6, rMax: 36, scale: [0.8, 1.35], scaleY: [0.8, 1.2], sway: 0.34 },
    ]);
  }

  /* ================= 竹影荒郊 ================= */
  private buildWilderness() {
    const root = this.wild;
    const col = this.colWild;
    const avoid: KeepOut[] = [];

    const ground = buildGround(190, 170, terrainHeight, "wilderness");
    root.add(ground);
    this.addMountains(root, 0xb3c1bd, 88);

    // 刷新点（先定，竹林与植被都要避开）
    this.wildZones = [
      { id: "z1", pos: new THREE.Vector3(-13, 0, 6), radius: 4.5, kind: "bandit", level: 1, count: 3 },
      { id: "z2", pos: new THREE.Vector3(11, 0, 3.5), radius: 4.5, kind: "bandit", level: 1, count: 3 },
      { id: "z3", pos: new THREE.Vector3(-4, 0, -8), radius: 4.5, kind: "bandit", level: 1, count: 3 },
      { id: "z4", pos: new THREE.Vector3(14, 0, -12), radius: 4.5, kind: "wolf", level: 2, count: 2 },
      { id: "z5", pos: new THREE.Vector3(-15, 0, -14), radius: 4.5, kind: "wolf", level: 2, count: 2 },
      { id: "z6", pos: new THREE.Vector3(2, 0, -24), radius: 3.5, kind: "elite", level: 3, count: 1, elite: true },
    ];
    for (const z of this.wildZones) avoid.push({ x: z.pos.x, z: z.pos.z, r: z.radius + 1.6 });

    // 古栈道：村口 → 西北角黑风峡谷入口。净空必须先登记，否则竹林/岩石/荒草会把入口埋掉
    const cv = new THREE.Vector3(-24, 0, -18);
    const gateFrom = { x: 1.5, z: 20 };
    const gateTo = { x: cv.x, z: cv.z + 0.5 };
    const roadDx = gateTo.x - gateFrom.x, roadDz = gateTo.z - gateFrom.z;
    const roadLen2 = roadDx * roadDx + roadDz * roadDz;
    /** 点到栈道中心线的距离 */
    const distGateRoad = (x: number, z: number) => {
      const t = roadLen2 < 1e-6 ? 0
        : Math.max(0, Math.min(1, ((x - gateFrom.x) * roadDx + (z - gateFrom.z) * roadDz) / roadLen2));
      return Math.hypot(x - (gateFrom.x + roadDx * t), z - (gateFrom.z + roadDz * t));
    };
    // 沿路撒 keepout，间距 3.2m → 连成一条 6.8m 宽的净空走廊（草木不生）
    const roadSteps = Math.ceil(Math.hypot(roadDx, roadDz) / 3.2);
    for (let i = 0; i <= roadSteps; i++) {
      const t = i / roadSteps;
      avoid.push({ x: gateFrom.x + roadDx * t, z: gateFrom.z + roadDz * t, r: 3.4 });
    }
    avoid.push({ x: cv.x, z: cv.z, r: 9.0 });

    const inZone = (x: number, z: number, pad = 0) =>
      this.wildZones.some((k) => Math.hypot(x - k.pos.x, z - k.pos.z) < k.radius + pad);
    /** 出生空场 / 刷新点 / 主径与古栈道走廊：不放大件（岩石、乔木） */
    const blocked = (x: number, z: number, pad = 0) =>
      Math.hypot(x, z - 22) < 8 + pad ||
      distGateRoad(x, z) < 4.6 + pad ||
      Math.hypot(x - cv.x, z - cv.z) < 9.5 + pad ||
      inZone(x, z, pad) ||
      groundMask(x, z, "wilderness").dirt > 0.55;

    // 竹林
    const bambooGeo = createBambooGeometry(7.2);
    const bambooMat = LP(0xffffff, { roughness: 0.88, side: THREE.DoubleSide, vertexColors: true });
    applyWind(bambooMat, this.windUniforms, 1);
    const COUNT = 1500;
    const bamboo = new THREE.InstancedMesh(bambooGeo, bambooMat, COUNT);
    bamboo.castShadow = bamboo.receiveShadow = true;
    const d = new THREE.Object3D();
    const col3 = new THREE.Color();
    let i = 0, guard = 0;
    while (i < COUNT && guard < COUNT * 40) {
      guard++;
      const a = rand(0, TAU);
      const r = 11 + Math.pow(Math.random(), 0.62) * 38;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      // 主径走廊 + 出生空场 + 刷新点
      if (Math.abs(x) < 4.6 && z > -32 && z < 30) continue;
      if (blocked(x, z, 0.6)) continue;
      const y = terrainHeight(x, z);
      d.position.set(x, y - 0.1, z);
      d.rotation.set(rand(-0.06, 0.06), rand(0, TAU), rand(-0.06, 0.06));
      const sc = rand(0.62, 1.18);
      d.scale.set(sc, sc * rand(0.85, 1.2), sc);
      d.updateMatrix();
      bamboo.setMatrixAt(i, d.matrix);
      const t = rand(0, 1);
      col3.setRGB(0.86 + t * 0.14, 0.95 + t * 0.05, 0.82 + t * 0.1);
      bamboo.setColorAt(i, col3);
      // 竹竿碰撞（只对玩家可达区域生效，避免外围无谓开销）
      if (Math.hypot(x, z) < 40) col.addCircle(x, z, 0.19 * sc);
      i++;
    }
    bamboo.count = i;
    root.add(bamboo);

    // 枫树
    const mapleMat = LP(0xffffff, { vertexColors: true, roughness: 0.9 });
    const mapleGeo = createMapleGeometry();
    const maples = new THREE.InstancedMesh(mapleGeo, mapleMat, 26);
    maples.castShadow = maples.receiveShadow = true;
    for (let k = 0; k < 26; k++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rand(0, TAU), r = rand(14, 40);
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        tries++;
      } while (blocked(x, z, 2.2) && tries < 24);
      d.position.set(x, terrainHeight(x, z) - 0.1, z);
      d.rotation.set(0, rand(0, TAU), 0);
      d.scale.setScalar(rand(0.72, 1.15));
      d.updateMatrix();
      maples.setMatrixAt(k, d.matrix);
      col.addCircle(x, z, 0.42);
      avoid.push({ x, z, r: 2.4 });
    }
    root.add(maples);

    // 精细岩石（三种变体实例化）
    const rockMat = LPVertex({ roughness: 0.96 });
    for (let v = 0; v < 3; v++) {
      const geo = createDetailedRock(v * 7.7 + 1);
      const mesh = new THREE.InstancedMesh(geo, rockMat, 16);
      mesh.castShadow = mesh.receiveShadow = true;
      for (let k = 0; k < 16; k++) {
        let x = 0, z = 0, tries = 0;
        do {
          const a = rand(0, TAU), r = rand(7, 42);
          x = Math.cos(a) * r;
          z = Math.sin(a) * r;
          tries++;
        } while (blocked(x, z, 1.5) && tries < 28);
        d.position.set(x, terrainHeight(x, z) + 0.15, z);
        d.rotation.set(rand(-0.2, 0.2), rand(0, TAU), rand(-0.15, 0.15));
        const s = rand(0.5, 2.1);
        d.scale.set(s, s * rand(0.6, 1), s);
        d.updateMatrix();
        mesh.setMatrixAt(k, d.matrix);
        if (s > 0.62) col.addCircle(x, z, 0.78 * s);
        if (s > 1.1) avoid.push({ x, z, r: s * 1.4 });
      }
      root.add(mesh);
    }

    // 灌木
    this.scatterBushes(root, 110, 6, 44, (x, z) =>
      groundMask(x, z, "wilderness").green < 0.4 || blocked(x, z, 0.5));
    // 村庄返回点空地保持干净
    avoid.push({ x: 0, z: 22, r: 4.6 });
    avoid.push({ x: 0, z: 25.5, r: 3.0 });

    // 植被（草地大面积铺开）
    this.scatterCover(root, "wilderness", avoid, [
      { geo: createGrassTuftGeometry(), count: 31000, rMin: 5, rMax: 44, scale: [0.95, 1.7], scaleY: [0.72, 1.3], sway: 0.32 },
      { geo: createTallGrassGeometry(), count: 1500, rMin: 7, rMax: 42, scale: [0.8, 1.4], scaleY: [0.6, 1.05], sway: 0.44 },
      { geo: createFlowerGeometry(0xf6e7b8), count: 2400, rMin: 5, rMax: 42, scale: [0.85, 1.6], scaleY: [0.75, 1.35], sway: 0.3 },
      { geo: createFernGeometry(), count: 820, rMin: 7, rMax: 42, scale: [0.8, 1.4], scaleY: [0.8, 1.25], sway: 0.38 },
    ]);

    // 草丛之间点缀的碎石（无碰撞，纯装饰）
    this.scatterPebbles(root, 260);

    // 返回青溪村传送点（屏幕左下角，与村口牌坊方位镜像）
    const portal = createPortal(0xd8a657);
    portal.group.position.set(0, terrainHeight(0, 25.5), 25.5);
    root.add(portal.group);
    this.portals.push(portal);
    this.stored.push({
      id: "toVillage", label: "返回 · 青溪村", kind: "portal",
      pos: new THREE.Vector3(0, 0, 25.5), radius: 3.0,
      scenes: ["wilderness"],
    });
    col.addCircle(1.9, 25.5, 0.55);

    // 西北角 · 通往黑风峡谷的古栈道
    const cy = terrainHeight(cv.x, cv.z);
    const canyonPortal = createPortal(0xff9a6a);
    canyonPortal.group.position.set(cv.x, cy, cv.z);
    canyonPortal.group.scale.setScalar(1.18);
    root.add(canyonPortal.group);
    this.portals.push(canyonPortal);

    // 栈道走土路（groundMask 的 GATE_PATH），不铺石板

    // 指路方向（谷口 → 村口）
    const yaw = Math.atan2(gateFrom.x - cv.x, gateFrom.z - cv.z);
    const dirX = Math.sin(yaw), dirZ = Math.cos(yaw);

    // 石阶：沿栈道方向逐级向上，正对来路
    for (let i = 0; i < 5; i++) {
      // i = 0 最靠近谷口（最高、最窄），向村口逐级下降，走上来是上坡
      const step = new THREE.Mesh(new THREE.BoxGeometry(2.9 + i * 0.22, 0.2, 0.92), LP(0x8a7a68, { roughness: 0.96 }));
      const d = 2.6 + i * 0.72;
      step.position.set(cv.x + dirX * d, cy + 0.08 + (4 - i) * 0.15, cv.z + dirZ * d);
      step.rotation.y = yaw;
      step.receiveShadow = step.castShadow = true;
      root.add(step);
    }

    // 谷口石牌坊：两根石柱 + 横梁 + 发光的「黑风」匾额，远远就能认得
    const gateStone = LP(0x7d7064, { roughness: 0.95 });
    const gateArch = new THREE.Group();
    for (const sx of [-2.3, 2.3]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.66, 4.5, 0.66), gateStone);
      pillar.position.set(sx, 2.25, 0);
      pillar.castShadow = pillar.receiveShadow = true;
      gateArch.add(pillar);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.4, 1.0), LP(0x6a5e53, { roughness: 0.97 }));
      plinth.position.set(sx, 0.2, 0);
      plinth.castShadow = plinth.receiveShadow = true;
      gateArch.add(plinth);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.52, 0.8), gateStone);
    lintel.position.y = 4.28;
    lintel.castShadow = true;
    gateArch.add(lintel);
    // 匾额：暖棕木纹 + 暗红「黑风峡谷」（只有正面贴图，其余五面走木色）
    const plaqueFace = new THREE.MeshStandardMaterial({
      map: createWoodPlaqueTexture("黑风峡谷"),
      roughness: 0.86,
      metalness: 0.02,
      emissive: 0x120b06,
      emissiveIntensity: 0.12,
      flatShading: true,
    });
    const plaqueEdge = new THREE.MeshStandardMaterial({
      color: 0x532f1a, roughness: 0.92, metalness: 0.02, flatShading: true,
    });
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(2.7, 1.02, 0.25),
      [plaqueEdge, plaqueEdge, plaqueEdge, plaqueEdge, plaqueFace, plaqueEdge]
    );
    plaque.position.set(0, 3.55, 0.3);
    plaque.castShadow = true;
    gateArch.add(plaque);
    const archD = 4.4;
    gateArch.position.set(cv.x + dirX * archD, terrainHeight(cv.x + dirX * archD, cv.z + dirZ * archD), cv.z + dirZ * archD);
    gateArch.rotation.y = yaw;
    root.add(gateArch);
    for (const sx of [-2.3, 2.3]) {
      col.addCircle(gateArch.position.x + sx * Math.cos(yaw), gateArch.position.z - sx * Math.sin(yaw), 0.55);
    }

    // 谷口光柱：从牌坊顶上冲天而起，底部收尖，不罩住匾额
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 0.18, 10, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xff9152, transparent: true, opacity: 0.15,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
      })
    );
    beam.position.set(cv.x, cy + 9.2, cv.z);
    root.add(beam);

    // 沿路石灯（同一侧，间距约 9m）：夜雾里也能顺着灯找到谷口
    const nrmX = -dirZ, nrmZ = dirX;
    for (const t of [0.46, 0.66, 0.86]) {
      const lx = gateFrom.x + roadDx * t + nrmX * 3.0;
      const lz = gateFrom.z + roadDz * t + nrmZ * 3.0;
      const lamp = this.makeStoneLamp();
      lamp.position.set(lx, terrainHeight(lx, lz), lz);
      lamp.scale.setScalar(1.15);
      root.add(lamp);
      col.addCircle(lx, lz, 0.4);
    }

    // 路肩碎石：两侧各一排小石子，把土路的边界"压"出来（无碰撞，纯装饰）
    const kerbCount = 64;
    const kerb = new THREE.InstancedMesh(createDetailedRock(21.7), LPVertex({ roughness: 0.97 }), kerbCount);
    kerb.castShadow = kerb.receiveShadow = true;
    const kd = new THREE.Object3D();
    for (let i = 0; i < kerbCount; i++) {
      const t = (i + 0.5) / kerbCount;
      const side = i % 2 === 0 ? 1 : -1;
      const kx = gateFrom.x + roadDx * t + nrmX * side * rand(2.0, 2.7);
      const kz = gateFrom.z + roadDz * t + nrmZ * side * rand(2.0, 2.7);
      kd.position.set(kx, terrainHeight(kx, kz) + 0.02, kz);
      kd.rotation.set(rand(-0.2, 0.2), rand(0, TAU), rand(-0.2, 0.2));
      const s = rand(0.08, 0.19);
      kd.scale.set(s * 1.5, s * 0.6, s);
      kd.updateMatrix();
      kerb.setMatrixAt(i, kd.matrix);
    }
    root.add(kerb);

    // 断碑
    const slab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 0.3), LP(0x6d5f52, { roughness: 0.95 }));
    slab.position.set(cv.x + 3.1, cy + 1.2, cv.z + 1.4);
    slab.rotation.y = 0.25;
    slab.castShadow = true;
    root.add(slab);
    col.addCircle(cv.x + 3.1, cv.z + 1.4, 0.6);
    this.stored.push({
      id: "toCanyon", label: "前往 · 黑风峡谷（建议 LV.4）", kind: "portal",
      pos: new THREE.Vector3(cv.x, 0, cv.z), radius: 3.2,
      scenes: ["wilderness"],
    });

    // 战斗区界碑
    for (const z of this.wildZones) {
      const stele = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.1, 0.16), LP(0x8c8878, { roughness: 0.95 }));
      stele.position.set(z.pos.x, terrainHeight(z.pos.x, z.pos.z) + 0.55, z.pos.z);
      stele.rotation.y = rand(-0.4, 0.4);
      stele.castShadow = true;
      root.add(stele);
      col.addCircle(z.pos.x, z.pos.z, 0.3);
    }
  }

  /* ================= 黑风峡谷 ================= */
  private buildCanyon() {
    const root = this.canyon;
    const col = this.colCanyon;
    const avoid: KeepOut[] = [];

    const ground = buildGround(190, 170, terrainHeight, "canyon");
    root.add(ground);
    this.addMountains(root, 0x8a5a44, 82);

    // 刷新点：悍匪 / 弩手 / 头目
    this.canyonZones = [
      { id: "c1", pos: new THREE.Vector3(-13, 0, 8), radius: 4.5, kind: "brigand", level: 4, count: 3 },
      { id: "c2", pos: new THREE.Vector3(13, 0, 4), radius: 4.5, kind: "brigand", level: 4, count: 3 },
      { id: "c3", pos: new THREE.Vector3(-14, 0, -8), radius: 4.2, kind: "crossbow", level: 5, count: 2 },
      { id: "c4", pos: new THREE.Vector3(14, 0, -10), radius: 4.2, kind: "crossbow", level: 5, count: 2 },
      { id: "c5", pos: new THREE.Vector3(0, 0, -16), radius: 2.0, kind: "judge", level: 7, count: 1, elite: true },
    ];
    for (const z of this.canyonZones) avoid.push({ x: z.pos.x, z: z.pos.z, r: z.radius + 1.6 });

    // 峡谷最深处：幽冥古刹山门
    const gateZ2 = -33;
    for (const gx of [-3.8, 3.8]) {
      const h = 6.8;
      cyl(root, 0.32, 0.42, h, 6, LP(0x5a5e56, { roughness: 0.96 }), gx, h / 2, gateZ2);
      col.addCircle(gx, gateZ2, 0.46);
    }
    box(root, 9.6, 0.7, 1.0, LP(0x54584f), 0, 6.9, gateZ2);
    box(root, 2.8, 0.9, 0.2, LP(0x3a3e36), 0, 7.0, gateZ2 + 0.5);
    // 门洞里的幽蓝光门（可通行）
    const tPortal = createPortal(0x6ac8ff);
    tPortal.group.position.set(0, 0, gateZ2);
    tPortal.group.scale.setScalar(1.0);
    root.add(tPortal.group);
    this.portals.push(tPortal);
    for (let i = 0; i < 4; i++) {
      box(root, 5.4 - i * 0.5, 0.22, 0.9, LP(0x5e5a50), 0, 0.11 + i * 0.22, gateZ2 + 1.2 + i * 0.8);
    }
    const tglow = new THREE.PointLight(0x4aa8e8, 2.8, 13, 2);
    tglow.position.set(0, 4.8, gateZ2);
    root.add(tglow);
    this.stored.push({
      id: "toTemple", label: "幽冥古刹 · 山门", kind: "portal",
      pos: new THREE.Vector3(0, 0, gateZ2 + 1.6), radius: 3.6, scenes: ["canyon"],
    });
    avoid.push({ x: 0, z: gateZ2, r: 5 });

    const inZone = (x: number, z: number, pad = 0) =>
      this.canyonZones.some((k) => Math.hypot(x - k.pos.x, z - k.pos.z) < k.radius + pad);
    const blocked = (x: number, z: number, pad = 0) =>
      Math.hypot(x, z - 22) < 7 + pad || inZone(x, z, pad);

    // 祭坛（峡谷深处）
    const av = new THREE.Vector3(0, 0, -24);
    const altar = createRuinAltar();
    altar.group.position.set(av.x, terrainHeight(av.x, av.z), av.z);
    root.add(altar.group);
    this.altar = altar;
    col.addCircle(av.x, av.z, 4.1);
    avoid.push({ x: av.x, z: av.z, r: 7.4 });

    // 赤褐崖壁：三圈不同变体，围合出峡谷
    const cliffMat = LPVertex({ roughness: 0.97 });
    for (let v = 0; v < 3; v++) {
      const geo = createCliffGeometry(v * 13.7 + 5);
      const mesh = new THREE.InstancedMesh(geo, cliffMat, 22);
      mesh.castShadow = mesh.receiveShadow = true;
      const d = new THREE.Object3D();
      for (let k = 0; k < 22; k++) {
        const a = (k / 22) * TAU + rand(-0.09, 0.09) + v * 0.11;
        // 正北（-Z）留出通往幽冥古刹的山门缺口
        const da = Math.atan2(Math.sin(a + Math.PI / 2), Math.cos(a + Math.PI / 2));
        if (Math.abs(da) < 0.17) {
          d.position.set(0, -900, 0);
          d.scale.setScalar(0.001);
          d.updateMatrix();
          mesh.setMatrixAt(k, d.matrix);
          continue;
        }
        const r = 31 + v * 4.2 + rand(-2.0, 2.0);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const sc = rand(3.4, 6.2) - v * 0.35;
        d.position.set(x, terrainHeight(x, z) - 0.6, z);
        d.rotation.set(rand(-0.06, 0.06), rand(0, TAU), rand(-0.05, 0.05));
        d.scale.set(sc, sc * rand(0.8, 1.25), sc);
        d.updateMatrix();
        mesh.setMatrixAt(k, d.matrix);
        col.addCircle(x, z, sc * 0.42);
      }
      root.add(mesh);
    }

    // 内部巨石（掩体）
    for (let v = 0; v < 2; v++) {
      const geo = createDetailedRock(v * 5.3 + 2);
      const mat = LPVertex({ roughness: 0.96 });
      const mesh = new THREE.InstancedMesh(geo, mat, 12);
      mesh.castShadow = mesh.receiveShadow = true;
      const d = new THREE.Object3D();
      for (let k = 0; k < 12; k++) {
        let x = 0, z = 0, tries = 0;
        do {
          const a = rand(0, TAU), r = rand(8, 26);
          x = Math.cos(a) * r;
          z = Math.sin(a) * r;
          tries++;
        } while (blocked(x, z, 1.8) && tries < 26);
        const sc = rand(0.7, 2.0);
        d.position.set(x, terrainHeight(x, z) + 0.1, z);
        d.rotation.set(rand(-0.15, 0.15), rand(0, TAU), rand(-0.15, 0.15));
        d.scale.set(sc, sc * rand(0.7, 1.1), sc);
        d.updateMatrix();
        mesh.setMatrixAt(k, d.matrix);
        if (sc > 0.85) col.addCircle(x, z, sc * 0.72);
        avoid.push({ x, z, r: sc * 1.3 });
      }
      root.add(mesh);
    }

    // 枯木
    const deadGeo = createDeadTreeGeometry();
    const deadMat = LPVertex({ roughness: 0.96 });
    const dead = new THREE.InstancedMesh(deadGeo, deadMat, 30);
    dead.castShadow = dead.receiveShadow = true;
    for (let k = 0; k < 30; k++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rand(0, TAU), r = rand(9, 27);
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        tries++;
      } while (blocked(x, z, 1.4) && tries < 24);
      const dd = new THREE.Object3D();
      dd.position.set(x, terrainHeight(x, z) - 0.1, z);
      dd.rotation.set(rand(-0.05, 0.05), rand(0, TAU), rand(-0.05, 0.05));
      dd.scale.setScalar(rand(0.75, 1.35));
      dd.updateMatrix();
      dead.setMatrixAt(k, dd.matrix);
      col.addCircle(x, z, 0.32);
      avoid.push({ x, z, r: 1.2 });
    }
    root.add(dead);

    // 稀疏枯草（复用短草几何，色调偏黄）
    this.scatterCover(root, "canyon", avoid, [
      { geo: createTallGrassGeometry(), count: 520, rMin: 6, rMax: 34, scale: [0.7, 1.15], scaleY: [0.55, 0.95], sway: 0.5 },
      { geo: createFernGeometry(), count: 160, rMin: 8, rMax: 30, scale: [0.7, 1.1], scaleY: [0.7, 1.0], sway: 0.42 },
    ]);
    this.scatterPebbles(root, 220);

    // 风沙粒子
    const sandGeo = createSandGeometry();
    const sandMat = new THREE.MeshBasicMaterial({
      color: 0xe2c08a, transparent: true, opacity: 0.45, depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sandCount = 620;
    const sandMesh = new THREE.InstancedMesh(sandGeo, sandMat, sandCount);
    sandMesh.frustumCulled = false;
    const data: { p: THREE.Vector3; v: THREE.Vector3; s: number }[] = [];
    const sd = new THREE.Object3D();
    for (let k = 0; k < sandCount; k++) {
      const a = rand(0, TAU), r = rand(3, 34);
      const p = new THREE.Vector3(Math.cos(a) * r, terrainHeight(Math.cos(a) * r, Math.sin(a) * r) + rand(0.15, 5), Math.sin(a) * r);
      data.push({ p, v: new THREE.Vector3(rand(2.4, 4.2), rand(-0.2, 0.3), rand(-0.9, 0.9)), s: rand(0.6, 1.8) });
      sd.position.copy(p);
      sd.rotation.set(0, rand(0, TAU), 0);
      sd.scale.setScalar(data[k].s);
      sd.updateMatrix();
      sandMesh.setMatrixAt(k, sd.matrix);
    }
    root.add(sandMesh);
    this.sand = { mesh: sandMesh, data };

    // 入口：返回荒郊的传送阵
    const portal = createPortal(0xd8a657);
    portal.group.position.set(0, terrainHeight(0, 25.5), 25.5);
    root.add(portal.group);
    this.portals.push(portal);
    this.stored.push({
      id: "toWildFromCanyon", label: "返回 · 竹影荒郊", kind: "portal",
      pos: new THREE.Vector3(0, 0, 25.5), radius: 3.0,
      scenes: ["canyon"],
    });
    col.addCircle(1.9, 25.5, 0.55);

    // 入口界碑
    const stele = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.6, 0.24), LP(0x9a8570, { roughness: 0.95 }));
    stele.position.set(-1.9, terrainHeight(-1.9, 24.4) + 0.8, 24.4);
    stele.rotation.y = 0.35;
    stele.castShadow = true;
    root.add(stele);
    col.addCircle(-1.9, 24.4, 0.5);
  }

  /* ---------------- 辅助 ---------------- */
  /** 练功木桩：木柱 + 稻草躯干 + 横臂，纯装饰（受击靶由 EnemyManager 管） */
  private makeTrainingDummy() {
    const g = new THREE.Group();
    const wood = LP(0x8a6a44, { roughness: 0.92 });
    const straw = LP(0xc9a86a, { roughness: 0.95 });
    const rope = LP(0xd8c08a, { roughness: 0.95 });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.52, 0.16, 7), LP(0x6d5a42));
    base.position.y = 0.08;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 1.5, 6), wood);
    post.position.y = 0.83;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.23, 0.72, 7), straw);
    body.position.y = 1.02;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.15, 0.15), wood);
    arm.position.y = 1.2;
    g.add(base, post, body, arm);

    for (const y of [0.8, 1.22]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.028, 4, 10), rope);
      band.rotation.x = Math.PI / 2;
      band.position.y = y;
      g.add(band);
    }
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    return g;
  }

  /** 村口告示牌：木框 + 三张悬赏纸 */
  private makeNoticeBoard() {
    const g = new THREE.Group();
    const wood = LP(0x6f5334, { roughness: 0.94 });
    const paper = LP(0xe8ddc2, { roughness: 0.98 });
    for (const sx of [-0.92, 0.92]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.9, 5), wood);
      post.position.set(sx, 0.95, 0);
      g.add(post);
    }
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.25, 1.12, 0.1), LP(0x7d5d3a, { roughness: 0.92 }));
    board.position.y = 1.38;
    g.add(board);
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.66), paper);
      p.position.set(-0.68 + i * 0.68, 1.36 + (i === 1 ? 0.03 : -0.02), 0.057);
      p.rotation.z = (i - 1) * 0.05;
      g.add(p);
    }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.14, 0.24), LP(0x5a4326, { roughness: 0.95 }));
    cap.position.y = 2.0;
    g.add(cap);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    return g;
  }


  /** 双坡黛瓦屋顶：两片斜板 + 纵向瓦垄 + 正脊 + 垂脊 + 椽子头（原点在屋脊底部） */
  private folkRoof(g: THREE.Group, w: number, d: number, y: number, rise = 1.85) {
    gableRoof(g, 0, y, 0, w + 1.7, d + 1.7, rise);
  }

  /** 村长民居：青石台基 + 白墙 + 人字山墙 + 双坡黛瓦 + 门窗灯笼 */
  private makeFolkHouse() {
    const g = new THREE.Group();
    const W = 8.4, D = 6.4, H = 3.5;
    // 台基
    box(g, W + 1.4, 0.25, D + 1.4, LP(0x8b8b80, { roughness: 0.95 }), 0, 0.125, 0);
    box(g, W + 1.8, 0.1, D + 1.8, LP(0x9c9c90, { roughness: 0.95 }), 0, 0.28, 0);
    // 白墙
    box(g, W, H, D, LP(0xe6e0d0, { roughness: 0.95 }), 0, 0.3 + H / 2, 0);
    // 人字山墙（左右各一片，ExtrudeGeometry 三角形）
    const tri = new THREE.Shape();
    tri.moveTo(-D / 2, 0);
    tri.lineTo(D / 2, 0);
    tri.lineTo(0, 1.7);
    tri.closePath();
    const triGeo = new THREE.ExtrudeGeometry(tri, { depth: 0.3, bevelEnabled: false });
    for (const ex of [-1, 1]) {
      const m = new THREE.Mesh(triGeo, LP(0xe0dac9, { roughness: 0.95 }));
      m.rotation.y = Math.PI / 2;
      m.position.set(ex * (W / 2 - 0.15), 0.3 + H, 0);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    // 屋顶
    this.folkRoof(g, W, D, 0.3 + H + 0.05);
    // 门
    box(g, 1.9, 2.5, 0.16, LP(0x4a3220, { roughness: 0.92 }), 0, 1.55, D / 2 + 0.02);
    box(g, 0.8, 2.3, 0.06, LP(0x6b4a2e, { roughness: 0.9 }), -0.46, 1.55, D / 2 + 0.1);
    box(g, 0.8, 2.3, 0.06, LP(0x6b4a2e, { roughness: 0.9 }), 0.46, 1.55, D / 2 + 0.1);
    for (const sx of [-0.5, 0.5]) {
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), LP(0xc9a86a, { metalness: 0.5, roughness: 0.5 }));
      knob.position.set(sx, 1.55, D / 2 + 0.15);
      g.add(knob);
    }
    // 格栅花窗
    for (const sx of [-2.9, 2.9]) {
      box(g, 1.7, 1.4, 0.12, LP(0x4a3220, { roughness: 0.92 }), sx, 2.1, D / 2 + 0.02);
      for (let i = -2; i <= 2; i++) box(g, 0.07, 1.3, 0.14, LP(0x8a6a44, { roughness: 0.9 }), sx + i * 0.3, 2.1, D / 2 + 0.05);
      for (let i = -1; i <= 1; i++) box(g, 1.6, 0.06, 0.14, LP(0x8a6a44, { roughness: 0.9 }), sx, 2.1 + i * 0.42, D / 2 + 0.05);
    }
    // 门楣 + 小灯笼
    box(g, 2.6, 0.2, 0.3, LP(0x6b4a2e, { roughness: 0.92 }), 0, 2.92, D / 2 + 0.1);
    for (const sx of [-1.5, 1.5]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 7, 5), LP(0xffcf87, { emissive: 0xff9a3c, emissiveIntensity: 1.1, roughness: 0.6 }));
      lamp.scale.y = 1.25;
      lamp.position.set(sx, 2.55, D / 2 + 0.28);
      g.add(lamp);
      box(g, 0.02, 0.28, 0.02, LP(0x3a2a1e), sx, 2.82, D / 2 + 0.28);
    }
    g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    return g;
  }

  /** 青溪驿站：六柱木构歇山棚 + 牌匾 + 马厩 + 栓马桩 + 青布马车 */
  private makeVillageStation() {
    const g = new THREE.Group();
    const W = 10, D = 7.6;
    // 台基 + 碎石垫层
    box(g, W + 1.8, 0.2, D + 1.8, LP(0x8a8578, { roughness: 0.97 }), 0, 0.1, 0);
    box(g, W + 2.2, 0.06, D + 2.2, LP(0x9a9080, { roughness: 1 }), 0, 0.22, 0);
    // 六柱（3 × 2）
    for (const sx of [-W / 2 + 0.6, 0, W / 2 - 0.6]) {
      for (const sz of [-D / 2 + 0.6, D / 2 - 0.6]) {
        cyl(g, 0.15, 0.17, 3.4, 7, LP(0x5a4028, { roughness: 0.93 }), sx, 1.9, sz);
        cyl(g, 0.24, 0.28, 0.2, 8, LP(0x8b8b80, { roughness: 0.95 }), sx, 0.32, sz);
        // 斜撑雀替
        for (const dz of [-1, 1]) {
          const br = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.75), LP(0x4a3220, { roughness: 0.94 }));
          br.position.set(sx, 3.2, sz + dz * 0.32);
          br.rotation.x = dz * 0.7;
          br.castShadow = true;
          g.add(br);
        }
      }
    }
    // 横梁
    for (const sz of [-D / 2 + 0.6, D / 2 - 0.6]) {
      box(g, W - 0.6, 0.28, 0.24, LP(0x5a4028, { roughness: 0.93 }), 0, 3.62, sz);
    }
    for (const sx of [-W / 2 + 0.6, 0, W / 2 - 0.6]) {
      box(g, 0.22, 0.24, D - 0.8, LP(0x5a4028, { roughness: 0.93 }), sx, 3.62, 0);
    }
    // 双坡黛瓦顶
    this.folkRoof(g, W + 0.4, D + 0.6, 3.85, 1.45);
    // 牌匾（正面贴字，背面剔除）
    const face = new THREE.MeshStandardMaterial({
      map: createWoodPlaqueTexture("青溪驿站"), roughness: 0.86, metalness: 0.02,
      emissive: 0x120b06, emissiveIntensity: 0.12, flatShading: true,
    });
    const edge = new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 0.92, flatShading: true });
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.86, 0.12), [edge, edge, edge, edge, face, edge]);
    plaque.position.set(0, 3.05, D / 2 - 0.5);
    plaque.castShadow = true;
    g.add(plaque);
    // 拴马桩 + 气死风灯笼
    cyl(g, 0.12, 0.16, 2.2, 7, LP(0x6b4a2e, { roughness: 0.94 }), -W / 2 - 1.0, 1.1, D / 2 - 0.4);
    const horse = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.05, 4, 10, Math.PI), LP(0x8a6a44, { roughness: 0.9 }));
    horse.position.set(-W / 2 - 1.0, 2.12, D / 2 - 0.4);
    horse.rotation.y = Math.PI / 2;
    g.add(horse);
    cyl(g, 0.06, 0.08, 3.6, 6, LP(0x4a3220), W / 2 + 0.9, 1.8, D / 2 - 0.3);
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8), LP(0xffcf87, { emissive: 0xff9a3c, emissiveIntensity: 1.2, roughness: 0.6 }));
    glow.position.set(W / 2 + 0.9, 3.4, D / 2 - 0.3);
    g.add(glow);
    box(g, 0.44, 0.1, 0.44, LP(0x3a424a), W / 2 + 0.9, 3.68, D / 2 - 0.3);
    box(g, 0.34, 0.1, 0.34, LP(0x3a424a), W / 2 + 0.9, 3.12, D / 2 - 0.3);
    const lampLight = new THREE.PointLight(0xffb060, 1.6, 8, 2);
    lampLight.position.set(W / 2 + 0.9, 3.4, D / 2 - 0.3);
    g.add(lampLight);
    // 马厩：栏杆 + 马槽 + 草料
    const bx = -W / 2 - 2.6, bz = -1.2;
    for (let i = 0; i < 5; i++) {
      cyl(g, 0.07, 0.08, 1.2, 5, LP(0x5a4028), bx + i * 0.95, 0.6, bz);
      box(g, 0.9, 0.09, 0.09, LP(0x6b4a2e), bx + i * 0.95 + 0.45, 1.1, bz);
    }
    box(g, 4.4, 0.1, 0.09, LP(0x6b4a2e), bx + 1.9, 0.7, bz);
    // 马槽（木槽 + 干草）
    box(g, 2.2, 0.4, 0.7, LP(0x6b4a2e, { roughness: 0.93 }), bx + 1.9, 0.42, bz + 1.1);
    box(g, 1.9, 0.14, 0.5, LP(0xc9a04e, { roughness: 0.98 }), bx + 1.9, 0.56, bz + 1.1);
    for (let i = 0; i < 5; i++) {
      const hay = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 0), LP(0xd8b862, { roughness: 0.99 }));
      hay.position.set(bx + 1.2 + i * 0.34, 0.66 + rand(-0.03, 0.05), bz + 1.1 + rand(-0.14, 0.14));
      g.add(hay);
    }
    // 草料堆
    for (let i = 0; i < 3; i++) {
      const bale = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6), LP(0xc9a860, { roughness: 0.99 }));
      bale.position.set(bx + 0.4 + (i % 2) * 0.1, 0.4 + Math.floor(i / 2) * 0.5, bz - 1.2 - i * 0.7);
      bale.rotation.y = rand(-0.2, 0.2);
      bale.castShadow = true;
      g.add(bale);
    }
    // 江湖马车：青布车篷 + 双轮辐条 + 前伸车辕
    const cart = new THREE.Group();
    box(cart, 2.6, 0.16, 1.4, LP(0x6b4a2e), 0, 0.82, 0);
    box(cart, 2.5, 0.5, 1.3, LP(0x7a5a38), 0, 1.14, 0);
    // 车篷（半圆布篷）
    const canopy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.82, 0.82, 2.3, 10, 1, true, 0, Math.PI),
      LP(0x4a6a7a, { roughness: 0.95, side: THREE.DoubleSide })
    );
    canopy.rotation.z = Math.PI / 2;
    canopy.rotation.y = Math.PI / 2;
    canopy.position.set(0, 1.42, 0);
    canopy.castShadow = true;
    cart.add(canopy);
    // 篷骨
    for (const sx of [-1.0, 0, 1.0]) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.035, 4, 12, Math.PI), LP(0x8a6a44));
      rib.position.set(sx, 1.42, 0);
      rib.rotation.y = Math.PI / 2;
      cart.add(rib);
    }
    // 双轮（辐条）
    for (const [wx, wz] of [[-0.4, 0.76], [-0.4, -0.76]]) {
      const wheel = new THREE.Group();
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 5, 14), LP(0x4a3220));
      wheel.add(rim);
      for (let i = 0; i < 8; i++) {
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.2, 0.06), LP(0x6b4a2e));
        sp.rotation.z = (i / 8) * Math.PI;
        wheel.add(sp);
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.14, 8), LP(0x3a2a1e));
      hub.rotation.x = Math.PI / 2;
      wheel.add(hub);
      wheel.position.set(wx, 0.62, wz);
      wheel.rotation.y = Math.PI / 2;
      cart.add(wheel);
    }
    // 前伸车辕
    for (const dz of [-0.36, 0.36]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), LP(0x5a4028));
      pole.rotation.x = Math.PI / 2 - 0.08;
      pole.position.set(1.9, 0.86, dz);
      cart.add(pole);
    }
    box(cart, 0.5, 0.1, 0.9, LP(0x4a3220), 2.9, 0.86, 0);
    // 货箱
    box(cart, 0.7, 0.5, 0.6, LP(0x9a7a4a), -0.6, 1.5, 0.2);
    cart.position.set(1.2, 0.24, 2.4);
    cart.rotation.y = -0.25;
    cart.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    g.add(cart);
    g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.userData.noShadow) { m.castShadow = true; m.receiveShadow = true; } });
    return g;
  }

  /** 低矮木栅栏（院墙），留出南向门洞 */
  private makeFence(g: THREE.Group, cx: number, cz: number, w: number, d: number) {
    const h = 1.05;
    const post = (x: number, z: number) => {
      cyl(g, 0.07, 0.09, h, 5, LP(0x5a4028, { roughness: 0.94 }), x, h / 2, z);
    };
    const rail = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const ry = Math.atan2(x1 - x0, z1 - z0);
      for (const yy of [0.42, 0.8]) {
        box(g, 0.06, 0.08, len, LP(0x6b4a2e, { roughness: 0.93 }), (x0 + x1) / 2, yy, (z0 + z1) / 2, ry);
      }
    };
    // 北 / 东 / 西 三面 + 南面留门洞
    const n = Math.max(2, Math.round(w / 1.1));
    for (let i = 0; i <= n; i++) post(cx - w / 2 + (i * w) / n, cz - d / 2);
    for (let i = 0; i <= n; i++) post(cx - w / 2 + (i * w) / n, cz + d / 2);
    for (let i = 1; i < n; i++) post(cx - w / 2, cz - d / 2 + (i * d) / n), post(cx + w / 2, cz - d / 2 + (i * d) / n);
    rail(cx - w / 2, cz - d / 2, cx + w / 2, cz - d / 2);
    rail(cx - w / 2, cz - d / 2, cx - w / 2, cz + d / 2);
    rail(cx + w / 2, cz - d / 2, cx + w / 2, cz + d / 2);
    rail(cx - w / 2, cz + d / 2, cx - 2.2, cz + d / 2);
    rail(cx + 2.2, cz + d / 2, cx + w / 2, cz + d / 2);
    // 门柱
    for (const sx of [-2.2, 2.2]) {
      cyl(g, 0.12, 0.14, 1.6, 6, LP(0x4a3220), cx + sx, 0.8, cz + d / 2);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.24, 4), LP(0x3a424a));
      cap.position.set(cx + sx, 1.72, cz + d / 2);
      g.add(cap);
    }
    // 碰撞
    return { w, d };
  }

  /** 院内小物：石磨 / 水缸 / 簸箕 */
  private makeYardProps(g: THREE.Group, x: number, z: number) {
    // 石磨
    cyl(g, 0.62, 0.7, 0.42, 10, LP(0x8a8a80, { roughness: 0.95 }), x, 0.21, z);
    cyl(g, 0.55, 0.55, 0.2, 10, LP(0x9a9a90, { roughness: 0.95 }), x, 0.52, z);
    box(g, 0.9, 0.08, 0.1, LP(0x4a3220), x + 0.4, 0.66, z);
    cyl(g, 0.05, 0.05, 0.5, 5, LP(0x4a3220), x, 0.72, z);
    // 水缸
    cyl(g, 0.46, 0.38, 0.72, 10, LP(0x6a6a5e, { roughness: 0.9 }), x + 1.9, 0.36, z + 0.6);
    const wtr = new THREE.Mesh(new THREE.CircleGeometry(0.4, 12), LP(0x4a7a8a, { roughness: 0.25, metalness: 0.3, transparent: true, opacity: 0.85 }));
    wtr.rotation.x = -Math.PI / 2;
    wtr.position.set(x + 1.9, 0.66, z + 0.6);
    g.add(wtr);
    // 竹编簸箕（斜靠墙）
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.3, 0.12, 10, 1, true), LP(0xc9a860, { roughness: 0.97, side: THREE.DoubleSide }));
    basket.position.set(x - 1.4, 0.42, z + 0.5);
    basket.rotation.x = 0.5;
    g.add(basket);
  }

  private makeStoneLamp(cold = false) {
    const g = new THREE.Group(), stone = new GeoBuilder();
    const dark = 0x394353, trim = 0xad844e;
    stone.add(new THREE.CylinderGeometry(0.28, 0.39, 0.23, 6), dark, [0, 0.115, 0]);
    stone.add(new THREE.CylinderGeometry(0.12, 0.16, 1, 6), 0x767979, [0, 0.72, 0]);
    stone.add(new THREE.CylinderGeometry(0.36, 0.17, 0.2, 6), dark, [0, 1.18, 0]);
    stone.add(new THREE.BoxGeometry(0.55, 0.065, 0.55), trim, [0, 1.29, 0]);
    for (const x of [-0.2, 0.2]) for (const z of [-0.2, 0.2]) {
      stone.add(new THREE.BoxGeometry(0.07, 0.5, 0.07), dark, [x, 1.54, z]);
    }
    stone.add(chineseRoof(4, 0.54, 0.36, 1.76, 0.12), dark, [0, 0, 0], [0, Math.PI / 4, 0]);
    stone.add(new THREE.OctahedronGeometry(0.114), trim, [0, 2.16, 0]);
    const frame = new THREE.Mesh(stone.build(), LPVertex({ side: THREE.DoubleSide }));
    frame.castShadow = frame.receiveShadow = true;
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.366, 0.46, 0.366),
      LP(0xffedc9, { emissive: cold ? 0x31bcff : 0xff9232, emissiveIntensity: 2.5 }));
    light.position.y = 1.54;
    g.add(frame, light);
    return g;
  }

  private addMountains(root: THREE.Group, color: number, dist: number) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU + rand(-0.08, 0.08);
      const r = dist + rand(-8, 8);
      const h = rand(14, 32);
      const g = new THREE.ConeGeometry(rand(9, 20), h, randInt(4, 6), 1);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.5, fog: false,
      }));
      m.position.set(Math.cos(a) * r, h * 0.36 - 3, Math.sin(a) * r);
      m.rotation.y = rand(0, TAU);
      root.add(m);
    }
  }

  private scatterBushes(
    root: THREE.Group, count: number, rMin: number, rMax: number,
    reject?: (x: number, z: number) => boolean
  ) {
    const geo = createBushGeometry();
    const mesh = new THREE.InstancedMesh(geo, LPVertex({ roughness: 0.95 }), count);
    mesh.castShadow = mesh.receiveShadow = true;
    const d = new THREE.Object3D();
    for (let k = 0; k < count; k++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rand(0, TAU), r = rand(rMin, rMax);
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        tries++;
      } while (reject && reject(x, z) && tries < 20);
      d.position.set(x, terrainHeight(x, z) - 0.05, z);
      d.rotation.set(0, rand(0, TAU), 0);
      d.scale.setScalar(rand(0.7, 1.5));
      d.updateMatrix();
      mesh.setMatrixAt(k, d.matrix);
    }
    root.add(mesh);
  }

  private scatterRocks(
    root: THREE.Group, count: number, rMin: number, rMax: number,
    col: CollisionWorld, avoid: KeepOut[]
  ) {
    const geo = createDetailedRock(3.1);
    const mesh = new THREE.InstancedMesh(geo, LPVertex({ roughness: 0.96 }), count);
    mesh.castShadow = mesh.receiveShadow = true;
    const d = new THREE.Object3D();
    for (let k = 0; k < count; k++) {
      const a = rand(0, TAU), r = rand(rMin, rMax);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      d.position.set(x, terrainHeight(x, z) + 0.1, z);
      d.rotation.set(0, rand(0, TAU), 0);
      const s = rand(0.5, 1.2);
      d.scale.set(s, s * 0.8, s);
      d.updateMatrix();
      mesh.setMatrixAt(k, d.matrix);
      col.addCircle(x, z, 0.8 * s);
      avoid.push({ x, z, r: s * 1.6 });
    }
    root.add(mesh);
  }

  /** 无碰撞的小石子，铺在草地与路缘 */
  private scatterPebbles(root: THREE.Group, count: number) {
    const geo = createDetailedRock(11.3);
    const mesh = new THREE.InstancedMesh(geo, LPVertex({ roughness: 0.97 }), count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const d = new THREE.Object3D();
    for (let k = 0; k < count; k++) {
      const a = rand(0, TAU), r = Math.sqrt(rand(25, 45 * 45));
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const s = rand(0.1, 0.26);
      d.position.set(x, terrainHeight(x, z) + s * 0.35, z);
      d.rotation.set(rand(-0.4, 0.4), rand(0, TAU), rand(-0.4, 0.4));
      d.scale.set(s, s * 0.7, s);
      d.updateMatrix();
      mesh.setMatrixAt(k, d.matrix);
    }
    root.add(mesh);
  }

  /** 四层地被植物：短草 / 高草 / 野花 / 蕨类 */
  private scatterCover(root: THREE.Group, mode: "village" | "wilderness" | "canyon", avoid: KeepOut[], specs: CoverSpec[]) {
    const rLimit = mode === "village" ? 42 : 46;
    for (const spec of specs) {
      const { mesh } = createCoverLayer(spec.geo, spec.count, {
        rMin: spec.rMin,
        rMax: spec.rMax,
        scale: spec.scale,
        scaleY: spec.scaleY,
        sway: spec.sway,
        castShadow: spec.castShadow ?? false,
        wind: this.windUniforms,
        accept: (x, z) => {
          if (Math.hypot(x, z) > rLimit) return false;
          const m = groundMask(x, z, mode);
          if (m.green < 0.62) return false;
          for (const k of avoid) {
            if (Math.hypot(x - k.x, z - k.z) < k.r) return false;
          }
          return true;
        },
      });
      root.add(mesh);
    }
  }


  /* ================= 天工城 ================= */
  private buildCapital() {
    const out = buildCapitalCity(this.capital, this.colCapital);
    this.capitalFx = out;
    for (const it of out.interactables) {
      this.stored.push({ ...it, kind: it.kind as Interactable["kind"] });
    }
    for (const rig of out.npcs) this.npcs.push(rig);
    this.platforms = CAPITAL_PLATFORMS.slice();
    // 演武场三具试炼木桩（靶子由 EnemyManager 生成）
    for (const d of CAPITAL_DUMMY_POINTS) {
      const v = makeCapitalDummyVisual(d.kind);
      v.position.set(d.x, 0, d.z);
      v.rotation.y = Math.atan2(-d.x, -d.z);
      this.capital.add(v);
    }
  }

  /* ================= 幽冥古刹 ================= */
  private buildTemple() {
    const root = this.temple;
    const col = this.colTemple;

    // 风化裂纹青石地面
    const ground = new THREE.Mesh(new THREE.CircleGeometry(44, 48), LP(0x46504c, { roughness: 0.98 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    root.add(ground);
    for (let i = 0; i < 30; i++) {
      const a = rand(0, TAU), r = rand(5, 41);
      const crack = new THREE.Mesh(new THREE.PlaneGeometry(rand(1.4, 4.4), rand(0.07, 0.16)), LP(0x2c342f));
      crack.rotation.x = -Math.PI / 2;
      crack.rotation.z = rand(0, TAU);
      crack.position.set(Math.cos(a) * r, 0.02, Math.sin(a) * r);
      root.add(crack);
    }
    // 古刹地面是平的，不采样野外起伏。
    root.add(createStonePavement(-4.5, 4.5, -36, 32, 1.5, (x) => Math.abs(x) < 4.5, 0x546674, () => 0));
    this.templeInlay.position.set(0, 0.077, -29);
    root.add(this.templeInlay);

    // ---- 山门（z = 30）：残破石牌坊 ----
    const gateZ = 30;
    for (const gx of [-6, -2.2, 2.2, 6]) {
      const h = gx === 0 ? 8 : 7;
      cyl(root, 0.28, 0.34, h, 6, LP(0x5a5e56, { roughness: 0.96 }), gx, h / 2, gateZ);
      cyl(root, 0.44, 0.5, 0.4, 6, LP(0x4a4e46), gx, 0.2, gateZ);
      col.addCircle(gx, gateZ, 0.42);
    }
    box(root, 13, 0.6, 0.8, LP(0x5a5e56, { roughness: 0.96 }), 0, 6.6, gateZ);
    // 断掉的横枋
    box(root, 5.6, 0.5, 0.7, LP(0x54584f), -4.2, 7.4, gateZ, 0.04);
    // 匾额（残）
    box(root, 3.4, 1.0, 0.16, LP(0x3a3e36), 0, 7.5, gateZ + 0.42);

    // ---- 两侧残垣（朱红剥落） ----
    const ruins: [number, number, number, number, number][] = [
      [-12, 22, 9, 3.4, 0.28], [12, 20, 7, 4.2, -0.18],
      [-16, 2, 10, 3.0, 0.1], [16, -2, 9, 3.6, -0.12],
      [-14, -18, 8, 2.6, 0.22], [14, -20, 10, 4.0, -0.2],
      [-20, -34, 7, 2.4, 0.34], [19, -36, 8, 3.0, -0.3],
    ];
    for (const [rx, rz, rw, rh, rot] of ruins) {
      box(root, rw, rh, 0.7, LP(0x6a3a32, { roughness: 0.95 }), rx, rh / 2, rz, rot);
      // 剥落的白灰层
      box(root, rw * 0.7, rh * 0.5, 0.74, LP(0x8a8072, { roughness: 0.97 }), rx + 0.3, rh * 0.35, rz, rot);
      col.addBox(rx, rz, rw / 2, 0.5, rot);
    }

    // ---- 倾倒的残破石佛 ----
    const buddha = (bx: number, bz: number, rot: number, fallen: boolean) => {
      const b = new THREE.Group();
      if (fallen) {
        // 倒地：头 + 身躯横躺
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.0, 3.2, 8), LP(0x7a7a6e, { roughness: 0.97 }));
        body.rotation.z = Math.PI / 2;
        body.position.set(0, 0.8, 0);
        const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.72, 1), LP(0x84847a, { roughness: 0.97 }));
        head.position.set(1.7, 0.7, 0);
        b.add(body, head);
      } else {
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 0.8, 8), LP(0x6a6a60, { roughness: 0.97 }));
        seat.position.y = 0.4;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.92, 2.2, 8), LP(0x7a7a6e, { roughness: 0.97 }));
        body.position.y = 1.9;
        const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.52, 1), LP(0x84847a, { roughness: 0.97 }));
        head.position.y = 3.25;
        // 缺一臂
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.2, 6), LP(0x7a7a6e));
        arm.position.set(0.8, 2.1, 0);
        arm.rotation.z = -0.5;
        b.add(seat, body, head, arm);
      }
      b.position.set(bx, 0, bz);
      b.rotation.y = rot;
      b.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      root.add(b);
      col.addBox(bx, bz, fallen ? 1.8 : 1.1, fallen ? 0.9 : 1.1, rot);
    };
    buddha(-16, 12, 0.5, true);
    buddha(15, 10, -0.6, false);
    buddha(-18, -14, 0.9, true);
    buddha(17, -26, -0.4, false);

    // ---- 经幢 ----
    for (const [sx, sz] of [[-7.4, 16], [7.4, 14], [-6.8, -12], [6.8, -14]]) {
      const g2 = new THREE.Group();
      cyl(g2, 0.42, 0.5, 0.5, 8, LP(0x5e6258), 0, 0.25, 0);
      put(g2, new THREE.CylinderGeometry(0.3, 0.34, 3.0, 8), LP(0x6e7268, { roughness: 0.96 }), 0, 2.0, 0);
      box(g2, 0.9, 0.9, 0.9, LP(0x767a70), 0, 3.7, 0);
      put(g2, new THREE.ConeGeometry(0.5, 0.9, 8), LP(0x5e6258), 0, 4.6, 0);
      // 经文刻痕
      for (let i = 0; i < 5; i++) {
        box(g2, 0.5, 0.06, 0.36, LP(0x4a4e44), 0, 1.0 + i * 0.5, 0.16);
      }
      g2.position.set(sx, 0, sz);
      g2.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; } });
      root.add(g2);
      col.addCircle(sx, sz, 0.6);
    }

    // ---- 幽蓝石灯 ----
    for (const [lx, lz] of [[-9, 22], [9, 20], [-9, 4], [9, 2], [-8, -18], [8, -20]]) {
      const lamp = this.makeStoneLamp(true);
      lamp.position.set(lx, 0, lz);
      root.add(lamp);
      const glow = new THREE.PointLight(0x4aa8e8, 2.2, 9, 2);
      glow.position.set(lx, 1.7, lz);
      root.add(glow);
      this.templeFires.push({ light: glow, base: 2.2 });
      col.addCircle(lx, lz, 0.36);
    }

    // ---- 枯树 ----
    for (const [tx, tz] of [[-26, 6], [26, -8], [-24, -30], [24, 26]]) {
      const t = new THREE.Group();
      cyl(t, 0.3, 0.55, 5.2, 6, LP(0x3a3228, { roughness: 0.97 }), 0, 2.6, 0);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.4;
        const br = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.13, 2.6, 5), LP(0x3a3228));
        br.position.set(Math.cos(a) * 0.7, 4.2 + i * 0.28, Math.sin(a) * 0.7);
        br.rotation.z = Math.cos(a) * 0.75;
        br.rotation.x = -Math.sin(a) * 0.75;
        t.add(br);
      }
      t.position.set(tx, 0, tz);
      t.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
      root.add(t);
      col.addCircle(tx, tz, 0.6);
    }

    // ---- 大雄宝殿废墟（z = -45） ----
    const bx = 0, bz = -45;
    box(root, 24, 1.0, 18, LP(0x565a50, { roughness: 0.97 }), bx, 0.5, bz);
    box(root, 21, 0.25, 15, LP(0x62665c), bx, 1.1, bz);
    // 断柱
    for (const [cx, cz, ch] of [[-8, -8, 5.2], [8, -8, 3.4], [-8, 6, 2.2], [8, 6, 4.6], [-3, -8, 1.4], [3, 6, 1.8]]) {
      cyl(root, 0.52, 0.6, ch, 8, LP(0x6a6658, { roughness: 0.96 }), bx + cx, 1.0 + ch / 2, bz + cz);
      col.addCircle(bx + cx, bz + cz, 0.66);
    }
    // 残墙
    box(root, 16, 2.6, 0.7, LP(0x6a3a32), bx, 2.3, bz - 8.4);
    box(root, 9, 1.6, 0.7, LP(0x6a3a32), bx - 6, 1.8, bz + 8.4, 0.06);
    col.addBox(bx, bz - 8.4, 8, 0.5);
    // 佛像残躯（无头）
    put(root, new THREE.CylinderGeometry(0.9, 1.4, 3.0, 8), LP(0x7a7a6e, { roughness: 0.97 }), bx, 2.6, bz);
    put(root, new THREE.IcosahedronGeometry(0.7, 1), LP(0x84847a), bx + 2.6, 1.6, bz + 2.4);
    // 石香炉
    cyl(root, 1.1, 1.3, 1.0, 8, LP(0x5a5e54), bx, 1.6, bz + 5);
    for (let i = 0; i < 3; i++) {
      const inc = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.6, 5), LP(0x8a3a2a));
      inc.position.set(bx - 0.5 + i * 0.5, 2.35, bz + 5);
      root.add(inc);
    }
    col.addCircle(bx, bz + 5, 1.4);
    col.addBox(bx, bz, 12, 9);

    // 中庭与大雄宝殿的冷光（避免整体过暗）
    for (const [lx, ly, lz, inten, dist] of [[0, 9, 12, 3.2, 34], [0, 10, -30, 2.8, 38], [-16, 7, -8, 1.8, 22], [16, 7, 0, 1.6, 22]]) {
      const l = new THREE.PointLight(0x8ab8d8, inten, dist, 2);
      l.position.set(lx, ly, lz);
      root.add(l);
    }

    // 山门交互（回峡谷 / 提示）
    // 山门：可直接返回黑风峡谷的传送法阵
    const back = createPortal(0x6ac8ff);
    back.group.position.set(0, 0, 26.6);
    root.add(back.group);
    this.portals.push(back);
    this.stored.push({
      id: "templeGate", label: "返回 · 黑风峡谷", kind: "portal",
      pos: new THREE.Vector3(0, 0, 26.6), radius: 4.4,
      scenes: ["temple"],
    });

    // ---- 枯叶 / 纸灰粒子 ----
    const leafCount = 240;
    const pos = new Float32Array(leafCount * 3);
    for (let i = 0; i < leafCount; i++) {
      pos[i * 3] = rand(-42, 42);
      pos[i * 3 + 1] = rand(0.4, 24);
      pos[i * 3 + 2] = rand(-42, 42);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0x9a8a6a, size: 0.16, transparent: true, opacity: 0.72, depthWrite: false,
    }));
    root.add(pts);
    this.templeLeaves = pts;

    // ---- 刷怪区 ----
    this.templeZones = [
      { id: "t1", pos: new THREE.Vector3(-12, 0, 12), radius: 5, kind: "monk", level: 8, count: 2 },
      { id: "t2", pos: new THREE.Vector3(13, 0, 4), radius: 5, kind: "monk", level: 8, count: 2 },
      { id: "t3", pos: new THREE.Vector3(-14, 0, -6), radius: 5, kind: "taoist", level: 9, count: 2 },
      { id: "t4", pos: new THREE.Vector3(15, 0, -14), radius: 5, kind: "taoist", level: 9, count: 2 },
      { id: "t5", pos: new THREE.Vector3(0, 0, -24), radius: 4, kind: "bronze", level: 10, count: 1, elite: true },
      { id: "t6", pos: new THREE.Vector3(-9, 0, -34), radius: 4.5, kind: "monk", level: 9, count: 2 },
    ];
  }

  /* ---------------- 场景切换 ---------------- */
  setScene(id: SceneId, silent = false) {
    this.current = id;
    this.village.visible = id === "village";
    this.wild.visible = id === "wilderness";
    this.canyon.visible = id === "canyon";
    this.capital.visible = id === "capital";
    this.temple.visible = id === "temple";
    this.playRadius = id === "village" ? 33 : id === "capital" ? 72 : id === "temple" ? 38 : 38;
    setFlatGround(id === "capital" ? 88 : id === "temple" ? 60 : 0);
    this.platforms = id === "capital" ? CAPITAL_PLATFORMS.slice() : [];
    this.interactables = this.stored.filter((it) => (it.scenes ?? ["village"]).includes(id));
    this.collision.dynamic.length = 0;
    this.applyMood(id);
    void silent;
  }

  /** 每个场景的环境气氛：雾色 / 浓度 / 天色 */
  private applyMood(id: SceneId) {
    const fog = this.scene.fog as THREE.FogExp2 | null;
    const bg = this.scene.background as THREE.Color | null;
    if (id === "canyon") {
      bg?.setHex(0xc79a72);
      if (fog) { fog.color.setHex(0xcfa87c); fog.density = 0.0092; }
    } else if (id === "capital") {
      bg?.setHex(0xd9d2c2);
      if (fog) { fog.color.setHex(0xe0d8c6); fog.density = 0.0026; }
    } else if (id === "temple") {
      bg?.setHex(0x2a3436);
      if (fog) { fog.color.setHex(0x293c55); fog.density = 0.017; }
    } else if (id === "wilderness") {
      bg?.setHex(0xd7dfdb);
      if (fog) { fog.color.setHex(0xd8e0dc); fog.density = 0.0045; }
    } else {
      bg?.setHex(0xdde4de);
      if (fog) { fog.color.setHex(0xdde4de); fog.density = 0.0032; }
    }
  }

  /** 天工城逐点碰撞/登台自检（DEV，F11） */
  capitalSelfTest(): void {
    if (this.current !== "capital") return;
    const lines: string[] = [];
    const P = (label: string, x: number, z: number, eh: number, blocked: boolean) => {
      const t = new THREE.Vector3(x, 0, z);
      this.collision.resolve(t, 0.42, false);
      const moved = Math.hypot(t.x - x, t.z - z);
      const h = this.groundAt(x, z);
      const okH = Math.abs(h - eh) < 0.16;
      const okB = blocked ? moved > 0.05 : moved < 0.06;
      lines.push(`${okH && okB ? "OK" : "XX"} ${label.padEnd(14)} h=${h.toFixed(2)} exp=${eh.toFixed(2)} mv=${moved.toFixed(2)}`);
    };
    P("forge-base", -34, 34, 0.62, false);
    P("forge-step", -34, 41.6, 0.3, false);
    P("forge-wall", -34, 29.6, 0.62, true);
    P("inn-base", 32, 31, 0.5, false);
    P("inn-wall", 32, 24.2, 0.5, true);
    P("escort-yard", 46, 52, 0.12, false);
    P("escort-innerE", 57.2, 46, 0.12, false);
    P("escort-wallE", 58.3, 46, 0.12, true);
    P("escort-innerW", 34.8, 46, 0.12, false);
    P("lib-base", -34, -27.5, 0.7, false);
    P("lib-wall", -34, -39.2, 0.7, true);
    P("clinic-base", -20, -42.2, 0.44, false);
    P("gym-base", 42, -34.4, 0.72, false);
    P("gym-wall", 42, -48.4, 0.72, true);
    P("arena-top", 26, -24, 0.95, false);
    P("station", 9.4, -55, 0.3, false);
    P("dummy", 50, -20, 0.14, false);
    P("road", 0, 40, 0, false);
    P("wallN", 30, 76, 0, true);
    P("plaza", 0, 0, 0.3, false);
    const div = document.createElement("pre");
    div.style.cssText = "position:fixed;left:10px;top:10px;z-index:99999;background:rgba(0,0,0,.88);color:#9fe8a0;font:12px/1.55 monospace;padding:10px 14px;max-height:92vh;overflow:auto;white-space:pre;pointer-events:none";
    div.textContent = `CAPITAL SELF-TEST\n${lines.join("\n")}`;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 30000);
  }

  /** 碰撞自检（DEV）：把几个有代表性的点塞进障碍里，看是否被推出 */
  selfTest(): string {
    const col = this.collision;
    const t = new THREE.Vector3();
    const probe = (label: string, x: number, z: number) => {
      t.set(x, 0, z);
      const hit = col.resolve(t, 0.42, false);
      return `${label}${hit ? "+" : "-"}${Math.hypot(t.x - x, t.z - z).toFixed(2)}`;
    };
    const parts = this.current === "village"
      ? [probe("房", -15, -5), probe("柱", -6.06, -7.82), probe("墙", 12.6, -8.59), probe("石", 7.6, 7.6)]
      : [probe("碑", 1.9, 25.5), probe("碑", 1.9, -22.5)];
    return `col ${col.staticCount}/${col.dynamic.length} dyn ${parts.join(" ")}`;
  }

  /** 当前场景所有可交互对象 */
  getInteractables(): Interactable[] {
    return this.interactables;
  }

  update(dt: number) {
    this.time += dt;
    this.windUniforms.uTime.value = this.time;

    // NPC 呼吸 / 发尾 / 衣摆（速度为零 → 原地轻微摆动）
    for (const n of this.npcs) n.updateSecondary(dt, this.idleVel, false, 0);

    this.capitalFx?.update(dt, this.time);

    // 古刹：鬼火呼吸 + 纸灰飘落
    if (this.current === "temple") {
      for (const f of this.templeFires) {
        f.light.intensity = f.base * (0.82 + Math.sin(this.time * 2.6 + f.light.position.x) * 0.18);
      }
      if (this.templeLeaves) {
        const attr = this.templeLeaves.geometry.getAttribute("position") as THREE.BufferAttribute;
        for (let i = 0; i < attr.count; i++) {
          let y = attr.getY(i) - dt * (0.5 + (i % 5) * 0.12);
          let x = attr.getX(i) + Math.sin(this.time * 0.7 + i * 0.6) * dt * 0.45;
          if (y < 0) {
            y = 22 + rand(0, 4);
            x = rand(-42, 42);
          }
          attr.setY(i, y);
          attr.setX(i, x);
        }
        attr.needsUpdate = true;
      }
    }

    // 灯笼摇曳
    for (const l of this.lanterns) {
      l.pivot.rotation.z = Math.sin(this.time * 1.6 + l.phase) * 0.09;
      l.pivot.rotation.x = Math.cos(this.time * 1.3 + l.phase) * 0.06;
      l.light.intensity = 12 + Math.sin(this.time * 3.4 + l.phase) * 3;
    }

    // 炉火闪烁
    if (this.forgeRefs && this.fireLight) {
      const f = 0.72 + Math.sin(this.time * 9.1) * 0.12 + Math.sin(this.time * 21.7) * 0.07;
      this.forgeRefs.light.intensity = 14 * f + 4;
      for (const m of this.forgeRefs.fire) {
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = 1.7 + f * 0.9;
      }
    }

    // 祭坛符文与风沙
    if (this.altar) {
      this.altar.ring.rotation.z += dt * 0.5;
      const pulse = 0.24 + Math.sin(this.time * 1.9) * 0.1;
      (this.altar.ring.material as THREE.MeshBasicMaterial).opacity = pulse;
      (this.altar.glow.material as THREE.MeshBasicMaterial).opacity = pulse * 0.25;
    }
    if (this.current === "canyon" && this.sand) {
      const d = this.dummySand;
      const { mesh, data } = this.sand;
      for (let i = 0; i < data.length; i++) {
        const it = data[i];
        it.p.addScaledVector(it.v, dt);
        if (it.p.x > 36 || it.p.z > 36 || it.p.x < -36 || it.p.z < -36) {
          it.p.set(rand(-34, 10), rand(0.2, 5), rand(-34, 34));
        }
        d.position.copy(it.p);
        d.rotation.set(0, Math.atan2(it.v.x, it.v.z), 0);
        d.scale.setScalar(it.s);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // 传送光圈
    for (const p of this.portals) {
      p.runes.rotation.z += dt * 0.9;
      p.ring.scale.setScalar(1 + Math.sin(this.time * 2.2) * 0.05);
      const mat = p.ring.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.4 + Math.sin(this.time * 2.6) * 0.14;
    }
  }
}
