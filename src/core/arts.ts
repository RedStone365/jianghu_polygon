/**
 * 武学套路运行时：主副手各自绑定一套套路、兵器回落规则、冷却表。
 * 冷却按 Game 实例隔离（WeakMap），切场景/重开时清空。
 */
import type { WeaponId } from "./palette";
import {
  ART_BY_ID, ART_LEVEL_MAX, ENTRY_ART_ID, WEAPON_LABEL_TEXT, moveKey, weaponNames,
  type MartialArtSet, type MartialArtSkill,
} from "./SchoolsAndArtsConfig";
import { rpgStore } from "./rpg";
import { gameStore } from "./items";

export type Slot = 0 | 1;

/** 某个套路是否已学会 */
export function isLearned(id: string | null | undefined): boolean {
  return Boolean(id && (rpgStore.getState().learnedArts ?? []).includes(id));
}

/** 某槽位绑定的套路 id */
export function boundArtId(slot: Slot): string {
  const s = rpgStore.getState();
  return (slot === 0 ? s.activePrimaryArtId : s.activeSecondaryArtId) || "";
}

/** 某槽位当前装备的兵器类型 */
export function slotWeaponId(slot: Slot): WeaponId | null {
  return gameStore.getState().slots[slot]?.weaponId ?? null;
}

/** 套路是否可用于某兵器（已实装 + 兵器类型匹配） */
export function artCompatible(art: MartialArtSet | null | undefined, weaponId: WeaponId | null | undefined): boolean {
  if (!art || art.playable === false || !art.skills?.length) return false;
  if (!weaponId) return false;
  return art.requiredWeaponTypes.includes(weaponId);
}

/** 槽位绑定的套路（不检查兵器是否匹配，供界面展示绑定状态） */
export function boundArtDef(slot: Slot): MartialArtSet | null {
  const id = boundArtId(slot);
  if (!id) return null;
  const art = ART_BY_ID[id];
  if (!art || art.playable === false || !isLearned(id)) return null;
  return art;
}

/** 结算槽位实际生效的套路：绑定且匹配 → 绑定套路；否则回落散人入门功法（适配所有兵器） */
export function artForSlot(slot: Slot, weaponId?: WeaponId | null): MartialArtSet | null {
  const wid = weaponId ?? slotWeaponId(slot);
  const bound = boundArtDef(slot);
  if (bound && artCompatible(bound, wid)) return bound;
  const entry = ART_BY_ID[ENTRY_ART_ID];
  if (entry && isLearned(entry.id) && artCompatible(entry, wid)) return entry;
  // 极端情况（入门功法被异常改坏）：直接返回入门功法，保证游戏始终可出招
  return entry ?? null;
}

/** 当前主手（激活槽位）生效的套路 */
export function artForWeapon(weaponId: WeaponId): MartialArtSet | null {
  const slot = (gameStore.getState().active ?? 0) as Slot;
  return artForSlot(slot, weaponId);
}

export interface BindResult {
  ok: boolean;
  reason?: string;
  art?: MartialArtSet;
}

/** 把套路绑定到主手 / 副手（要求已学会、已实装、且与槽位兵器类型匹配） */
export function bindArtToSlot(slot: Slot, artId: string): BindResult {
  const art = ART_BY_ID[artId];
  if (!art) return { ok: false, reason: "没有这套武学" };
  if (art.playable === false || !art.skills?.length) {
    return { ok: false, reason: `《${art.name}》招式尚未开放，敬请期待后续批次` };
  }
  if (!isLearned(artId)) {
    return { ok: false, reason: `尚未习得《${art.name}》` };
  }
  const wid = slotWeaponId(slot);
  const hand = slot === 0 ? "主手" : "副手";
  if (!wid) return { ok: false, reason: `${hand}未装备兵器，无法绑定套路` };
  if (!art.requiredWeaponTypes.includes(wid)) {
    return {
      ok: false,
      reason: `《${art.name}》需以「${weaponNames(art)}」施展，当前${hand}兵器为「${WEAPON_LABEL_TEXT[wid] ?? wid}」，无法启用`,
    };
  }
  rpgStore.setState(slot === 0 ? { activePrimaryArtId: artId } : { activeSecondaryArtId: artId });
  return { ok: true, art };
}

/** 把某套路同时尝试绑定到主副手（只绑匹配的槽位），返回已绑定的槽位 */
export function bindArtToMatchingSlots(artId: string): Slot[] {
  const art = ART_BY_ID[artId];
  if (!art) return [];
  const out: Slot[] = [];
  for (const slot of [0, 1] as Slot[]) {
    const wid = slotWeaponId(slot);
    if (wid && art.requiredWeaponTypes.includes(wid)) {
      rpgStore.setState(slot === 0 ? { activePrimaryArtId: artId } : { activeSecondaryArtId: artId });
      out.push(slot);
    }
  }
  return out;
}

export function artKey(art: MartialArtSet, skill: MartialArtSkill): string {
  return moveKey(art, skill);
}

/* ---------------- 冷却表 ---------------- */
const cooldowns = new WeakMap<object, Record<string, number>>();

function table(game: object): Record<string, number> {
  let t = cooldowns.get(game);
  if (!t) {
    t = {};
    cooldowns.set(game, t);
  }
  return t;
}

export function setArtCd(game: object, key: string, sec: number): void {
  table(game)[key] = Math.max(0, sec);
}

export function artCdLeft(game: object, key: string): number {
  return table(game)[key] ?? 0;
}

