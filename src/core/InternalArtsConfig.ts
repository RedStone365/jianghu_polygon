/**
 * 内功心法配置（InternalArtsConfig）
 *
 * 1 套江湖通用内功 + 8 套门派特色内功；上限 9 层，消耗「修为」提升层数。
 * 纯数据 + 纯函数：不依赖 rpgStore / THREE / DOM（避免与 rpg.ts 形成循环引用）。
 *
 * 玩家同时只运行 1 套内功；判师后已学会的内功保留。
 */
import type { SchoolId } from "./SchoolsAndArtsConfig";

export type InternalArtId =
  | "internal_basic"
  | "internal_wudang"
  | "internal_shaolin"
  | "internal_emei"
  | "internal_gaibang"
  | "internal_tangmen"
  | "internal_jinyiwei"
  | "internal_junzitang"
  | "internal_jilegu";

/** 每层常驻加成（按层数线性叠加） */
export interface InternalBonus {
  /** 百分比加成：0.1 = +10% */
  hpPct?: number;
  qiPct?: number;
  /** 四维加成（直接加在角色四维上） */
  str?: number;
  vit?: number;
  end?: number;
  agi?: number;
  /** 暴击率 / 暴击伤害（加法，critDmg 0.06 = 暴击倍率 +0.06） */
  crit?: number;
  critDmg?: number;
  /** 外功防御 / 移动速度 */
  defense?: number;
  mspeed?: number;
}

export interface InternalArtDef {
  id: InternalArtId;
  schoolId: SchoolId;
  name: string;
  motto: string;
  color: number;
  /** 每层常驻加成 */
  perLayer: InternalBonus;
  /** 被动效果（固定数值，见下方常量） */
  passive: string;
  /** 获取途径提示 */
  source: string;
}

export const INTERNAL_MAX = 9;
export const INTERNAL_BASIC_ID: InternalArtId = "internal_basic";

/** 升层消耗（修为）：下标 = 当前层数 - 1（1→2 … 8→9） */
export const INTERNAL_COSTS = [120, 180, 260, 360, 480, 620, 800, 1000] as const;

/** 当前层数 → 下一层所需修为；已满层返回 null */
export function internalUpgradeCost(layer: number): number | null {
  if (layer >= INTERNAL_MAX) return null;
  return INTERNAL_COSTS[Math.max(0, Math.min(INTERNAL_COSTS.length - 1, layer - 1))];
}

/* ---------------- 被动常量（战斗 / 角色逻辑共用） ---------------- */
/** 江湖吐纳功：脱战回复速度提升 */
export const BASIC_REGEN_MUL = 0.3;
/** 太极神功：每次命中回气 / 护盾减伤 / 护盾持续 / 触发概率（1 层 ~ 9 层） */
export const WUDANG_HIT_QI = 2;
export const WUDANG_SHIELD_DR = 0.15;
export const WUDANG_SHIELD_DUR = 4;
export const wudangShieldChance = (layer: number) => 0.25 + 0.02 * (Math.max(1, layer) - 1);
/** 易筋经：受击减伤 / 削韧加成 */
export const SHAOLIN_DR = 0.15;
export const SHAOLIN_POISE = 0.2;
/** 玉女心经：对迟缓/流血目标暴伤倍率 / 低血回复 / 冷却 / 触发血线 */
export const EMEI_CRITDMG_MUL = 1.25;
export const EMEI_HEAL_PCT = 0.15;
export const EMEI_HEAL_CD = 30;
export const EMEI_LOW_HP = 0.4;
/** 降龙心法：低血增伤上限 / 重击与击飞技增伤 */
export const GAIBANG_LOWHP_MAX = 0.25;
export const GAIBANG_HEAVY_MUL = 1.15;
/** 毒经秘录：流血伤害加成 / 刷新持续时间概率（1 层 ~ 9 层） */
export const TANGMEN_BLEED_BONUS = 0.35;
export const tangmenRefreshChance = (layer: number) => 0.25 + 0.025 * (Math.max(1, layer) - 1);
/** 玄冥血功：对受控/破甲目标增伤 / 击杀回复 */
export const JINYIWEI_VS_STATE_MUL = 1.25;
export const JINYIWEI_KILL_HEAL = 0.1;
/** 明玉功：移速加成 / 换兵式与连携增伤 / 冷却缩短（秒） */
export const JUNZITANG_MSPEED = 0.15;
export const JUNZITANG_SWAP_MUL = 1.2;
export const JUNZITANG_CD_CUT = 1;
/** 修罗灭世功：生命偷取 / 暴击暗红爆发比例 */
export const JILEGU_LIFESTEAL = 0.08;
export const JILEGU_CRIT_BURST = 0.3;

