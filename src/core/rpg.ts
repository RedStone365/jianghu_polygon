import { createStore } from "zustand/vanilla";
import { gameStore, statsFromItem, type Affix, type Stats, type WeaponItem } from "./items";
import { RARITY, WEAPONS, type WeaponId } from "./palette";
import { qiMaxBonus, regenMul, spentInsight, XINFA_MAX, type XinfaSlice } from "./xinfa";
import { ALL_ART_IDS, ART_BY_ID } from "./SchoolsAndArtsConfig";

export type SceneId = "village" | "wilderness" | "canyon" | "capital" | "temple";

export const SCENE_NAME: Record<SceneId, string> = {
  village: "青溪村",
  wilderness: "竹影荒郊",
  canyon: "黑风峡谷",
  capital: "天工城",
  temple: "幽冥古刹",
};
export const sceneName = (id: SceneId) => SCENE_NAME[id] ?? "青溪村";
/** 野外（会刷怪）场景 */
export const isWild = (id: SceneId) => id === "wilderness" || id === "canyon" || id === "temple";
/** 安全区（主城/村庄） */
export const isSafe = (id: SceneId) => id === "village" || id === "capital";

/** 丹药临时增益 */
export interface ActiveBuff {
  id: string;
  /** 剩余秒数 */
  t: number;
}

/* =====================================================================
 *  江湖图鉴
 * ===================================================================== */
export interface CodexState {
  /** 体验过的兵器 */
  weapons: string[];
  /** 击败过的敌人：kind -> 次数 */
  kills: Record<string, number>;
  /** 触发过的奇遇 id */
  encounters: string[];
  /** 收集到的词缀 key */
  affixes: string[];
  /** 已领取的里程碑 */
  claimed: string[];
}

export const EMPTY_CODEX: CodexState = {
  weapons: [], kills: {}, encounters: [], affixes: [], claimed: [],
};

/* =====================================================================
 *  任务链
 * ===================================================================== */
export type QuestTarget = "bandit" | "wolf" | "swordsman";

export interface QuestDef {
  id: string;
  name: string;
  desc: string;
  target: QuestTarget;
  need: number;
  exp: number;
  stones: number;
  copper: number;
}

export const QUESTS: QuestDef[] = [
  { id: "q1", name: "初入江湖", desc: "击败 5 名荒郊山贼", target: "bandit", need: 5, exp: 150, stones: 2, copper: 30 },
  { id: "q2", name: "狼患未平", desc: "猎杀 8 头恶狼", target: "wolf", need: 8, exp: 300, stones: 3, copper: 60 },
  { id: "q3", name: "叛徒踪迹", desc: "击退 3 名叛逃刀客", target: "swordsman", need: 3, exp: 520, stones: 4, copper: 120 },
  { id: "q4", name: "荒郊肃清", desc: "再退 10 名山贼", target: "bandit", need: 10, exp: 780, stones: 6, copper: 200 },
];

export interface RPGState {  level: number;
  exp: number;
  attrPoints: number;
  str: number;
  vit: number;
  end: number;
  agi: number;

  copper: number;
  stones: number;

  questIndex: number;
  questProgress: number;

  /** 武学心法等级：id -> 0..3 */
  unlockedXinfa: Record<string, number>;
  /** 悟性点（升级 +1，学心法消耗） */
  insightPoints: number;
  /** 已学会的武学套路（v7 新增） */
  learnedArts: string[];
  /** 当前启用的套路；null 表示使用兵器本身武学 */
  equippedArt: string | null;
  /** 已探索到黑风峡谷 */
  canyonUnlocked: boolean;

  /** 已解锁的传送点（v6） */
  discoveredMaps: SceneId[];
  /** 丹药临时增益（v6） */
  activeBuffs: ActiveBuff[];
  /** 回城点（客栈可改） */
  homePoint: SceneId;

  /** 双兵连携：历史最高势层数 / 累计连携次数 */
  comboBest: number;
  comboTotal: number;

  /** 战意（0~100） */
  rage: number;

  /** 悬赏：已接取 / 进度 / 已领取 */
  bountyActive: string[];
  bountyProgress: Record<string, number>;
  bountyClaimed: string[];

  /** 江湖图鉴 */
  codex: CodexState;