/** 每帧推进冷却 */
export function tickArts(game: object, dt: number): void {
  const t = cooldowns.get(game);
  if (!t) return;
  for (const k of Object.keys(t)) {
    const v = t[k] - dt;
    t[k] = v > 0 ? v : 0;
  }
}

export function resetArtCds(game: object): void {
  cooldowns.set(game, {});
}

/* =====================================================================
 *  武学套路升重（1~9 重）
 *  - 伤害倍率：基础倍率 × (1 + (重数 - 1) × 0.08)
 *  - 冷却缩减：每重 -2%（最多 -16%）
 *  - 3 重：该套路所有招式真气消耗 -15%
 *  - 6 重：该套路触发的 STUN / KNOCKUP / BLEED / ARMOR_BREAK / SLOW 持续 +20%，削韧 +20%
 *  - 9 重（大圆满）：使用该套路攻击时暴击率额外 +10%
 * ===================================================================== */
export { ART_LEVEL_MAX };
export const ART_LEVEL_POWER = 0.08;
export const ART_LEVEL_CD = 0.02;
export const ART_LEVEL_CD_CAP = 0.16;
export const ART_LEVEL_QI_MUL = 0.85;
export const ART_LEVEL_STATUS = 0.2;
export const ART_LEVEL_CRIT = 0.1;

/** 升重消耗（修为 + 铜钱）：下标 = 当前重数 - 1（1→2 … 8→9） */
export const ART_LEVEL_COSTS: { cultivation: number; copper: number }[] = [
  { cultivation: 150, copper: 30 },
  { cultivation: 240, copper: 45 },
  { cultivation: 340, copper: 65 },
  { cultivation: 460, copper: 90 },
  { cultivation: 600, copper: 120 },
  { cultivation: 760, copper: 160 },
  { cultivation: 960, copper: 210 },
  { cultivation: 1200, copper: 300 },
];

export function artUpgradeCost(layer: number): { cultivation: number; copper: number } | null {
  if (layer >= ART_LEVEL_MAX) return null;
  return ART_LEVEL_COSTS[Math.max(0, Math.min(ART_LEVEL_COSTS.length - 1, layer - 1))];
}

const clampLv = (lv: number) => Math.max(1, Math.min(ART_LEVEL_MAX, Math.floor(lv || 1)));

/** 某套路当前重数（未记录视为 1 重） */
export function artLevelOf(id: string): number {
  return clampLv(rpgStore.getState().artLevels?.[id] ?? 1);
}

/** 重数 → 伤害倍率 */
export const artDmgMul = (lv: number) => 1 + (clampLv(lv) - 1) * ART_LEVEL_POWER;
/** 重数 → 冷却倍率（每重 -2%，最多 -16%） */
export const artCdMul = (lv: number) => 1 - Math.min(ART_LEVEL_CD_CAP, (clampLv(lv) - 1) * ART_LEVEL_CD);
/** 重数 → 真气消耗倍率（3 重起 -15%） */
export const artQiMul = (lv: number) => (clampLv(lv) >= 3 ? ART_LEVEL_QI_MUL : 1);
/** 重数 → 状态持续 / 削韧倍率（6 重起 +20%） */
export const artStatusMul = (lv: number) => (clampLv(lv) >= 6 ? 1 + ART_LEVEL_STATUS : 1);
/** 重数 → 暴击率加成（9 重起 +10%） */
export const artCritBonus = (lv: number) => (clampLv(lv) >= 9 ? ART_LEVEL_CRIT : 0);

/** 招式实际真气消耗（按重数折算，四舍五入） */
export function artQiCost(base: number, lv: number): number {
  if (base <= 0) return 0;
  return Math.max(1, Math.round(base * artQiMul(lv)));
}

export interface ArtLevelUpResult {
  ok: boolean;
  reason?: string;
  level?: number;
}

/** 消耗修为与铜钱提升套路重数（需已学会、未满 9 重） */
export function artLevelUp(id: string): ArtLevelUpResult {
  const art = ART_BY_ID[id];
  if (!art) return { ok: false, reason: "没有这套武学" };
  const s = rpgStore.getState();
  if (!isLearned(id)) return { ok: false, reason: `尚未习得《${art.name}》` };
  if (art.playable === false || !art.skills?.length) return { ok: false, reason: `《${art.name}》招式尚未开放` };
  const lv = artLevelOf(id);
  const cost = artUpgradeCost(lv);
  if (!cost) return { ok: false, reason: "已至第 9 重 · 大圆满", level: lv };
  if ((s.cultivationExp ?? 0) < cost.cultivation) {
    return { ok: false, reason: `修为不足（还需 ${cost.cultivation - Math.floor(s.cultivationExp ?? 0)} 点修为）` };
  }
  if ((s.copper ?? 0) < cost.copper) {
    return { ok: false, reason: `铜钱不足（还需 ${cost.copper - s.copper} 文）` };
  }
  rpgStore.setState({
    cultivationExp: Math.floor((s.cultivationExp ?? 0) - cost.cultivation),
    copper: s.copper - cost.copper,
    artLevels: { ...(s.artLevels ?? {}), [id]: lv + 1 },
  });
  return { ok: true, level: lv + 1 };
}

/** 缩短全部招式冷却（明玉功 · 换兵式） */
export function reduceArtCds(game: object, sec: number): void {
  const t = cooldowns.get(game);
  if (!t || sec <= 0) return;
  for (const k of Object.keys(t)) t[k] = Math.max(0, t[k] - sec);
}