export const INTERNAL_ARTS: InternalArtDef[] = [
  {
    id: "internal_basic", schoolId: "none", name: "江湖吐纳功",
    motto: "吐故纳新，气自绵长",
    color: 0x9fe8ff,
    perLayer: { hpPct: 0.1, qiPct: 0.05 },
    passive: "脱战后气血与真气回复速度提升 30%",
    source: "无门派初始赠送",
  },
  {
    id: "internal_wudang", schoolId: "wudang", name: "太极神功",
    motto: "阴阳相济，气走周身",
    color: 0x8fd0ff,
    perLayer: { end: 1, agi: 1, hpPct: 0.02, qiPct: 0.02 },
    passive: "每次命中敌人回复 2 点真气；受击时有概率凝成 4 秒真气护盾，抵消 15% 伤害",
    source: "拜入武当派习得",
  },
  {
    id: "internal_shaolin", schoolId: "shaolin", name: "易筋经",
    motto: "易筋锻骨，金刚不坏",
    color: 0xffd166,
    perLayer: { vit: 2, defense: 3 },
    passive: "被敌人击中时降低 15% 所受伤害；对敌人韧性（Poise）削减提升 20%",
    source: "拜入少林派习得",
  },
  {
    id: "internal_emei", schoolId: "emei", name: "玉女心经",
    motto: "清心玉映，寒梅自开",
    color: 0xffd6e6,
    perLayer: { agi: 1, crit: 0.015 },
    passive: "对迟缓 / 流血敌人的暴击伤害提升 25%；气血低于 40% 时自动回复 15% 气血（冷却 30 秒）",
    source: "拜入峨眉派习得",
  },
  {
    id: "internal_gaibang", schoolId: "gaibang", name: "降龙心法",
    motto: "亢龙有悔，愈战愈勇",
    color: 0xffb347,
    perLayer: { str: 2, hpPct: 0.04 },
    passive: "气血越低外功伤害越高（最高 +25%）；重击与击飞技伤害额外提升 15%",
    source: "拜入丐帮习得",
  },
  {
    id: "internal_tangmen", schoolId: "tangmen", name: "毒经秘录",
    motto: "见血封喉，毒行经络",
    color: 0xa8e06a,
    perLayer: { agi: 1, crit: 0.015 },
    passive: "流血伤害提升 35%；攻击流血目标时有概率刷新其持续时间",
    source: "拜入唐门习得",
  },
  {
    id: "internal_jinyiwei", schoolId: "jinyiwei", name: "玄冥血功",
    motto: "玄冥寒气，锁魂夺魄",
    color: 0xff7a6a,
    perLayer: { str: 2, vit: 1 },
    passive: "对拉扯 / 眩晕 / 破甲状态的敌人伤害提升 25%；击败敌人回复 10% 气血",
    source: "拜入锦衣卫习得",
  },
  {
    id: "internal_junzitang", schoolId: "junzitang", name: "明玉功",
    motto: "明玉无瑕，身随意动",
    color: 0xc8f0d0,
    perLayer: { agi: 2, end: 2 },
    passive: "移动速度 +15%；触发换兵式 / 连携时额外造成 20% 伤害并缩短 1 秒技能冷却",
    source: "拜入君子堂习得",
  },
  {
    id: "internal_jilegu", schoolId: "jilegu", name: "修罗灭世功",
    motto: "修罗血海，以杀止杀",
    color: 0xd04040,
    perLayer: { str: 2, critDmg: 0.06 },
    passive: "所有攻击附带 8% 生命偷取；暴击时额外爆发一次暗红真气伤害（30%）",
    source: "拜入极乐谷习得",
  },
];

export const INTERNAL_BY_ID: Record<string, InternalArtDef> = Object.fromEntries(
  INTERNAL_ARTS.map((a) => [a.id, a])
);

/** 门派 → 门派内功 id（无门派 / 散人 → 江湖吐纳功） */
export function schoolInternalArtId(schoolId?: string | null): InternalArtId {
  if (!schoolId || schoolId === "none") return INTERNAL_BASIC_ID;
  const hit = INTERNAL_ARTS.find((a) => a.schoolId === schoolId);
  return hit ? hit.id : INTERNAL_BASIC_ID;
}