  scene: SceneId;
  savedAt: number;
  hasSave: boolean;
}

export const rpgStore = createStore<RPGState>(() => ({
  level: 1,
  exp: 0,
  attrPoints: 0,
  str: 0,
  vit: 0,
  end: 0,
  agi: 0,
  copper: 60,
  stones: 2,
  questIndex: 0,
  questProgress: 0,
  unlockedXinfa: {},
  insightPoints: 0,
  learnedArts: [...ALL_ART_IDS],
  equippedArt: null,
  canyonUnlocked: false,
  comboBest: 0,
  comboTotal: 0,
  rage: 0,
  discoveredMaps: ["village"],
  activeBuffs: [],
  homePoint: "village",
  bountyActive: [],
  bountyProgress: {},
  bountyClaimed: [],
  codex: { ...EMPTY_CODEX },
  scene: "village",
  savedAt: 0,
  hasSave: false,
}));

/* ---------------- 等级 ---------------- */
export const expToNext = (lv: number) => 70 + lv * 55;
export const maxHpOf = (s = rpgStore.getState()) => 240 + s.vit * 25;
export const maxQiOf = (s = rpgStore.getState()) => 100 + s.end * 10 + qiMaxBonus(s as XinfaSlice);
/** 脱战回复倍率（归元诀） */
export const regenFactor = (s = rpgStore.getState()) => regenMul(s as XinfaSlice);

/** 返回升了几级（每级 +4 属性点 +1 悟性点） */
export function addExp(amount: number): number {
  const s = rpgStore.getState();
  let exp = s.exp + amount;
  let level = s.level;
  let points = s.attrPoints;
  let insight = s.insightPoints;
  let gained = 0;
  while (exp >= expToNext(level)) {
    exp -= expToNext(level);
    level++;
    points += 4;
    insight += 1;
    gained++;
  }
  rpgStore.setState({ exp, level, attrPoints: points, insightPoints: insight });
  return gained;
}

/** 学习 / 升级心法（每级消耗 1 悟性点） */
export function learnXinfa(id: string): boolean {
  const s = rpgStore.getState();
  const lv = s.unlockedXinfa[id] ?? 0;
  if (lv >= XINFA_MAX) return false;
  if (s.insightPoints <= 0) return false;
  rpgStore.setState({
    unlockedXinfa: { ...s.unlockedXinfa, [id]: lv + 1 },
    insightPoints: s.insightPoints - 1,
  });
  return true;
}

export function spendPoint(key: "str" | "vit" | "end" | "agi"): boolean {
  const s = rpgStore.getState();
  if (s.attrPoints <= 0) return false;
  rpgStore.setState({ [key]: s[key] + 1, attrPoints: s.attrPoints - 1 } as Partial<RPGState>);
  return true;
}

export function addMaterial(n: number) {
  rpgStore.setState({ stones: Math.max(0, rpgStore.getState().stones + n) });
}
export function addCopper(n: number) {
  rpgStore.setState({ copper: Math.max(0, rpgStore.getState().copper + n) });
}

/* ---------------- 四维 -> 战斗属性 ---------------- */
export function augmentStats(base: Stats): Stats {
  const s = rpgStore.getState();
  const out = { ...base };
  out.flatAtk += s.str * 3;
  out.defense += s.vit * 1;
  out.crit = Math.min(0.95, out.crit + s.agi * 0.008);
  out.mspeed += s.agi * 0.0025;
  out.haste += s.agi * 0.004;
  out.qiregen += s.end * 0.08;
  return out;
}

/** 玩家最终属性（装备词缀 + 四维加点） */
export function playerStats(item: WeaponItem | null): Stats {
  return augmentStats(statsFromItem(item));
}

/* ---------------- 任务 ---------------- */
export const currentQuest = () => QUESTS[rpgStore.getState().questIndex] ?? null;
export const questReady = () => {
  const s = rpgStore.getState();
  const q = QUESTS[s.questIndex];
  return !!q && s.questProgress >= q.need;
};

export function questKill(target: QuestTarget): boolean {
  const s = rpgStore.getState();
  const q = QUESTS[s.questIndex];
  if (!q || q.target !== target) return false;
  if (s.questProgress >= q.need) return false;
  const progress = s.questProgress + 1;
  rpgStore.setState({ questProgress: progress });
  return progress >= q.need;
}

