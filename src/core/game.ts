import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

import { Environment } from "./world";
import { SceneManager, CAPITAL_DUMMY_POINTS, DUMMY_POINTS, type Interactable, type SceneId } from "./scene";
import { Effects, RibbonTrail } from "./effects";
import { Player } from "./player";
import { EnemyManager, ProjectileSystem, type Enemy } from "./combat";
import { LootSystem } from "./loot";
import { WuxiaUI } from "../ui/wuxiaUI";
import { RPCPanels } from "../ui/rpgUI";
import { audio } from "./audio";
import {
  activeWeapon, addToInventory, gameStore, makeItem, makePracticeItems, makeStarterItems, equipItem, setActiveSlot,
  type WeaponItem,
} from "./items";
import { WEAPONS, RARITY, type WeaponId, type Rarity } from "./palette";
import { swapWeapon } from "./skills";
import { castArtBasic, castArtSlot, castArtUltimate } from "./artSkills";
import { reduceArtCds, resetArtCds, tickArts } from "./arts";
import { JUNZITANG_CD_CUT, activeInternal } from "./InternalArtsConfig";
import { createArrowGeometry, createShurikenGeometry, createClawHeadGeometry } from "./meshFactory";
import { clamp, damp, rand, terrainHeight, TAU } from "./mathx";
import {
  addCultivation, addExp, applySave, clearMirror, clearSave, cultivationFromKill, migrateSave, newGameState,
  readMirror, rpgStore, saveGame, saveMirror, questKill, sceneName,
  type QuestTarget, type SaveData,
} from "./rpg";
import { StunHalos } from "./status";
import { EncounterSystem } from "./encounter";
import { ComboSystem } from "./ComboSystem";
import { RESONANCE, resonanceOf, type ResonanceDef } from "./resonance";
import { tickBuffs } from "./buff";
import { thunderCrit } from "./xinfa";
import { api, ApiError } from "./api";
import { addSchoolRep, tryScrollDrop } from "./school";
import { ART_BY_ID } from "./SchoolsAndArtsConfig";

/* ---------------- 输入辅助 ---------------- */
/** 焦点在输入类元素上时，全局键位必须让行：否则验证码的 1/2、密码里的 b/f/c 会被 preventDefault 吞掉 */
function isTypeField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/* ---------------- 极简调度器 ---------------- */
export class Scheduler {
  private tasks: { t: number; fn: () => void }[] = [];
  after(delay: number, fn: () => void) {
    this.tasks.push({ t: delay, fn });
  }
  update(dt: number) {
    for (let i = this.tasks.length - 1; i >= 0; i--) {
      const task = this.tasks[i];
      task.t -= dt;
      if (task.t <= 0) {
        this.tasks.splice(i, 1);
        task.fn();
      }
    }
  }
  isEmpty() { return this.tasks.length === 0; }
  clear() { this.tasks.length = 0; }
}

export interface Mover {
  obj: THREE.Object3D;
  dispose?: () => void;
  update: (dt: number) => boolean;
}

const CAM_OFFSET = new THREE.Vector3(13.5, 17.5, 13.5);
/** 黑风寨主出生点（峡谷祭坛前） */
const BOSS_POINT = new THREE.Vector3(2.2, 0, -20);
/** 大殿本身有碰撞，禅师立于殿前。 */
const TEMPLE_BOSS_POINT = new THREE.Vector3(0, 0, -32);

export class Game {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bloom: UnrealBloomPass;

  env: Environment;
  scenes: SceneManager;
  effects: Effects;
  player: Player;
  enemies: EnemyManager;
  projectiles: ProjectileSystem;
  loot: LootSystem;
  stunHalos: StunHalos;
  encounters: EncounterSystem;
  ui: WuxiaUI;
  panels: RPCPanels;
  audio = audio;
  scheduler = new Scheduler();
  movers: Mover[] = [];
  /** 双兵连携 / 切招派生 */
  combo = new ComboSystem();
  /** 当前双兵共鸣 */
  resonance: ResonanceDef = RESONANCE.misc;
  /** 战意 0~100，满可放江湖绝学 */
  rage = 0;
  /** 江湖绝学冷却 */
  artCd = 0;

  time = 0;
  hitstop = 0;
  shake = 0;
  paused = true;
  started = false;
  traveling = false;
  /** 当前登录账号（由 AuthUI 写入，仅用于界面展示） */
  accountEmail: string | null = null;

  ultCd = 0;
  basicCd = 0;
  /** 连携/势带来的临时伤害倍率（skills.T 读取） */
  dmgMul = 1;
  comboTimer = 0;
  comboIdx = 0;
  comboSide = 1;
  trailTimer = 0;
  /** 踏雪无痕：下一次命中的强化标记（由 basicAttack 置位） */
  snowArmed = false;
  stealthActive = 0;
  private stealthOn = false;

  aimPoint = new THREE.Vector3(0, 0, 6);
  aimAngle = 0;
  private dbgZone = 0;
  trail: RibbonTrail;
  arrowGeo = createArrowGeometry();

  clawHead: THREE.Mesh;
  chain: THREE.InstancedMesh;
  clawVisible = false;
  clawPos = new THREE.Vector3();
  chainSwing = 0;
  clawGrappleT = 0;
  private chainDummy = new THREE.Object3D();

  private keys = new Set<string>();
  private mouse = new THREE.Vector2(0, 0);
  private ndc = new THREE.Vector2(0, 0);
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  leftDown = false;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private cameraTarget = new THREE.Vector3();
  private zoom = 1;
  private camZoomDyn = 1;
  clock = new THREE.Clock();
  private onResize = () => this.resize();

  nearInteract: Interactable | null = null;
  nearEncounter = false;

  // 调试
  fps = 60;
  pointerDowns = 0;
  attacks = 0;
  hits = 0;
  /** 木桩练功：累计命中次数 / 修为奖励冷却 / 上次提示时间（防刷） */
  trainHits = 0;
  trainCd = 0;
  trainToastT = -99;
  previewMode = false;
  outlineOn = true;
  private dbgT = 0;
  private dbgEl: HTMLElement | null = null;

  constructor() {
    const canvas = document.getElementById("game") as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 420);
    this.camera.position.copy(CAM_OFFSET);
    this.camera.lookAt(0, 1, 0);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.48, 0.72, 0.86
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    const fxaa = new ShaderPass(FXAAShader);
    fxaa.setSize = (w, h) => fxaa.uniforms.resolution.value.set(1 / w, 1 / h);
    this.composer.addPass(fxaa);

    this.env = new Environment(this.scene);
    this.scenes = new SceneManager(this.scene);
    this.effects = new Effects(this.scene);
    this.trail = this.effects.trail(0xdfefff, 0.2);
    this.setupStore();
    this.enemies = new EnemyManager(this);
    this.dbgEl = document.getElementById("debug");
    this.projectiles = new ProjectileSystem(this, this.arrowGeo, createShurikenGeometry());
    this.player = new Player(this);
    this.loot = new LootSystem(this);
    this.stunHalos = new StunHalos(this.scene, 18);
    this.encounters = new EncounterSystem(this);
    this.ui = new WuxiaUI(this);
    this.panels = new RPCPanels(this);