/* ---------------- 纯函数：从存档切片读取内功状态 ---------------- */
export interface InternalSlice {
  learnedInternalArts?: string[];
  internalArtLevels?: Record<string, number>;
  activeInternalArtId?: string;
}

/** 某内功当前层数（未学会返回 0，学会则 1..9） */
export function internalLayer(s: InternalSlice, id: string): number {
  if (!(s.learnedInternalArts ?? []).includes(id)) return 0;
  const raw = s.internalArtLevels?.[id] ?? 1;
  return Math.max(1, Math.min(INTERNAL_MAX, Math.floor(raw)));
}

/** 当前运行的内功（未学会 / 非法 → 回落江湖吐纳功；连吐纳功都没学返回 null） */
export function activeInternal(s: InternalSlice): { def: InternalArtDef; layer: number } | null {
  const id = s.activeInternalArtId ?? INTERNAL_BASIC_ID;
  const lv = internalLayer(s, id);
  if (lv > 0 && INTERNAL_BY_ID[id]) return { def: INTERNAL_BY_ID[id], layer: lv };
  const bl = internalLayer(s, INTERNAL_BASIC_ID);
  return bl > 0 ? { def: INTERNAL_BY_ID[INTERNAL_BASIC_ID], layer: bl } : null;
}

export type InternalTotals = Required<InternalBonus>;

/** 当前运行内功按层数折算后的常驻加成合计 */
export function internalTotals(s: InternalSlice): InternalTotals {
  const cur = activeInternal(s);
  const out: InternalTotals = {
    hpPct: 0, qiPct: 0, str: 0, vit: 0, end: 0, agi: 0, crit: 0, critDmg: 0, defense: 0, mspeed: 0,
  };
  if (!cur) return out;
  const p = cur.def.perLayer;
  for (const k of Object.keys(out) as (keyof InternalBonus)[]) {
    out[k] = (p[k] ?? 0) * cur.layer;
  }
  return out;
}

const BONUS_FMT: { key: keyof InternalBonus; label: string; pct: boolean }[] = [
  { key: "hpPct", label: "气血上限", pct: true },
  { key: "qiPct", label: "真气上限", pct: true },
  { key: "str", label: "力量", pct: false },
  { key: "vit", label: "体魄", pct: false },
  { key: "end", label: "耐力", pct: false },
  { key: "agi", label: "敏捷", pct: false },
  { key: "crit", label: "暴击率", pct: true },
  { key: "critDmg", label: "暴击伤害", pct: true },
  { key: "defense", label: "外功防御", pct: false },
  { key: "mspeed", label: "移动速度", pct: true },
];

/** 常驻加成逐条文案（含每层与当前层合计） */
export function internalBonusLines(def: InternalArtDef, layer: number): string[] {
  const out: string[] = [];
  for (const b of BONUS_FMT) {
    const per = def.perLayer[b.key];
    if (!per) continue;
    const fmt = (v: number) => (b.pct ? `+${Number((v * 100).toFixed(1))}%` : `+${Number(v.toFixed(1))}`);
    if (layer > 0) {
      out.push(`${b.label} ${fmt(per)}/层（当前 ${fmt(per * layer)}）`);
    } else {
      out.push(`${b.label} ${fmt(per)}/层`);
    }
  }
  return out;
}

/* ---------------- 测试用离散判定（与战斗代码同源） ---------------- */
export interface InternalTargetFlags {
  stunned?: boolean;
  pulled?: boolean;
  armorBroken?: boolean;
  slowed?: boolean;
  bleeding?: boolean;
}

/** 降龙心法：重击 / 击飞技增伤 */
export function internalHeavyMul(id: string | null | undefined): number {
  return id === "internal_gaibang" ? GAIBANG_HEAVY_MUL : 1;
}
/** 玄冥血功：对 PULL / STUN / ARMOR_BREAK 目标增伤 */
export function internalVsStateMul(id: string | null | undefined, f: InternalTargetFlags): number {
  return id === "internal_jinyiwei" && (f.pulled || f.stunned || f.armorBroken) ? JINYIWEI_VS_STATE_MUL : 1;
}
/** 玉女心经：对 SLOW / BLEED 目标的暴击伤害倍率 */
export function internalCritDmgMul(id: string | null | undefined, f: InternalTargetFlags): number {
  return id === "internal_emei" && (f.slowed || f.bleeding) ? EMEI_CRITDMG_MUL : 1;
}
