/**
 * 内功运行时：学习 / 切换运行 / 消耗修为提升层数 / 拜师补发。
 * 纯配置与数值计算在 InternalArtsConfig.ts；此处只读写 rpgStore。
 */
import { rpgStore } from "./rpg";
import {
  INTERNAL_ARTS, INTERNAL_BASIC_ID, INTERNAL_BY_ID, INTERNAL_MAX, internalLayer, internalUpgradeCost,
  schoolInternalArtId,
  type InternalArtDef,
} from "./InternalArtsConfig";

export interface InternalResult {
  ok: boolean;
  reason?: string;
  id?: string;
  layer?: number;
}

export function isInternalLearned(id: string): boolean {
  return (rpgStore.getState().learnedInternalArts ?? []).includes(id);
}

/** 学会一套内功（默认 1 层；已学则不变）；返回是否为新学会 */
export function learnInternalArt(id: string): boolean {
  const def: InternalArtDef | undefined = INTERNAL_BY_ID[id];
  if (!def) return false;
  const s = rpgStore.getState();
  const learned = s.learnedInternalArts ?? [];
  if (learned.includes(id)) return false;
  rpgStore.setState({
    learnedInternalArts: [...learned, id],
    internalArtLevels: { ...(s.internalArtLevels ?? {}), [id]: 1 },
  });
  return true;
}

/** 切换当前运行的内功（同时只能运行 1 套，需已学会） */
export function activateInternalArt(id: string): InternalResult {
  const def = INTERNAL_BY_ID[id];
  if (!def) return { ok: false, reason: "没有这套内功" };
  if (!isInternalLearned(id)) return { ok: false, reason: `尚未习得《${def.name}》` };
  rpgStore.setState({ activeInternalArtId: id });
  return { ok: true, id, layer: internalLayer(rpgStore.getState(), id) };
}

/** 消耗修为提升内功层数（1→9） */
export function upgradeInternalArt(id: string): InternalResult {
  const def = INTERNAL_BY_ID[id];
  if (!def) return { ok: false, reason: "没有这套内功" };
  const s = rpgStore.getState();
  if (!isInternalLearned(id)) return { ok: false, reason: `尚未习得《${def.name}》` };
  const lv = internalLayer(s, id);
  const cost = internalUpgradeCost(lv);
  if (cost === null) return { ok: false, reason: `《${def.name}》已至第 ${INTERNAL_MAX} 层`, layer: lv };
  if ((s.cultivationExp ?? 0) < cost) {
    return { ok: false, reason: `修为不足（还需 ${cost - Math.floor(s.cultivationExp ?? 0)} 点修为）`, layer: lv };
  }
  rpgStore.setState({
    cultivationExp: Math.floor((s.cultivationExp ?? 0) - cost),
    internalArtLevels: { ...(s.internalArtLevels ?? {}), [id]: lv + 1 },
  });
  return { ok: true, id, layer: lv + 1 };
}

/** 拜师补发门派内功：返回新学会的内功 id（无新学会返回 null） */
export function grantSchoolInternalArt(schoolId: string): string | null {
  const id = schoolInternalArtId(schoolId);
  if (id === INTERNAL_BASIC_ID) return null;
  return learnInternalArt(id) ? id : null;
}

export { INTERNAL_ARTS, INTERNAL_BASIC_ID, INTERNAL_BY_ID, INTERNAL_MAX };
