import { createStore } from "zustand/vanilla";
import { gameStore, statsFromItem, type Affix, type Stats, type WeaponItem } from "./items";
import { RARITY, WEAPONS, type WeaponId } from "./palette";
import { qiMaxBonus, regenMul, spentInsight, XINFA_MAX, type XinfaSlice } from "./xinfa";
import { ART_BY_ID, ART_LEVEL_MAX, ENTRY_ART_ID, LEGACY_ART_ALIASES, SCHOOL_BY_ID, SCROLL_BY_ART } from "./SchoolsAndArtsConfig";
import {
  INTERNAL_BASIC_ID, INTERNAL_BY_ID, INTERNAL_MAX, BASIC_REGEN_MUL, activeInternal, internalTotals,
  schoolInternalArtId,
} from "./InternalArtsConfig";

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
  /** 额外奖励的修为（v9） */
  cultivation: number;
}

export const QUESTS: QuestDef[] = [
  { id: "q1", name: "初入江湖", desc: "击败 5 名荒郊山贼", target: "bandit", need: 5, exp: 150, stones: 2, copper: 30, cultivation: 100 },
  { id: "q2", name: "狼患未平", desc: "猎杀 8 头恶狼", target: "wolf", need: 8, exp: 300, stones: 3, copper: 60, cultivation: 150 },
  { id: "q3", name: "叛徒踪迹", desc: "击退 3 名叛逃刀客", target: "swordsman", need: 3, exp: 520, stones: 4, copper: 120, cultivation: 220 },
  { id: "q4", name: "荒郊肃清", desc: "再退 10 名山贼", target: "bandit", need: 10, exp: 780, stones: 6, copper: 200, cultivation: 320 },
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
  /** 所属门派（"none" = 无门派散人） */
  schoolId: string;
  /** 门派声望（拜师后累积，达标解锁镇派武学） */
  schoolReputation: number;
  /** 已学会的武学套路 */
  learnedArts: string[];
  /** 主手 / 副手各自绑定的套路 id（与兵器类型不匹配时回落散人入门功法） */
  activePrimaryArtId: string;
  activeSecondaryArtId: string;
  /** 古谱残卷：artId -> 数量 */
  artScrolls: Record<string, number>;
  /** 历练 / 修为值（v9：套路升重与内功修炼共用） */
  cultivationExp: number;
  /** 武学套路重数：artId -> 1..9（缺省视为 1 重） */
  artLevels: Record<string, number>;
  /** 已学会的内功（v9：默认含江湖吐纳功） */
  learnedInternalArts: string[];
  /** 内功层数：internalId -> 1..9 */
  internalArtLevels: Record<string, number>;
  /** 当前运行的内功（同时只能运行 1 套） */
  activeInternalArtId: string;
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
  schoolId: "none",
  schoolReputation: 0,
  learnedArts: [ENTRY_ART_ID],
  activePrimaryArtId: ENTRY_ART_ID,
  activeSecondaryArtId: ENTRY_ART_ID,
  artScrolls: {},
  cultivationExp: 0,
  artLevels: {},
  learnedInternalArts: [INTERNAL_BASIC_ID],
  internalArtLevels: { [INTERNAL_BASIC_ID]: 1 },
  activeInternalArtId: INTERNAL_BASIC_ID,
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
/** 击杀敌人获得的修为比例（约为敌人经验值的 60%） */
export const KILL_CULT_RATIO = 0.6;
export const cultivationFromKill = (exp: number) => Math.max(1, Math.round(exp * KILL_CULT_RATIO));

export const maxHpOf = (s = rpgStore.getState()) => {
  const it = internalTotals(s);
  return Math.round((240 + (s.vit + it.vit) * 25) * (1 + it.hpPct));
};
export const maxQiOf = (s = rpgStore.getState()) => {
  const it = internalTotals(s);
  return Math.round((100 + (s.end + it.end) * 10 + qiMaxBonus(s as XinfaSlice)) * (1 + it.qiPct));
};
/** 脱战回复倍率（归元诀 + 江湖吐纳功） */
export const regenFactor = (s = rpgStore.getState()) =>
  regenMul(s as XinfaSlice) * (activeInternal(s)?.def.id === INTERNAL_BASIC_ID ? 1 + BASIC_REGEN_MUL : 1);

/** 增加修为（历练值） */
export function addCultivation(n: number): number {
  if (!n) return rpgStore.getState().cultivationExp;
  const next = Math.max(0, Math.floor(rpgStore.getState().cultivationExp + n));
  rpgStore.setState({ cultivationExp: next });
  return next;
}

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
  // 内功常驻加成：四维按「基础四维 + 内功加成」折算，再叠加百分比与直接数值
  const it = internalTotals(s);
  const str = s.str + it.str, vit = s.vit + it.vit, end = s.end + it.end, agi = s.agi + it.agi;
  const out = { ...base };
  out.flatAtk += str * 3;
  out.defense += vit * 1 + it.defense;
  out.crit = Math.min(0.95, out.crit + agi * 0.008 + it.crit);
  out.mspeed += agi * 0.0025 + it.mspeed;
  out.haste += agi * 0.004;
  out.qiregen += end * 0.08;
  out.critDmg += it.critDmg;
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
  addCultivation(q.cultivation ?? 0);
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
export const SAVE_VERSION = 9;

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
  /** 所属门派（v8 新增，默认 "none" 无门派） */
  schoolId: string;
  /** 门派声望（v8 新增） */
  schoolReputation: number;
  /** 已学会的武学套路（v7 引入，v8 起默认含入门功法） */
  learnedArts: string[];
  /** 主手 / 副手绑定的套路（v8 新增） */
  activePrimaryArtId: string;
  activeSecondaryArtId: string;
  /** 古谱残卷数量（v8 新增） */
  artScrolls: Record<string, number>;
  /** 历练 / 修为值（v9 新增，默认 0） */
  cultivationExp: number;
  /** 武学套路重数：artId -> 1..9（v9 新增，默认 {}，已学套路视为 1 重） */
  artLevels: Record<string, number>;
  /** 已学会的内功（v9 新增，默认 ['internal_basic']） */
  learnedInternalArts: string[];
  /** 内功层数（v9 新增，默认 { internal_basic: 1 }） */
  internalArtLevels: Record<string, number>;
  /** 当前运行的内功（v9 新增，默认 'internal_basic'） */
  activeInternalArtId: string;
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
 * - 字段缺失（v7 及更早旧档）→ 至少包含散人入门功法，保证随时能出招
 * - 已有列表 → 只保留合法 id，去重
 */
const cleanArts = (v: unknown): string[] => {
  const out: string[] = [];
  const add = (raw: string) => {
    // 旧版 id（如 jinyiwei_yingzhuagong）迁移为现行 id
    const id = LEGACY_ART_ALIASES[raw] ?? raw;
    if (id in ART_BY_ID && !out.includes(id)) out.push(id);
  };
  if (Array.isArray(v)) {
    for (const x of v) if (typeof x === "string") add(x);
  }
  if (!out.includes(ENTRY_ART_ID)) out.unshift(ENTRY_ART_ID);
  return out;
};

/** 古谱残卷清洗：只接受已登记的残卷 id，数量夹在 0~need */
const cleanScrolls = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === "object") {
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      const def = SCROLL_BY_ART[k];
      if (!def) continue;
      const val = Math.min(def.need, num0(n));
      if (val > 0) out[k] = val;
    }
  }
  return out;
};