/** 领取当前任务奖励，返回下一段任务 */
export function claimQuest(): QuestDef | null {
  const s = rpgStore.getState();
  const q = QUESTS[s.questIndex];
  if (!q || s.questProgress < q.need) return null;
  addExp(q.exp);
  addCopper(q.copper);
  addMaterial(q.stones);
  const next = s.questIndex + 1;
  rpgStore.setState({
    questIndex: next < QUESTS.length ? next : s.questIndex,
    questProgress: 0,
  });
  return QUESTS[next] ?? null;
}

/* ---------------- 强化 ---------------- */
export const upgradeCost = (plus: number) => ({
  stones: 1 + Math.floor(plus / 2),
  copper: 25 + plus * 30,
});

export function canUpgrade(item: WeaponItem, stones: number, copper: number) {
  const c = upgradeCost(item.plus ?? 0);
  return (item.plus ?? 0) < 9 && stones >= c.stones && copper >= c.copper;
}

/** 强化 +1（消耗材料），返回是否成功 */
export function upgradeWeapon(item: WeaponItem): boolean {
  const s = rpgStore.getState();
  const c = upgradeCost(item.plus ?? 0);
  if ((item.plus ?? 0) >= 9 || s.stones < c.stones || s.copper < c.copper) return false;
  rpgStore.setState({ stones: s.stones - c.stones, copper: s.copper - c.copper });
  item.plus = (item.plus ?? 0) + 1;
  item.power = Math.round(itemPower(item));
  return true;
}

/** 强化后的战力（每级 +15% 基础攻击） */
export function itemPower(item: WeaponItem) {
  const def = WEAPONS[item.weaponId];
  const atkSum = item.affixes.filter((a) => a.key === "atk").reduce((n, a) => n + a.value, 0);
  const plus = item.plus ?? 0;
  return def.dmg * (1 + plus * 0.15) * RARITY[item.rarity].scale * (1 + atkSum) * 10;
}

export function weaponAtkMul(item: WeaponItem | null): number {
  return 1 + (item?.plus ?? 0) * 0.15;
}

/* =====================================================================
 *  存档
 * ===================================================================== */
export const SAVE_VERSION = 7;

export interface SaveData {
  version: number;
  time: number;
  scene: SceneId;
  pos: { x: number; z: number };
  hp: number;
  qi: number;
  rpg: Omit<RPGState, "hasSave">;
  slots: (WeaponItem | null)[];
  active: 0 | 1;
  inventory: WeaponItem[];
  /** 心法等级表（v3 新增） */
  unlockedXinfa: Record<string, number>;
  /** 剩余悟性点（v3 新增） */
  insightPoints: number;
  /** 双兵连携统计（v4 新增） */
  combo: { best: number; total: number };
  /** 战意（v5 新增） */
  rage: number;
  /** 悬赏进度（v5 新增） */
  bounty: { active: string[]; progress: Record<string, number>; claimed: string[] };
  /** 江湖图鉴（v5 新增） */
  codex: CodexState;
  /** 已解锁传送点（v6 新增） */
  discoveredMaps: SceneId[];
  /** 丹药增益（v6 新增） */
  activeBuffs: ActiveBuff[];
  /** 回城点（v6 新增） */
  homePoint: SceneId;
  /** 已学会的武学套路（v7 新增） */
  learnedArts: string[];
  /** 当前启用套路（v7 新增） */
  equippedArt: string | null;
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const num0 = (v: unknown) => Math.max(0, Math.floor(num(v, 0)));

const cleanXinfa = (src: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (src && typeof src === "object") {
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      const lv = Math.min(XINFA_MAX, num0(v));
      if (lv > 0) out[k] = lv;
    }
  }
  return out;
};

const normScene = (v: unknown): SceneId =>
  v === "wilderness" || v === "canyon" || v === "capital" || v === "temple" || v === "village"
    ? v
    : "village";

/* ---------------- 存档字段清洗 ---------------- */
const cleanStr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const cleanCount = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === "object") {
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      const val = num0(n);
      if (val > 0) out[k] = val;
    }
  }
  return out;
};

