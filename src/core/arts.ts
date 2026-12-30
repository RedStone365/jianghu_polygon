/**
 * 武学套路运行时：当前生效套路、冷却表、存取操作
 * 冷却按 Game 实例隔离（WeakMap），切场景/重开时清空。
 */
import type { WeaponId } from "./palette";
import { ART_BY_ID, moveKey, type ArtDef, type ArtId, type ArtMove } from "./SchoolsAndArtsConfig";
import { rpgStore } from "./rpg";

/** 当前兵器可用的套路（已装备 && 已学会 && 兵器匹配） */
export function artForWeapon(weaponId: WeaponId): ArtDef | null {
  const s = rpgStore.getState();
  const id = s.equippedArt;
  if (!id) return null;
  const art = ART_BY_ID[id];
  if (!art) return null;
  if (!(s.learnedArts ?? []).includes(id)) return null;
  if (!art.weapons.includes(weaponId)) return null;
  return art;
}

/** 已装备但因兵器不符 / 未学会而不能生效的套路（界面提示用） */
export function equippedArtDef(): ArtDef | null {
  const id = rpgStore.getState().equippedArt;
  return id ? ART_BY_ID[id] ?? null : null;
}

export function equipArt(id: ArtId | null): void {
  const s = rpgStore.getState();
  if (id && !(s.learnedArts ?? []).includes(id)) return;
  rpgStore.setState({ equippedArt: id });
}

export function artKey(art: ArtDef, move: ArtMove): string {
  return moveKey(art, move);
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