/** 套路重数清洗：合法 id、1~9 夹取；旧 id 别名迁移 */
const cleanArtLevels = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === "object") {
    for (const [raw, n] of Object.entries(v as Record<string, unknown>)) {
      const id = LEGACY_ART_ALIASES[raw] ?? raw;
      if (!(id in ART_BY_ID)) continue;
      const lv = Math.max(1, Math.min(ART_LEVEL_MAX, num0(n)));
      out[id] = Math.max(out[id] ?? 1, lv);
    }
  }
  return out;
};

/** 已学内功清洗：至少含江湖吐纳功；曾拜入某门派则自动补发对应门派内功（老档过渡） */
const cleanInternalLearned = (v: unknown, schoolId: string): string[] => {
  const out: string[] = [];
  const add = (id: string) => {
    if (id in INTERNAL_BY_ID && !out.includes(id)) out.push(id);
  };
  if (Array.isArray(v)) for (const x of v) if (typeof x === "string") add(x);
  if (!out.includes(INTERNAL_BASIC_ID)) out.unshift(INTERNAL_BASIC_ID);
  if (schoolId !== "none") add(schoolInternalArtId(schoolId));
  return out;
};

/** 内功层数清洗：只保留已学内功，1~9 夹取，缺省补 1 */
const cleanInternalLevels = (v: unknown, learned: string[]): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === "object") {
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      if (!(k in INTERNAL_BY_ID) || !learned.includes(k)) continue;
      out[k] = Math.max(1, Math.min(INTERNAL_MAX, num0(n)));
    }
  }
  for (const id of learned) if (!out[id]) out[id] = 1;
  return out;
};