    // 飞爪模型 + 锁链
    this.clawHead = new THREE.Mesh(createClawHeadGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, metalness: 0.32, roughness: 0.36, emissive: 0x5d111f }));
    this.clawHead.visible = false;
    this.scene.add(this.clawHead);
    this.chain = new THREE.InstancedMesh(
      new THREE.TorusGeometry(0.068, 0.021, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xe48655, flatShading: true, metalness: 0.36, roughness: 0.42, emissive: 0x87182e }),
      72
    );
    this.chain.frustumCulled = false;
    this.chain.count = 0;
    this.scene.add(this.chain);

    this.bindInput();
    window.addEventListener("resize", this.onResize);
    this.camera.position.copy(this.player.pos).add(CAM_OFFSET);
    this.camPos.copy(this.camera.position);
    this.ui.renderWeaponSlots();
    this.panels.syncHud();

    // 账号状态与「继续上次」显隐由 AuthUI 控制
  }

  get weaponId(): WeaponId {
    return activeWeapon();
  }

  get weaponItem(): WeaponItem | null {
    const st = gameStore.getState();
    return st.slots[st.active];
  }

  /** 当前兵器强化倍率（+N × 15%） */
  get weaponAtkMul(): number {
    return 1 + (this.weaponItem?.plus ?? 0) * 0.15;
  }

  get critChance(): number {
    const base = this.player ? this.player.stats.crit : 0.08;
    return Math.min(0.92, base + WEAPONS[this.weaponId].crit);
  }

  private setupStore() {
    const starters = makeStarterItems();
    equipItem(0, starters[0]);
    equipItem(1, starters[1]);
    setActiveSlot(0);
  }

  /* ---------------- 输入 ---------------- */
  private bindInput() {
    window.addEventListener("keydown", (e) => {
      // 输入法组合中 / 焦点在输入框：一律放行，交给浏览器处理
      if (e.isComposing || isTypeField(e.target)) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", " ", "tab", "b", "f", "1", "2", "escape", "c"].includes(k)) e.preventDefault();
      if (this.keys.has(k) && k !== "tab") return;
      this.keys.add(k);

      if (!this.started) {
        if (k === "enter" || k === " ") this.start(false);
        return;
      }

      if (this.paused) {
        if (this.player.dead) return;
        if (k === "escape") { this.panels.closeAll(); return; }
        if (k === "b") {
          if (this.ui.isBagOpen()) { this.ui.closeInventory(); this.panels.closeAll(); }
          else { this.panels.closeAll(); this.ui.toggleInventory(); this.paused = true; }
          return;
        }
        if (k === "c") { this.panels.closeAll(); this.panels.openAttr(); return; }
        if (k === "k") {
          const open = this.panels.isArtsOpen();
          this.panels.closeAll();
          if (!open) this.panels.openArts();
          return;
        }
        if (k === "t") {
          const open = this.panels.isXinfaOpen();
          this.panels.closeAll();
          if (!open) this.panels.openXinfa();
          return;
        }
        return;
      }

      if (k === "tab") { swapWeapon(this); this.basicCd = Math.max(this.basicCd, 0.2); }
      if (k === "f3") { this.dbgEl?.classList.toggle("hidden"); }
      if (k === " ") {
        const move = this.moveVector();
        this.player.tryDash(move.lengthSq() > 0.01 ? move : this.player.dir);
      }
      // 掠影步：更远、无敌更久、落地加速
      if (k === "shift") {
        const move = this.moveVector();
        this.player.tryDash(move.lengthSq() > 0.01 ? move : this.player.dir, 2);
      }
      if (k === "r") this.castArt();
      if (k === "h") this.panels.openBounty();
      if (k === "l") this.panels.openCodex();
      if (k === "m") this.panels.openMap();
      if (k === "f") this.interact();
      if (k === "b") this.ui.toggleInventory();
      if (k === "c") this.panels.openAttr();
      if (k === "escape") this.panels.openMenu();
      if (k === "1" || k === "2") {
        const slot = (Number(k) - 1) as 0 | 1;
        if (gameStore.getState().slots[slot] && slot !== this.player.activeSlot) {
          this.player.equip(slot);
          this.combo.onSwap(this);
          // 明玉功：换兵时缩短 1 秒技能冷却（Tab 易武技的额外 20% 伤害与冷却缩短在 skills.swapWeapon 中）
          if (activeInternal(rpgStore.getState())?.def.id === "internal_junzitang") {
            reduceArtCds(this, JUNZITANG_CD_CUT);
            this.showDamage(this.player.pos.clone().setY(2.15), "明玉功 · 换兵", "chain");
          }
        }
      }
      if (k === "j") this.tryBasic();
      // Q / G / X / Z / V：套路第 1、3、4、5、6 招
      if (k === "q") castArtSlot(this, 0);
      if (k === "g") castArtSlot(this, 2);
      if (k === "x") castArtSlot(this, 3);
      if (k === "z") castArtSlot(this, 4);
      if (k === "v") castArtSlot(this, 5);
      // E：套路第 2 招（无可用套路时也不会回落到兵器旧技能）
      if (k === "e") castArtSlot(this, 1);
      if (k === "k") {
        this.panels.openArts();
      }
      if (k === "t") {
        this.panels.openXinfa();
      }
      if (k === "f4" && import.meta.env.DEV) {
        const it = this.rollItem(undefined, true, 3);
        const a = rand(0, TAU), r = rand(1.2, 2.4);
        this.loot.spawn(this.player.pos.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)), it);
      }
      if (k === "n" && import.meta.env.DEV && this.scenes.current !== "village") {
        // 调试：依次跳到各刷新点外侧 5.7 米，便于观察索敌与追击
        const zs = this.scenes.zones;
        if (zs.length) {
          // 峡谷优先跳到头目祭坛，方便验证韧性/破防
          const bossZone = zs.find((z) => z.kind === "judge");
          const q = bossZone ?? zs[this.dbgZone++ % zs.length];
          this.player.pos.set(q.pos.x + 4.0, 0, q.pos.z + 4.0);
          this.snapCamera();
          this.toast(`调试 · 刷新点 ${q.kind} LV.${q.level}`);
        }
      }
      if (k === "0" && import.meta.env.DEV) {
        // 调试：传送到门派接引人身旁
        this.player.pos.set(4.6, 0, -4.6);
        this.snapCamera();
      }
      if (k === "f6" && import.meta.env.DEV) { this.panels.talkElder(); }
      if (k === "f7" && import.meta.env.DEV) { this.panels.openForge(); }
      if (k === "f9" && import.meta.env.DEV) { void this.travelTo("wilderness"); }
      if ((k === "f11" || k === "F11") && import.meta.env.DEV) this.scenes.capitalSelfTest();
      if (k === "p" && import.meta.env.DEV) {
        const order: SceneId[] = ["village", "wilderness", "canyon", "capital", "temple"];
        const i = order.indexOf(this.scenes.current);
        void this.travelTo(order[(i + 1) % order.length]);
      }
      if (k === "o" && import.meta.env.DEV) { this.encounters.debugSpawn(); }
      if (k === "u" && import.meta.env.DEV) {
        // 调试：直升数级、补修为并回满
        addExp(80000);
        addCultivation(5000);
        this.player.refreshStats();
        this.player.hp = this.player.maxHp;
        this.player.qi = this.player.maxQi;
        this.toast(`调试 · 直升 LV.${rpgStore.getState().level} · 修为 +5000`);
      }
      if (k === "y" && import.meta.env.DEV) {
        // 调试：补 3 点悟性，便于验证心法
        rpgStore.setState({ insightPoints: rpgStore.getState().insightPoints + 3 });
        this.toast("调试 · 悟性 +3");
      }
      if (k === "f10" && import.meta.env.DEV) { void this.travelTo("village"); }
      if (k === "f2" && import.meta.env.DEV) {
        // 调试：镜头远近切换（便于近看兵器/角色）
        const zs = [1, 0.34, 0.16];
        const i = zs.findIndex((z) => Math.abs(z - this.zoom) < 0.02);
        this.zoom = zs[(i + 1) % zs.length];
      }
      if (k === "f12" && import.meta.env.DEV) {
        // 碰撞回归自测：塞进障碍内部，下一帧应被推出
        const v = this.scenes.current === "village" ? [11.5, 19.5] : this.scenes.current === "capital" ? [-36, 44] : this.scenes.current === "temple" ? [0, 24] : this.scenes.current === "canyon" ? [0, -28] : [1.9, 25.5];
        this.player.pos.set(v[0], 0, v[1]);
        this.dbgEl?.classList.remove("hidden");
      }
      if (k === "f8" && import.meta.env.DEV) {
        const ids = Object.keys(WEAPONS) as WeaponId[];
        const nextId = ids[(ids.indexOf(this.weaponId) + 1) % ids.length];
        const dbgItem = makeItem(nextId, 2, 3);
        dbgItem.plus = 4; // 调试：直接看强化流光
        equipItem(this.player.activeSlot, dbgItem);
        this.player.equip(this.player.activeSlot, true, true);
        this.ui.renderWeaponSlots();
        this.toast(`调试 · ${WEAPONS[nextId].name}`);
      }
    });

    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));

    const canvas = this.renderer.domElement;
    // 全局屏蔽右键菜单 / 右键手势（右键留给绝学）
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("contextmenu", (e) => {
      if (e.target === canvas || (e.target as HTMLElement)?.closest?.("#hud")) e.preventDefault();
    }, { passive: false });
    // 屏蔽浏览器鼠标手势（右键拖拽 / 侧键导航）
    window.addEventListener("mousedown", (e) => {
      if (e.button === 2) e.preventDefault();
    }, { passive: false });
    // 全局兜底：右键绝技时指针常会滑到 HUD / 画面边缘，只在 canvas 上拦 contextmenu 会漏，
    // 漏出去就变成浏览器原生右键菜单 / 右键拖拽手势。输入框内保留原生菜单（方便粘贴）。
    window.addEventListener(
      "contextmenu",
      (e) => {
        if (!isTypeField(e.target)) e.preventDefault();
      },
      { capture: true }
    );
    document.addEventListener("dragstart", (e) => {
      if (!isTypeField(e.target)) e.preventDefault();
    });

    canvas.addEventListener("mousemove", (e) => {
      this.mouse.set(e.clientX, e.clientY);
      this.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    });

    canvas.addEventListener("mousedown", (e) => {
      // 点回画布即从输入框取回焦点，避免操作完输入框后 WASD 仍被吃掉
      const active = document.activeElement as HTMLElement | null;
      if (active && isTypeField(active)) active.blur();
      // 右键起手即吃掉默认行为，避免浏览器把「按住右键 + 位移」识别成右键拖拽/菜单
      if (e.button === 2) e.preventDefault();
      if (!this.started || this.paused) return;
      this.pointerDowns++;
      if (e.button === 2) {
        this.tryUltimate();
      } else if (e.button === 0) {
        this.leftDown = true;
        this.tryBasic();
      }
    });

    canvas.addEventListener("click", (e) => {
      // 鼠标按下和松开已处理攻击；这里只接键盘或程序触发的点击。
      if (!this.started || this.paused || e.detail > 0) return;
      this.pointerDowns++;
      this.tryBasic();
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.leftDown = false;
    });

    canvas.addEventListener("wheel", (e) => {
      this.zoom = clamp(this.zoom + Math.sign(e.deltaY) * 0.07, 0.42, 1.5);
    }, { passive: true });

    document.getElementById("respawn-btn")!.addEventListener("click", () => void this.respawn());
    // 开始 / 继续 由 AuthUI 接管，这里不再重复绑定
  }

  private tryBasic() {
    if (this.basicCd > 0) return;
    // 一切普攻都由当前兵器对应的武学套路基础招接管（无匹配套路时回落散人入门功法）
    const cd = castArtBasic(this);
    if (cd === null || cd <= 0) return;
    this.attacks++;
    this.basicCd = cd / (1 + this.player.stats.haste);
  }

  /** 右键 / E：当前套路的收尾 · 镇派大招 */
  private tryUltimate() {
    castArtUltimate(this);
  }

  private moveVector() {
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const v = new THREE.Vector3();
    if (this.keys.has("w")) v.add(fwd);
    if (this.keys.has("s")) v.sub(fwd);
    if (this.keys.has("a")) v.sub(right);
    if (this.keys.has("d")) v.add(right);
    if (v.lengthSq() > 1) v.normalize();
    return v;
  }

  /* ---------------- 流程 ---------------- */
  async start(load: boolean, save: SaveData | null = null) {
    if (this.started) return;
    this.started = true;
    this.paused = false;
    document.getElementById("start")!.classList.add("hidden");
    try {
      this.audio.init();
      this.audio.resume();
      this.audio.startAmbient();
    } catch (err) {
      console.warn("audio init failed", err);
    }

    if (load && save) {
      this.applyLoadedSave(save);
    } else {
      newGameState();
      const starters = makeStarterItems();
      equipItem(0, starters[0]);
      equipItem(1, starters[1]);
      setActiveSlot(0);
      gameStore.setState({ inventory: makePracticeItems() });
      this.player.pos.copy(this.scenes.villageSpawn);
      this.player.facing = Math.PI;
      this.scenes.setScene("village");
      rpgStore.setState({ scene: "village" });
      this.player.equip(0, true, true);
      this.player.hp = this.player.maxHp;
      this.player.qi = this.player.maxQi;
      this.snapCamera();
    }

    this.ui.banner(sceneName(this.scenes.current), 2);
    this.refreshDummies();
    this.refreshResonance();
    this.clock.getDelta();
    this.panels.syncHud();
  }

  private snapCamera() {
    this.cameraTarget.copy(this.player.pos).addScaledVector(CAM_OFFSET, this.zoom * this.camZoomDyn);
    this.camPos.copy(this.cameraTarget);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.player.pos.clone().setY(this.player.pos.y + 1.1));
  }

  private clearCombat() {
    this.enemies.clear();
    this.projectiles.clear();
    this.loot.clear();
    this.endStealth();
    this.scheduler.clear();
    for (const mover of this.movers) mover.dispose?.();
    this.movers.length = 0;
    this.effects.clear();
    this.trailTimer = this.chainSwing = this.clawGrappleT = 0;
    this.shake = this.hitstop = 0;
    this.clawVisible = this.clawHead.visible = false;
    this.chain.count = 0;
    if (this.player.weapon) this.player.weapon.group.visible = true;
    this.player.leap = null;
    this.player.jumpY = this.player.dashing = this.player.drawT = 0;
    this.player.drawing = false;
    this.player.anim = "none";
    resetArtCds(this);
    this.player.artAtkT = 0;
    this.player.artAtkMul = 0;
    this.player.artGuardT = 0;
    this.player.artGuardDr = 0;
    this.player.artPoiseT = 0;
    this.player.artVenomT = 0;
    this.player.internalShieldT = 0;
    this.player.emeiHealCd = 0;
    this.trainHits = 0;
    this.trainCd = 0;
    this.player.refreshStats();
    (this.player.rig.aura.material as THREE.Material).opacity = 0;
  }

  /** 场景切换（黑屏过渡，保留全部数据） */
  async travelTo(id: SceneId) {
    if (this.traveling || this.scenes.current === id) return;
    const from = this.scenes.current;
    this.traveling = true;
    this.panels.closeAll();
    await this.panels.fadeOut();

    this.clearCombat();

    this.scenes.setScene(id);
    const rp = rpgStore.getState();
    const known = rp.discoveredMaps ?? ["village"];
    const discovered = known.includes(id) ? known : [...known, id];
    rpgStore.setState({
      scene: id,
      discoveredMaps: discovered,
      ...(id === "canyon" ? { canyonUnlocked: true } : {}),
    });
    this.encounters.clear();
    // 出村 → 荒郊左下角；回村 → 牌坊内侧；峡谷 → 入口；峡谷回荒郊 → 古栈道
    const sp =
      id === "village" ? this.scenes.villageGateSpawn
      : id === "canyon"
        ? (from === "temple" ? this.scenes.canyonTempleGate : this.scenes.canyonSpawn)
      : id === "capital" ? this.scenes.capitalSpawn
      : id === "temple" ? this.scenes.templeSpawn
      : from === "canyon" ? this.scenes.wildCanyonGate
      : this.scenes.wildSpawn;
    this.player.pos.set(sp.x, 0, sp.z);
    this.player.facing = id === "village" ? 0 : Math.PI;
    this.player.dead = false;
    this.player.invuln = 1.6;
    this.player.status.clear();
    this.player.rig.root.rotation.z = 0;
    this.scenes.collision.resolve(this.player.pos, this.player.radius, false);
    this.snapCamera();

    if (id !== "village" && id !== "capital") this.enemies.setZones(this.scenes.zones);
    this.refreshDummies();

    this.panels.syncHud();
    this.autosave();
    await this.panels.fadeIn();
    this.ui.banner(sceneName(id), 1.8);
    this.traveling = false;
  }

  /* ---------------- 交互 ---------------- */
  private updateInteract() {
    this.nearInteract = null;
    // 奇遇交互优先于场景固定交互
    const enc = this.encounters.prompt();
    if (enc) {
      this.ui.hintEl.textContent = `[ F ] ${enc.label}`;
      this.ui.hintEl.classList.add("show");
      this.nearEncounter = true;
      return;
    }
    this.nearEncounter = false;
    let best = 99;
    for (const it of this.scenes.getInteractables()) {
      const d = Math.hypot(it.pos.x - this.player.pos.x, it.pos.z - this.player.pos.z);
      if (d <= it.radius && d < best) {
        best = d;
        this.nearInteract = it;
      }
    }

    const hint = this.ui.hintEl;
    if (this.nearInteract) {
      hint.textContent = `[ F ] ${this.nearInteract.label}`;
      hint.classList.add("show");
    } else if (this.loot.nearest) {
      hint.textContent = `[ F ] 拾取 ${this.loot.nearest.label}`;
      hint.classList.add("show");
    } else {
      hint.classList.remove("show");
    }
  }

  interact() {
    if (this.traveling) return;
    if (this.encounters.interact()) return;
    if (this.nearInteract) {
      if (this.nearInteract.id.startsWith("gate-")) {
        this.toast(`${this.nearInteract.label} · 城门紧闭，暂不可通行`);
        return;
      }
      switch (this.nearInteract.id) {
        case "elder": this.panels.talkElder(); break;
        case "smith": this.panels.talkSmith(); break;
        case "forge": this.panels.openForge(); break;
        case "bounty": this.panels.openBounty(); break;
        case "forgeCapital": this.panels.talkMaster(); break;
        case "peddler": this.panels.talkPeddler(); break;
        case "innCapital": this.panels.talkInnkeeper(); break;
        case "escort": this.panels.talkEscort(); break;
        case "sage": this.panels.talkSage(); break;
        case "doctor": this.panels.talkDoctor(); break;
        case "coach": this.panels.talkCoach(); break;
        case "carter": this.panels.talkCarter(); break;
        case "arena": this.panels.talkArena(); break;
        case "carterVillage": this.panels.talkCarter(); break;
        case "groom": this.panels.talkCarter(); break;
        case "recruiterVillage":
        case "recruiterCapital": this.panels.talkRecruiter(); break;
        case "templeGate": this.panels.talkTempleGate(); break;
        case "toTemple": this.panels.confirmToTemple(); break;
        case "codex": this.panels.openCodex(); break;
        case "rest": this.panels.talkRest(); break;
        case "toWild": this.panels.talkPortal("wilderness"); break;
        case "toVillage": this.panels.talkPortal("village"); break;
        case "toCanyon": this.panels.talkPortal("canyon"); break;
        case "toWildFromCanyon": this.panels.talkPortal("wilderness"); break;
      }
      return;
    }
    this.loot.takeNearest();
  }

  /* ---------------- 数据 ---------------- */
  syncPlayerStats(full = false) {
    this.player.refreshStats();
    if (full) {
      this.player.hp = this.player.maxHp;
      this.player.qi = this.player.maxQi;
    }
  }

  /** 暂不自动保存：切场景 / 升级 / 强化后不再写盘，只保留手动存档 */
  autosave() {
    void 0;
  }

  /** 手动存档：写入当前账号的云端名籍 */
  async saveNow(manual = false) {
    // 连携统计随存档一起写（历史最高势 / 累计次数）
    rpgStore.setState({ comboBest: this.combo.best, comboTotal: this.combo.total, rage: Math.round(this.rage) });
    const data = saveGame(this.scenes.current, { x: this.player.pos.x, z: this.player.pos.z }, this.player.hp, this.player.qi);
    if (!data) {
      this.toast("保存失败");
      return;
    }
    saveMirror(this.accountEmail, data);
    try {
      await api.pushSave(data);
      this.toast(manual ? "进度已保存" : "已保存");
    } catch (err) {
      // 云端失败但本地镜像已写：给出明确提示
      this.toast(err instanceof ApiError ? `${err.message}（已存本地镜像）` : "网络异常（已存本地镜像）");
    }
  }

  /** 把存档数据落进各系统（不涉及网络） */
  applyLoadedSave(raw: SaveData) {
    const data = migrateSave(raw);
    if (!data) {
      this.toast("存档格式异常，已跳过读取");
      return;
    }
    applySave(data);
    this.clearCombat();

    this.player.equip(data.active, true);
    this.player.hp = Math.min(data.hp, this.player.maxHp);
    this.player.qi = Math.min(data.qi, this.player.maxQi);
    this.player.pos.set(data.pos.x, 0, data.pos.z);
    this.player.dead = false;
    this.player.rig.root.rotation.z = 0;

    this.scenes.setScene(data.scene);
    this.encounters.clear();
    if (data.scene !== "village") this.enemies.setZones(this.scenes.zones);
    this.refreshDummies();
    const rp = rpgStore.getState();
    this.combo.best = rp.comboBest;
    this.combo.total = rp.comboTotal;
    this.rage = rp.rage;
    this.combo.reset(this);
    this.refreshResonance();
    this.snapCamera();
    this.panels.syncHud();
    this.clock.getDelta();
  }

  /** 从账号云端读档 */
  async loadNow(silent = false) {
    if (!silent) await this.panels.fadeOut();
    try {
      const res = await api.loadSave<SaveData>();
      if (!res.save) {
        const mirror = readMirror(this.accountEmail);
        if (mirror) {
          this.applyLoadedSave(mirror);
          this.toast("已读取本地镜像存档");
        } else {
          this.toast("尚未存入名籍，先按 Esc 保存一次");
        }
      } else {
        this.applyLoadedSave(res.save);
        saveMirror(this.accountEmail, migrateSave(res.save) ?? res.save);
        this.toast("已读取名籍存档");
      }
    } catch (err) {
      // 云端不通：退回当前账号的本地镜像
      const mirror = readMirror(this.accountEmail);
      if (mirror) {
        this.applyLoadedSave(mirror);
        this.toast("云端不可达 · 已读取本地镜像存档");
      } else {
        this.toast(err instanceof ApiError ? err.message : "读取失败，请检查网络");
      }
    }
    if (!silent) await this.panels.fadeIn();
  }

  async resetGame() {
    try {
      await api.deleteSave();
    } catch {
      /* 离线也允许本地重开 */
    }
    clearSave();
    newGameState();
    const starters = makeStarterItems();
    equipItem(0, starters[0]);
    equipItem(1, starters[1]);
    setActiveSlot(0);
    gameStore.setState({ inventory: makePracticeItems() });
    this.player.dead = false;
    this.player.rig.root.rotation.z = 0;
    this.clearCombat();
    this.encounters.clear();
    clearMirror(this.accountEmail);
    this.panels.closeAll();
    this.ui.hideDeath();
    this.scenes.setScene("village");
    rpgStore.setState({ scene: "village" });
    this.player.pos.copy(this.scenes.villageSpawn);
    this.player.equip(0, true, true);
    this.player.refreshStats();
    this.player.hp = this.player.maxHp;
    this.player.qi = this.player.maxQi;
    this.snapCamera();
    this.paused = false;
    this.clock.getDelta();
    this.ui.banner("初 入 江 湖", 2);
    this.panels.syncHud();
  }

  /* ---------------- 练功木桩：每 10 次命中给少量修为（短时防刷） ---------------- */
  /** 木桩修为：每命中 10 次 +5 修为；20 秒内只结算一次，其余给调息提示 */
  onDummyHit(_e: Enemy) {
    this.trainHits++;
    if (this.trainHits % 10 !== 0) return;
    if (this.trainCd > 0) {
      if (this.time - this.trainToastT > 3) {
        this.trainToastT = this.time;
        this.toast(`木桩调息中 · ${Math.ceil(this.trainCd)} 秒后可再得修为`);
        this.showDamage(this.player.pos.clone().setY(2.25), "调息中", "resist");
      }
      return;
    }
    this.trainCd = 20;
    addCultivation(5);
    this.audio.pickup(2);
    this.showDamage(this.player.pos.clone().setY(2.25), "+5 修为", "cult");
    this.effects.ring(this.player.pos, 0.4, 2.0, 0xc9b8ff, 0.55);
    this.toast("演武木桩 · 修为 +5（按 K 修炼升重）");
  }

  /* ---------------- 掉落 / 击杀 ---------------- */
  onEnemyKilled(e: Enemy) {
    const lvl = e.level ?? 1;
    const exp = e.elite ? 40 + lvl * 20 : 12 + lvl * 8;
    const gained = addExp(exp);
    this.showDamage(e.pos.clone().setY(1.8), `+${exp} 经验`, "exp");
    // 修为：约为该敌人经验值的 60%
    const cult = cultivationFromKill(exp);
    addCultivation(cult);
    this.showDamage(e.pos.clone().setY(2.25), `+${cult} 修为`, "cult");

    if (gained > 0) {
      this.player.refreshStats();
      this.player.hp = this.player.maxHp;
      this.player.qi = this.player.maxQi;
      const lv = rpgStore.getState().level;
      this.ui.banner(`LV.${lv} · 侠 名 更 盛`, 2.2);
      this.audio.pickup(4);
      this.effects.ring(this.player.pos, 0.5, 4.2, 0xffd166, 0.9);
      this.effects.spark(this.player.pos.clone().setY(1.2), 26, 0xffd166, 7, 0.9, 1.4);
      this.screenShake(0.4);
      this.toast("升级！属性点 +4 · 悟性 +1（C 属性 / T 心法）");
      this.autosave();
    }

    // 门派声望与古谱残卷（木桩不计）
    if (!e.dummy) {
      const repGain = e.boss ? 30 : e.elite ? 8 : 1;
      const repRes = addSchoolRep(repGain);
      if (repRes.unlocked) {
        const art = ART_BY_ID[repRes.unlocked];
        this.ui.banner(`声 望 达 标 · 领 悟《${art?.name ?? repRes.unlocked}》`, 2.2);
        this.toast(`门派声望达标 · 习得镇派武学《${art?.name ?? repRes.unlocked}》`);
        this.audio.pickup(4);
        this.effects.ring(this.player.pos, 0.5, 4.0, art?.color ?? 0xffd166, 0.9);
        this.ui.syncArtBar?.();
      }
      const scrollChance = e.boss ? 0.55 : e.elite ? 0.15 : 0;
      if (scrollChance > 0) {
        const drop = tryScrollDrop(scrollChance);
        if (drop) {
          this.toast(drop.learned
            ? `残卷集齐 · 参悟《${drop.artName}》（按 K 查看武学套路）`
            : `获得 ${drop.name} ${drop.count}/${drop.need}`);
          this.showDamage(
            e.pos.clone().setY(3.0),
            drop.learned ? `领悟《${drop.artName}》` : `${drop.name} ${drop.count}/${drop.need}`,
            "exp"
          );
          this.effects.ring(e.pos, 0.4, 2.6, 0xffd166, 0.7);
          this.audio.pickup(3);
          if (drop.learned) {
            this.ui.banner(`古 谱 现 世 · ${drop.artName}`, 2.0);
            this.ui.syncArtBar?.();
          }
        }
      }
    }

    const target: QuestTarget | null =
      e.kind === "bandit" || e.kind === "brigand" ? "bandit" :
      e.kind === "wolf" ? "wolf" :
      e.elite ? "swordsman" : null;
    if (target && questKill(target)) {
      this.toast("任务目标已达成 · 回青溪村向村长复命");
      this.audio.pickup(2);
    }

    if (e.kind === "judge") {
      // 铁面判官：必掉稀有蓝品兵器 + 中阶强化石 + 悟性丹
      const item = makeItem(undefined, 2, lvl * 2 + 10);
      this.loot.spawn(e.pos.clone().add(new THREE.Vector3(0.9, 0, 0.6)), item);
      this.loot.spawnMaterial("stone", e.pos.clone().add(new THREE.Vector3(-0.9, 0, 0.8)), 3, "中阶玄铁 ×3");
      rpgStore.setState({ insightPoints: rpgStore.getState().insightPoints + 1 });
      this.showDamage(e.pos.clone().setY(3.4), "+1 悟性", "exp");
      this.ui.banner("黑 风 已 定", 2.2);
      this.toast("铁面判官伏诛 · 获得悟性丹（悟性 +1）· 按 T 修习心法");
      this.audio.pickup(4);
    } else {
      this.loot.rollDrops(e.pos.clone(), lvl, !!e.elite);
    }
    this.panels.syncHud();
  }

  rollItem(force?: Rarity, guaranteed = false, level = 1): WeaponItem {
    return makeItem(undefined, force, level * 2 + (guaranteed ? 6 : 0));
  }

  onLoot(item: WeaponItem, slot: 0 | 1 | -1) {
    const r = RARITY[item.rarity];
    if (slot === -1) {
      addToInventory(item);
      this.ui.toast(`战力 ${item.power} 较低 · 已入行囊（按 B 装备）`);
      return;
    }
    this.player.refreshStats();
    this.player.equip(slot, true, true);
    this.ui.pulseSlot(slot);
    this.ui.toast(`${r.name} · ${item.name} 已上手，可直接出招`);
    if (item.rarity >= 3) {
      this.ui.banner(`${r.name} 现 世`, 1.8);
      this.screenShake(0.5);
      this.effects.ring(this.player.pos, 0.6, 4, r.color, 0.8);
    }
    this.ui.renderWeaponSlots();
    this.autosave();
  }

  /** 双场景版本不启用 Boss */
  onBossHp(_ratio: number | null) {}

  onWeaponSwapped() {
    this.refreshResonance();
    this.ui.renderWeaponSlots();
  }

  /* ---------------- 工具 ---------------- */
  togglePreview(): boolean {
    this.previewMode = !this.previewMode;
    this.player.preview = this.previewMode;
    this.enemies.setVisible(!this.previewMode);
    if (this.previewMode) this.player.facing = 0;
    return this.previewMode;
  }

  toggleOutline(): boolean {
    this.outlineOn = !this.outlineOn;
    this.player.setOutline(this.outlineOn);
    return this.outlineOn;
  }

  toast(msg: string) { this.ui.toast(msg); }
  showBanner(msg: string) { this.ui.banner(msg); }
  showDamage(pos: THREE.Vector3, text: string, cls: string) { this.ui.spawnFloater(pos, text, cls); }

  /** 踏雪无痕：闪避后的下一次攻击附迟缓与增伤 */
  armSnow() {
    if (this.player.consumeSnow()) this.snowArmed = true;
  }

  /** 取出并清空踏雪标记（首段命中生效） */
  consumeSnowStrike() {
    const v = this.snowArmed;
    this.snowArmed = false;
    return v;
  }

  /** 暴击判定：惊雷诀对眩晕/浮空目标追加暴击率；bonus 为招式临时暴击加成（淬毒等） */
  rollCrit(e?: Enemy, bonus = 0): boolean {
    let chance = this.player.stats.crit + bonus;
    if (e && (e.status.stunned || e.status.airborne)) {
      chance += thunderCrit(rpgStore.getState());
    }
    return Math.random() < Math.min(0.98, chance);
  }
  addHitstop(t: number) { this.hitstop = Math.max(this.hitstop, t); }
  screenShake(v: number) { this.shake = Math.min(1.6, Math.max(this.shake, v)); }

  /** 连携/势：给接下来 0.6s 内的攻击加伤害 */
  applyChainMul(mul: number) {
    const v = Math.max(1, Math.min(1.9, mul));
    this.dmgMul = v;
    this.scheduler.after(0.6, () => {
      if (this.dmgMul === v) this.dmgMul = 1;
    });
  }

  /** 重新判定双兵共鸣（换兵 / 装备后调用） */
  refreshResonance() {
    const st = gameStore.getState();
    const main = st.slots[st.active]?.weaponId ?? null;
    const off = st.slots[st.active === 0 ? 1 : 0]?.weaponId ?? null;
    this.resonance = resonanceOf(main, off);
    this.combo.windowBonus = this.resonance.windowBonus;
    this.player.refreshStats();
    this.ui.resonanceName(`${this.resonance.name}`);
  }

  /** 战意积累 */
  addRage(n: number) {
    if (this.player.dead || n <= 0) return;
    const before = this.rage;
    this.rage = Math.min(100, this.rage + n);
    if (before < 100 && this.rage >= 100) {
      this.toast("战意已满 · R 施展江湖绝学");
      this.panels.syncHud();
    }
  }

  /** 江湖绝学：一圈剑气，消耗满战意或 60 真气 */
  castArt(): boolean {
    const p = this.player;
    if (p.dead || this.artCd > 0) return false;
    const useRage = this.rage >= 100;
    if (!useRage && p.qi < 60) {
      this.toast(this.rage > 0 ? `战意 ${Math.round(this.rage)}/100，真气亦不足` : "战意与真气皆不足");
      return false;
    }
    if (useRage) this.rage = 0;
    else p.qi -= 60;
    this.artCd = 9;
    p.invuln = Math.max(p.invuln, 0.5);
    p.startAnim("cast", 0.55);

    const radius = 6.4 * (1 + p.stats.area * 0.5);
    this.effects.ring(p.pos, 0.6, radius, 0xffd166, 0.7);
    this.effects.spark(p.pos.clone().setY(1.0), 34, 0xffd166, 10, 1.0, 1.8);
    this.effects.sweep(p.pos, p.facing, radius * 0.9, Math.PI * 1.5, 0xffcf87, 0.45);
    this.screenShake(0.85);
    this.audio.ultimate("blast");
    this.addHitstop(0.05);

    this.scheduler.after(0.12, () => {
      const base = WEAPONS[this.weaponId].dmg * this.weaponAtkMul;
      const dmg = (base * 3 * (1 + p.stats.atkMul) + p.stats.flatAtk * 3) * this.dmgMul;
      for (const e of this.enemies.alive()) {
        const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
        if (d > radius + e.radius) continue;
        const dir = new THREE.Vector3(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
        if (dir.lengthSq() < 1e-4) dir.set(Math.sin(p.facing), 0, Math.cos(p.facing));
        this.enemies.damage(e, dmg, {
          crit: true,
          knock: 14,
          knockDir: dir.normalize(),
          stun: 1.2,
          poise: 70,
          armorBreak: 5,
          color: 0xffd166,
          shake: 0.5,
          hitstop: 0.04,
        });
      }
    });

    this.toast(useRage ? "江湖绝学 · 剑气纵横" : "江湖绝学 · 剑气纵横（耗真气）");
    this.ui.banner("江 湖 绝 学", 1.4);
    return true;
  }

  /** 练功木桩：村庄 3 具普通桩，天工城演武场 3 具试炼桩 */
  private refreshDummies() {
    this.enemies.removeDummies();
    if (this.scenes.current === "village") {
      for (const p of DUMMY_POINTS) this.enemies.spawnDummy(p.clone(), 0.62);
    } else if (this.scenes.current === "capital") {
      for (const d of CAPITAL_DUMMY_POINTS) {
        this.enemies.spawnDummy(new THREE.Vector3(d.x, 0, d.z), 0.62, d.kind);
      }
    }
  }

  /** 首领触发：黑风寨主（峡谷）/ 枯荣禅师（古刹，双阶段） */
  private checkBoss() {
    const e = this.enemies;
    if (e.boss || e.bossRespawnT > 0) return;
    const p = this.player.pos;
    if (this.scenes.current === "canyon" && Math.hypot(p.x - BOSS_POINT.x, p.z - BOSS_POINT.z) < 12) {
      e.spawnBoss(BOSS_POINT.clone(), 1);
      this.toast("黑风寨主 · 现身");
      return;
    }
    if (this.scenes.current === "temple" && Math.hypot(p.x - TEMPLE_BOSS_POINT.x, p.z - TEMPLE_BOSS_POINT.z) < 6) {
      e.spawnBoss(TEMPLE_BOSS_POINT.clone(), 1.2, "zen");
      this.toast("枯荣禅师 · 现身");
      this.ui.banner("枯 荣 禅 师", 2.2);
    }
  }
  hurtPlayer(amount: number, from?: THREE.Vector3) {
    this.player.takeDamage(amount, from);
    // 挨打也涨战意，被围殴时更容易憋出绝学
    this.addRage(3);
  }

  handPos() {
    const v = new THREE.Vector3();
    this.player.rig.handR.getWorldPosition(v);
    return v;
  }

  nearestEnemy(pos: THREE.Vector3, maxDist = 99): Enemy | null {
    let best: Enemy | null = null;
    let bd = maxDist;
    for (const e of this.enemies.alive()) {
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  beginStealth(dur: number) {
    this.stealthActive = dur;
    this.stealthOn = true;
    this.player.setStealth(true);
    for (const e of this.enemies.alive()) {
      e.aggro = false;
      if (e.state === "windup" || e.state === "attack") e.state = "chase";
    }
    this.effects.ring(this.player.pos, 0.4, 4.5, 0x2b2b2b, 0.8);
  }

  endStealth() {
    if (!this.stealthOn) return;
    this.stealthOn = false;
    this.stealthActive = 0;
    this.player.setStealth(false);
    for (const e of this.enemies.alive()) e.aggro = true;
    this.effects.ring(this.player.pos, 0.3, 2.4, 0x8a8478, 0.5);
  }

  onPlayerDeath() {
    this.paused = true;
    this.ui.banner("力 竭 倒 地", 2.5);
    this.screenShake(1.0);
    this.endStealth();
    setTimeout(() => {
      if (this.player.dead) this.ui.showDeath(0, 0);
    }, 1100);
  }

  async respawn() {
    this.ui.hideDeath();
    this.paused = false;
    const s = rpgStore.getState();
    rpgStore.setState({ exp: Math.max(0, Math.floor(s.exp * 0.9)) });
    this.player.dead = false;
    this.player.rig.root.rotation.z = 0;
    this.player.hp = this.player.maxHp;
    this.player.qi = this.player.maxQi;
    this.player.hurtT = 99;
    const home = s.homePoint ?? "village";
    this.player.pos.copy(home === "capital" ? this.scenes.capitalSpawn : this.scenes.villageSpawn);
    if (this.scenes.current !== home) {
      await this.travelTo(home);
    } else {
      this.snapCamera();
    }
    this.panels.syncHud();
  }

  private resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  /* ---------------- 主循环 ---------------- */
  update() {
    const raw = Math.min(0.05, this.clock.getDelta());
    let dt = raw;

    if (this.paused) {
      this.render();
      return;
    }

    if (this.hitstop > 0) {
      this.hitstop -= raw;
      dt = raw * 0.18;
    }

    this.time += dt;

    this.raycaster.setFromCamera(this.ndc, this.camera);
    this.groundPlane.constant = -this.player.pos.y;
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, hit)) {
      this.aimPoint.copy(hit);
    }
    this.aimAngle = Math.atan2(this.aimPoint.x - this.player.pos.x, this.aimPoint.z - this.player.pos.z);

    this.ultCd = Math.max(0, this.ultCd - dt);
    this.basicCd = Math.max(0, this.basicCd - dt);
    this.artCd = Math.max(0, this.artCd - dt);
    tickArts(this, dt);
    if (this.trainCd > 0) this.trainCd = Math.max(0, this.trainCd - dt);
    this.trailTimer = Math.max(0, this.trailTimer - dt);
    this.chainSwing = Math.max(0, this.chainSwing - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.comboIdx = 0;
    }
    this.combo.update(dt, this);
    if (this.player.dead && this.combo.stacks > 0) this.combo.reset(this);
    if (tickBuffs(dt)) this.player.refreshStats();
    if (this.stealthActive > 0) {
      this.stealthActive -= dt;
      if (this.stealthActive <= 0) this.endStealth();
    }

    const move = this.moveVector();
    const moving = move.lengthSq() > 0.01;
    // 长按续招与单击一样，姿势和命中计时从同一帧开始。
    if (this.leftDown) this.tryBasic();
    this.player.update(dt, move, this.aimAngle, moving);
    this.player.rig.root.updateMatrixWorld(true);

    this.scheduler.update(dt);
    this.stunHalos.begin();
    if (!this.previewMode) {
      this.enemies.update(dt);
      this.projectiles.update(dt);
    }
    if (this.player.status.stunned || this.player.status.airborne) {
      this.stunHalos.show(-1, this.player.pos, 2.15);
    }
    this.stunHalos.end();
    this.encounters.update(dt);
    if (this.scenes.current === "canyon" || this.scenes.current === "temple") this.checkBoss();
    this.ui.setEncounterMarker(this.encounters.markerText(), this.encounters.markerDistance());
    this.updateTargetBar();
    this.loot.update(dt);
    // update 可能追加下一段位移，留到下一帧再推进。
    for (let i = this.movers.length - 1; i >= 0; i--) {
      const m = this.movers[i];
      if (m.update(dt)) continue;
      m.dispose?.();
      this.movers.splice(i, 1);
    }

    this.updateClaw(dt);
    this.updateInteract();

    if (this.trailTimer > 0 || this.player.cutting) {
      const w = this.player.weapon;
      if (w) {
        const tipPos = new THREE.Vector3();
        if (this.weaponId === "claw" && this.clawVisible) tipPos.copy(this.clawPos);
        else w.tip.getWorldPosition(tipPos);
        this.trail.push(tipPos);
      }
    }

    this.effects.update(dt);
    this.env.update(dt);
    this.scenes.update(dt);

    const zoomMul = (this.enemies.boss ? 1.16 : 1) * (this.previewMode ? 0.6 : 1);
    this.camZoomDyn = damp(this.camZoomDyn, zoomMul, 1.6, raw);
    this.cameraTarget.copy(this.player.pos).addScaledVector(CAM_OFFSET, this.zoom * this.camZoomDyn);
    this.camPos.x = damp(this.camPos.x, this.cameraTarget.x, 7, raw);
    this.camPos.y = damp(this.camPos.y, this.cameraTarget.y, 7, raw);
    this.camPos.z = damp(this.camPos.z, this.cameraTarget.z, 7, raw);
    this.shake = Math.max(0, this.shake - raw * 2.4);
    const sh = this.shake * this.shake * 0.55;
    this.camera.position.set(
      this.camPos.x + rand(-sh, sh),
      this.camPos.y + rand(-sh, sh) * 0.6,
      this.camPos.z + rand(-sh, sh)
    );
    this.camLook.copy(this.player.pos).setY(this.player.pos.y + 1.1);
    this.camera.lookAt(this.camLook);

    this.ui.update(dt);
    this.panels.syncHud();
    this.fps = damp(this.fps, 1 / Math.max(raw, 0.0001), 3, raw);
    this.dbgT += raw;
    if (this.dbgT > 0.25 && this.dbgEl && !this.dbgEl.classList.contains("hidden")) {
      this.dbgT = 0;
      this.dbgEl.textContent =
        `fps ${this.fps.toFixed(0)}  atk ${this.attacks}  hit ${this.hits}  scene ${this.scenes.current}\n` +
        `wpn ${this.weaponId} +${this.weaponItem?.plus ?? 0}  anim ${this.player.anim}  cd ${this.basicCd.toFixed(2)}\n` +
        `pos ${this.player.pos.x.toFixed(1)}, ${this.player.pos.z.toFixed(1)}  enemies ${this.enemies.alive().length}  lv ${rpgStore.getState().level}\n` +
        `aggro ${this.enemies.aggroCount()}  near ${this.enemies.nearestDist().toFixed(1)}m  wolf ${this.enemies.wolfCount()}\n` +
        this.enemies.eliteDebug() + `\n` + this.enemies.nearDebug() + `\n` +
        `hero tris ${Math.round(this.player.rig.triangles)}\n` +
        this.scenes.selfTest();
    }
    this.render();
  }

  /** 精英 / 头目血条（含韧性） */
  private updateTargetBar() {
    let best: Enemy | null = null;
    let bd = 17;
    for (const e of this.enemies.alive()) {
      if (!e.elite && !e.boss) continue;
      const d = Math.hypot(e.pos.x - this.player.pos.x, e.pos.z - this.player.pos.z);
      if (e.boss && d < 17) { best = e; break; }
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) {
      this.ui.hideTarget();
      return;
    }
    const name =
      best.boss && best.bossVariant === "zen" ? (best.phase === 2 ? "枯荣禅师 · 枯荣之怒" : "枯荣禅师 · 幽冥古刹") :
      best.boss ? "黑风寨主 · 峡谷之主" :
      best.kind === "bronze" ? "铜人 · 古刹护法" :
      best.kind === "judge" ? "铁面判官 · 峡谷头目" :
      best.kind === "crossbow" ? "峡谷弩手 · 精锐" : "叛逃刀客 · 精英";
    this.ui.updateTarget(
      name,
      best.hp / best.maxHp,
      best.maxPoise > 0 ? best.poise / best.maxPoise : 0,
      best.maxPoise > 0
    );
  }

  private updateClaw(dt: number) {
    const p = this.player;
    const hand = this.handPos();
    let clawTarget: THREE.Vector3 | null = null;

    if (this.chainSwing > 0) {
      const ang = this.time * 17;
      const st = p.stats;
      const r = 3.8 * 1.2 * (1 + (st.area + st.range) * 0.6);
      this.clawPos.set(
        p.pos.x + Math.sin(ang) * r,
        p.pos.y + 1.05,
        p.pos.z + Math.cos(ang) * r
      );
      this.clawVisible = true;
      clawTarget = this.clawPos;
    } else if (this.clawGrappleT > 0 && this.clawVisible) {
      this.clawGrappleT -= dt;
      clawTarget = this.clawPos;
    } else if (this.clawVisible) {
      this.clawPos.lerp(hand, 1 - Math.exp(-17 * dt));
      if (this.clawPos.distanceTo(hand) < 0.4) {
        this.clawVisible = false;
        this.clawPos.copy(hand);
      } else {
        clawTarget = this.clawPos;
      }
    }

    if (clawTarget && this.weaponId === "claw") {
      this.clawHead.visible = true;
      this.clawHead.position.copy(clawTarget);
      this.clawHead.rotation.y += dt * 9;
      const n = Math.min(this.chain.instanceMatrix.count, Math.max(2, Math.ceil(hand.distanceTo(clawTarget) / 0.135)));
      const d = this.chainDummy;
      const angle = Math.atan2(hand.z - clawTarget.z, clawTarget.x - hand.x);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        d.position.copy(hand).lerp(clawTarget, t);
        d.position.y += Math.sin(t * Math.PI) * 0.12;
        d.rotation.set(i % 2 ? Math.PI / 2 : 0, angle, 0, "YXZ");
        d.scale.set(1.34, 0.86, 1);
        d.updateMatrix();
        this.chain.setMatrixAt(i, d.matrix);
      }
      this.chain.count = n;
      this.chain.instanceMatrix.needsUpdate = true;
    } else {
      this.clawHead.visible = false;
      this.chain.count = 0;
    }
  }

  private render() {
    this.composer.render();
  }

  init() {
    this.ndc.set(0, 0);
    this.ui.update(0);
    const loop = () => {
      this.update();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}

export const gameSingleton = { current: null as Game | null };