/**
 * 武学套路清洗：
 * - 字段缺失（v6 及更早旧档）→ 默认已学会第一批全部 8 套，保证老玩家可立即体验
 * - 已有列表 → 只保留合法 id，去重
 */
const cleanArts = (v: unknown): string[] => {
  if (!Array.isArray(v)) return [...ALL_ART_IDS];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === "string" && x in ART_BY_ID && !out.includes(x)) out.push(x);
  }
  return out;
};

/** 兵器清洗：旧档没有 affixes 时补空数组，非法字段全部兜底 */
export function cleanItem(src: unknown): WeaponItem | null {
  if (!src || typeof src !== "object") return null;
  const it = src as Record<string, any>;
  const wid = it.weaponId;
  if (typeof wid !== "string" || !(wid in WEAPONS)) return null;
  const rarity = Math.max(0, Math.min(4, num0(it.rarity))) as 0 | 1 | 2 | 3 | 4;
  const affixes: Affix[] = [];
  if (Array.isArray(it.affixes)) {
    for (const a of it.affixes) {
      if (!a || typeof a.key !== "string") continue;
      const value = num(a.value, NaN);
      affixes.push({
        key: a.key,
        name: typeof a.name === "string" ? a.name : a.key,
        text: typeof a.text === "string" ? a.text : "",
        value: Number.isFinite(value) ? value : 0,
      });
    }
  }
  return {
    uid: num0(it.uid) || Math.floor(Math.random() * 1e9),
    weaponId: wid as WeaponId,
    rarity,
    name: typeof it.name === "string" && it.name ? it.name : WEAPONS[wid as WeaponId].name,
    affixes,
    power: Math.max(1, num(it.power, 1)),
    plus: Math.max(0, Math.min(9, num0(it.plus))),
  };
}

/**
 * 存档版本迁移：
 * - v2 → v3：补 unlockedXinfa / insightPoints（按 floor(level/2) 补发悟性点）
 * - 任何字段缺失都用默认值兜底，绝不因旧档报错
 */
