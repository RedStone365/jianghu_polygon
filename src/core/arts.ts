/**
 * 武学套路运行时：主副手各自绑定一套套路、兵器回落规则、冷却表。
 * 冷却按 Game 实例隔离（WeakMap），切场景/重开时清空。
 */
import type { WeaponId } from "./palette";
import {
  ART_BY_ID, ENTRY_ART_ID, WEAPON_LABEL_TEXT, moveKey, weaponNames,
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