/** 绑定槽位清洗：必须已学会、已实装且与槽位兵器匹配，否则回落入门功法 */
const cleanBind = (v: unknown, learned: string[], weaponId: WeaponId | null | undefined): string => {
  const id = typeof v === "string" ? (LEGACY_ART_ALIASES[v] ?? v) : null;
  if (id && learned.includes(id)) {
    const a = ART_BY_ID[id];
    if (a && a.playable !== false && a.skills?.length && weaponId && a.requiredWeaponTypes.includes(weaponId)) {
      return id;
    }
  }
  return ENTRY_ART_ID;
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
  const schoolRaw = d.schoolId ?? rpgIn.schoolId;
  const schoolId =
    typeof schoolRaw === "string" && (schoolRaw === "none" || schoolRaw in SCHOOL_BY_ID) ? schoolRaw : "none";
  const schoolReputation = Math.min(9999, num0(d.schoolReputation ?? rpgIn.schoolReputation));
  const artScrolls = cleanScrolls(d.artScrolls ?? rpgIn.artScrolls);
  // v9：修为 / 套路重数 / 内功
  const cultivationExp = Math.max(0, Math.floor(num(d.cultivationExp ?? rpgIn.cultivationExp, 0)));
  const artLevels = cleanArtLevels(d.artLevels ?? rpgIn.artLevels);
  const learnedInternalArts = cleanInternalLearned(d.learnedInternalArts ?? rpgIn.learnedInternalArts, schoolId);
  const internalArtLevels = cleanInternalLevels(d.internalArtLevels ?? rpgIn.internalArtLevels, learnedInternalArts);
  const activeInternalRaw = d.activeInternalArtId ?? rpgIn.activeInternalArtId;
  const activeInternalArtId =
    typeof activeInternalRaw === "string" && learnedInternalArts.includes(activeInternalRaw)
      ? activeInternalRaw
      : INTERNAL_BASIC_ID;
  const w0 = slots[0]?.weaponId ?? null;
  const w1 = slots[1]?.weaponId ?? null;
  let activePrimaryArtId = cleanBind(d.activePrimaryArtId ?? rpgIn.activePrimaryArtId, learnedArts, w0);
  let activeSecondaryArtId = cleanBind(d.activeSecondaryArtId ?? rpgIn.activeSecondaryArtId, learnedArts, w1);
  // v7 旧档只有 equippedArt：按兵器匹配自动挂载到主 / 副手，其余回落入门功法
  const legacyRaw = d.equippedArt ?? rpgIn.equippedArt;
  const legacyEq = typeof legacyRaw === "string" ? (LEGACY_ART_ALIASES[legacyRaw] ?? legacyRaw) : legacyRaw;
  if (typeof legacyEq === "string" && learnedArts.includes(legacyEq)) {
    const la = ART_BY_ID[legacyEq];
    if (la && la.playable !== false && la.skills?.length) {
      if (w0 && la.requiredWeaponTypes.includes(w0)) activePrimaryArtId = legacyEq;
      if (w1 && la.requiredWeaponTypes.includes(w1)) activeSecondaryArtId = legacyEq;
    }
  }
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
      schoolId,
      schoolReputation,
      learnedArts,
      activePrimaryArtId,
      activeSecondaryArtId,
      artScrolls,
      cultivationExp,
      artLevels,
      learnedInternalArts,
      internalArtLevels,
      activeInternalArtId,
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
    schoolId,
    schoolReputation,
    learnedArts,
    activePrimaryArtId,
    activeSecondaryArtId,
    artScrolls,
    cultivationExp,
    artLevels,
    learnedInternalArts,
    internalArtLevels,
    activeInternalArtId,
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
        schoolId: r.schoolId,
        schoolReputation: r.schoolReputation,
        learnedArts: [...r.learnedArts],
        activePrimaryArtId: r.activePrimaryArtId,
        activeSecondaryArtId: r.activeSecondaryArtId,
        artScrolls: { ...r.artScrolls },
        cultivationExp: r.cultivationExp,
        artLevels: { ...r.artLevels },
        learnedInternalArts: [...r.learnedInternalArts],
        internalArtLevels: { ...r.internalArtLevels },
        activeInternalArtId: r.activeInternalArtId,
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
      schoolId: r.schoolId,
      schoolReputation: r.schoolReputation,
      learnedArts: [...r.learnedArts],
      activePrimaryArtId: r.activePrimaryArtId,
      activeSecondaryArtId: r.activeSecondaryArtId,
      artScrolls: { ...r.artScrolls },
      cultivationExp: r.cultivationExp,
      artLevels: { ...r.artLevels },
      learnedInternalArts: [...r.learnedInternalArts],
      internalArtLevels: { ...r.internalArtLevels },
      activeInternalArtId: r.activeInternalArtId,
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
    schoolId: "none",
    schoolReputation: 0,
    learnedArts: [ENTRY_ART_ID],
    activePrimaryArtId: ENTRY_ART_ID,
    activeSecondaryArtId: ENTRY_ART_ID,
    artScrolls: {},
    cultivationExp: 0,
    artLevels: {},
    learnedInternalArts: [INTERNAL_BASIC_ID],
    internalArtLevels: { [INTERNAL_BASIC_ID]: 1 },
    activeInternalArtId: INTERNAL_BASIC_ID,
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