export function migrateSave(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, any>;
  const rpgIn = (d.rpg && typeof d.rpg === "object" ? d.rpg : {}) as Record<string, any>;
  const version = num0(d.version);
  const level = Math.max(1, num0(rpgIn.level) || 1);

  const unlockedXinfa = cleanXinfa(d.unlockedXinfa ?? rpgIn.unlockedXinfa);
  const spent = spentInsight({ unlockedXinfa });

  let insightPoints = num0(d.insightPoints ?? rpgIn.insightPoints);
  if (version < 3) {
    // 旧档没有悟性点：按等级补发（已花费的部分要扣掉）
    insightPoints = Math.max(insightPoints, Math.floor(level / 2) - spent);
  }

  const scene = normScene(d.scene ?? rpgIn.scene);
  const active = d.active === 1 ? 1 : 0;
  const slots: (WeaponItem | null)[] = [null, null];
  if (Array.isArray(d.slots)) {
    slots[0] = cleanItem(d.slots[0]);
    slots[1] = cleanItem(d.slots[1]);
  }
  const inventory = Array.isArray(d.inventory)
    ? d.inventory.map((i: unknown) => cleanItem(i)).filter(Boolean) as WeaponItem[]
    : [];
  const comboBest = num0(d.combo?.best ?? rpgIn.comboBest);
  const comboTotal = num0(d.combo?.total ?? rpgIn.comboTotal);

  // v5：战意 / 悬赏 / 图鉴
  const bountyIn = (d.bounty ?? {}) as Record<string, unknown>;
  const codexIn = (d.codex ?? {}) as Record<string, unknown>;
  const codex: CodexState = {
    weapons: cleanStr(codexIn.weapons),
    kills: cleanCount(codexIn.kills),
    encounters: cleanStr(codexIn.encounters),
    affixes: cleanStr(codexIn.affixes),
    claimed: cleanStr(codexIn.claimed),
  };
  const rageVal = Math.max(0, Math.min(100, num(d.rage ?? rpgIn.rage, 0)));
  const discoveredMaps = (cleanStr(d.discoveredMaps).filter(
    (x) => x === "village" || x === "wilderness" || x === "canyon" || x === "capital" || x === "temple"
  ) as SceneId[]);
  if (!discoveredMaps.includes("village")) discoveredMaps.unshift("village");
  const activeBuffs: ActiveBuff[] = Array.isArray(d.activeBuffs)
    ? (d.activeBuffs as unknown[])
        .filter((b): b is Record<string, unknown> => Boolean(b) && typeof b === "object")
        .map((b) => ({ id: String(b.id ?? ""), t: Math.max(0, num(b.t, 0)) }))
        .filter((b) => b.id && b.t > 0)
    : [];
  const homePoint = normScene(d.homePoint);
  const learnedArts = cleanArts(d.learnedArts ?? rpgIn.learnedArts);
  const eqRaw = d.equippedArt ?? rpgIn.equippedArt;
  const equippedArt =
    typeof eqRaw === "string" && eqRaw in ART_BY_ID && learnedArts.includes(eqRaw) ? eqRaw : null;
  const bountyActive = cleanStr(bountyIn.active);
  const bountyProgress = cleanCount(bountyIn.progress);
  const bountyClaimed = cleanStr(bountyIn.claimed);

  return {
    version: SAVE_VERSION,
    time: num(d.time, Date.now()),
    scene,
    pos: {
      x: num(d.pos?.x, 0),
      z: num(d.pos?.z, 0),
    },
    hp: Math.max(1, num(d.hp, 240)),
    qi: Math.max(0, num(d.qi, 100)),
    rpg: {
      level,
      exp: Math.max(0, num(rpgIn.exp, 0)),
      attrPoints: num0(rpgIn.attrPoints),
      str: num0(rpgIn.str),
      vit: num0(rpgIn.vit),
      end: num0(rpgIn.end),
      agi: num0(rpgIn.agi),
      copper: num0(rpgIn.copper),
      stones: num0(rpgIn.stones),
      questIndex: Math.min(QUESTS.length - 1, num0(rpgIn.questIndex)),
      questProgress: num0(rpgIn.questProgress),
      unlockedXinfa,
      insightPoints,
      canyonUnlocked: Boolean(rpgIn.canyonUnlocked ?? d.canyonUnlocked ?? false),
      comboBest,
      comboTotal,
      rage: rageVal,
      bountyActive,
      bountyProgress,
      bountyClaimed,
      codex,
      discoveredMaps,
      activeBuffs,
      homePoint,
      learnedArts,
      equippedArt,
      scene,
      savedAt: num(rpgIn.savedAt, num(d.time, Date.now())),
    },
    slots,
    active: active as 0 | 1,
    inventory,
    unlockedXinfa,
    insightPoints,
    combo: { best: comboBest, total: comboTotal },
    rage: rageVal,
    bounty: { active: bountyActive, progress: bountyProgress, claimed: bountyClaimed },
    codex,
    discoveredMaps,
    activeBuffs,
    homePoint,
    learnedArts,
    equippedArt,
  };
}

export function saveGame(scene: SceneId, pos: { x: number; z: number }, hp: number, qi: number): SaveData | null {
  try {
    const st = gameStore.getState();
    const r = rpgStore.getState();
    const data: SaveData = {
      version: SAVE_VERSION,
      time: Date.now(),
      scene,
      pos: { x: pos.x, z: pos.z },
      hp: Math.round(hp),
      qi: Math.round(qi),
      rpg: {
        level: r.level, exp: r.exp, attrPoints: r.attrPoints,
        str: r.str, vit: r.vit, end: r.end, agi: r.agi,
        copper: r.copper, stones: r.stones,
        questIndex: r.questIndex, questProgress: r.questProgress,
        unlockedXinfa: { ...r.unlockedXinfa },
        insightPoints: r.insightPoints,
        canyonUnlocked: r.canyonUnlocked,
        comboBest: r.comboBest,
        comboTotal: r.comboTotal,
        rage: r.rage,
        bountyActive: [...r.bountyActive],
        bountyProgress: { ...r.bountyProgress },
        bountyClaimed: [...r.bountyClaimed],
        codex: {
          weapons: [...r.codex.weapons],
          kills: { ...r.codex.kills },
          encounters: [...r.codex.encounters],
          affixes: [...r.codex.affixes],
          claimed: [...r.codex.claimed],
        },
        discoveredMaps: [...r.discoveredMaps],
        activeBuffs: r.activeBuffs.map((b) => ({ ...b })),
        homePoint: r.homePoint,
        learnedArts: [...r.learnedArts],
        equippedArt: r.equippedArt,
        scene, savedAt: Date.now(),
      },
      slots: st.slots.map((i) => (i ? { ...i, affixes: [...i.affixes] } : null)),
      active: st.active,
      inventory: st.inventory.map((i) => ({ ...i, affixes: [...i.affixes] })),
      unlockedXinfa: { ...r.unlockedXinfa },
      insightPoints: r.insightPoints,
      combo: { best: r.comboBest, total: r.comboTotal },
      rage: r.rage,
      bounty: { active: [...r.bountyActive], progress: { ...r.bountyProgress }, claimed: [...r.bountyClaimed] },
      codex: {
        weapons: [...r.codex.weapons],
        kills: { ...r.codex.kills },
        encounters: [...r.codex.encounters],
        affixes: [...r.codex.affixes],
        claimed: [...r.codex.claimed],
      },
      discoveredMaps: [...r.discoveredMaps],
      activeBuffs: r.activeBuffs.map((b) => ({ ...b })),
      homePoint: r.homePoint,
      learnedArts: [...r.learnedArts],
      equippedArt: r.equippedArt,
    };
    // 存档不再落全局本地键：由 Game.saveNow 写入当前账号的云端名籍（并按账号镜像到本地）
    rpgStore.setState({ savedAt: data.time, hasSave: true });
    return data;
  } catch (err) {
    console.warn("[save] failed", err);
    return null;
  }
}

export function clearSave() {
  rpgStore.setState({ savedAt: 0, hasSave: false });
}

/** 把存档写回各 store（容错：任何字段缺失都取默认值） */
export function applySave(raw: SaveData) {
  const data = migrateSave(raw);
  if (!data) return;
  rpgStore.setState({ ...data.rpg, hasSave: true, savedAt: data.time });
  gameStore.setState({
    slots: [data.slots[0] ?? null, data.slots[1] ?? null],
    active: (data.active === 1 ? 1 : 0) as 0 | 1,
    inventory: data.inventory ?? [],
  });
}

export function newGameState() {
  rpgStore.setState({
    level: 1, exp: 0, attrPoints: 0,
    str: 0, vit: 0, end: 0, agi: 0,
    copper: 60, stones: 1,
    questIndex: 0, questProgress: 0,
    unlockedXinfa: {},
    insightPoints: 0,
    learnedArts: [...ALL_ART_IDS],
    equippedArt: null,
    canyonUnlocked: false,
    comboBest: 0, comboTotal: 0,
    rage: 0,
    discoveredMaps: ["village"], activeBuffs: [], homePoint: "village",
    bountyActive: [], bountyProgress: {}, bountyClaimed: [],
    codex: { weapons: [], kills: {}, encounters: [], affixes: [], claimed: [] },
    scene: "village", savedAt: 0, hasSave: false,
  });
}

/* =====================================================================
 *  按账号隔离的本地镜像存档：wuxia_save_${userKey}
 *  云端（token 绑定用户）为准，本地镜像仅用于断网兜底
 * ===================================================================== */
const SAVE_PREFIX = "wuxia_save_";

const userKeyOf = (email: string | null) =>
  (email ?? "guest").trim().toLowerCase().replace(/[^a-z0-9@._-]/g, "_") || "guest";

export function saveMirror(email: string | null, data: SaveData) {
  try {
    localStorage.setItem(SAVE_PREFIX + userKeyOf(email), JSON.stringify(data));
  } catch { /* 隐私模式或配额满，忽略 */ }
}

export function readMirror(email: string | null): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_PREFIX + userKeyOf(email));
    if (!raw) return null;
    return migrateSave(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearMirror(email: string | null) {
  try {
    localStorage.removeItem(SAVE_PREFIX + userKeyOf(email));
  } catch { /* ignore */ }
}

/** 当前账号的镜像键（调试用） */
export const mirrorKeyOf = (email: string | null) => SAVE_PREFIX + userKeyOf(email);

export function fmtTime(ts: number) {
  if (!ts) return "—";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const WEAPON_LABEL: Record<WeaponId, string> = Object.fromEntries(
  Object.entries(WEAPONS).map(([k, v]) => [k, v.name])
) as Record<WeaponId, string>;
