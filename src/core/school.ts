/**
 * 门派修行：拜师 / 判师 / 门派声望 / 古谱残卷
 */
import {
  ART_BY_ID, ENTRY_ART_ID, SCHOOL_BY_ID, SCROLL_ARTS, SCROLL_BY_ART,
  type SchoolDef,
} from "./SchoolsAndArtsConfig";
import { rpgStore } from "./rpg";
import { slotWeaponId } from "./arts";
import { grantSchoolInternalArt } from "./internal";

/** 判师安家费（铜钱） */
export const BETRAY_COST = 100;
/** 野外 / 悬赏带来的门派声望 */
export const REP_BOUNTY = 15;
export const REP_BOSS = 30;
export const REP_ELITE = 8;
export const REP_KILL = 1;

export function schoolDef(id?: string | null): SchoolDef | null {
  if (!id || id === "none") return null;
  return SCHOOL_BY_ID[id] ?? null;
}

export function currentSchool(): SchoolDef | null {
  return schoolDef(rpgStore.getState().schoolId);
}

export interface RepResult {
  rep: number;
  /** 本次声望达标自动领悟的镇派套路 id */
  unlocked: string | null;
}

/** 增加当前门派声望；达到阈值自动解锁已实装的镇派武学 */
export function addSchoolRep(n: number): RepResult {
  const s = rpgStore.getState();
  if (s.schoolId === "none" || n <= 0) return { rep: s.schoolReputation, unlocked: null };
  const def = SCHOOL_BY_ID[s.schoolId];
  const rep = Math.min(9999, s.schoolReputation + n);
  let learnedArts = s.learnedArts;
  let unlocked: string | null = null;
  if (def?.supremeArtId) {
    const art = ART_BY_ID[def.supremeArtId];
    if (art && art.playable !== false && art.skills?.length && rep >= def.repThreshold && !learnedArts.includes(art.id)) {
      learnedArts = [...learnedArts, art.id];
      unlocked = art.id;
    }
  }
  rpgStore.setState({ schoolReputation: rep, learnedArts });
  if (unlocked) {
    const art = ART_BY_ID[unlocked];
    const s2 = rpgStore.getState();
    // 原绑定还是入门功法时，顺手把刚领悟的镇派挂到匹配的手上
    for (const slot of [0, 1] as const) {
      const wid = slotWeaponId(slot);
      if (!wid || !art?.requiredWeaponTypes.includes(wid)) continue;
      const cur = slot === 0 ? s2.activePrimaryArtId : s2.activeSecondaryArtId;
      if (cur === ENTRY_ART_ID) {
        rpgStore.setState(slot === 0 ? { activePrimaryArtId: unlocked } : { activeSecondaryArtId: unlocked });
      }
    }
  }
  return { rep, unlocked };
}

export interface JoinResult {
  ok: boolean;
  reason?: string;
  /** 本次新学会的套路 */
  learned?: string[];
  /** 自动绑定的槽位（0 主手 / 1 副手） */
  bound?: number[];
  /** 本次新学会的门派内功 id */
  internal?: string;
}

/** 拜入师门（仅无门派时可拜师；已有门派需先判师） */
export function joinSchool(schoolId: string): JoinResult {
  const def = SCHOOL_BY_ID[schoolId];
  if (!def) return { ok: false, reason: "江湖上并无此门派" };
  const s = rpgStore.getState();
  if (s.schoolId === schoolId) return { ok: false, reason: `你已是${def.name}弟子` };
  if (s.schoolId !== "none") {
    return { ok: false, reason: `你仍是${SCHOOL_BY_ID[s.schoolId]?.name ?? s.schoolId}弟子，须先判师才能改投他派` };
  }
  const learned = [...s.learnedArts];
  const learnedNow: string[] = [];
  for (const id of def.starterArtIds) {
    const art = ART_BY_ID[id];
    if (!art || art.playable === false) continue;
    if (!learned.includes(id)) {
      learned.push(id);
      learnedNow.push(id);
    }
  }
  rpgStore.setState({ schoolId, schoolReputation: 0, learnedArts: learned });

  // 门派内功：拜师即传授（已学过则不再重复）
  const internal = grantSchoolInternalArt(schoolId);

  // 原绑定为入门功法时，自动把门派套路挂到匹配的槽位
  const bound: number[] = [];
  for (const slot of [0, 1] as const) {
    const wid = slotWeaponId(slot);
    if (!wid) continue;
    const cur = slot === 0 ? s.activePrimaryArtId : s.activeSecondaryArtId;
    if (cur !== ENTRY_ART_ID && cur) continue;
    const pick = def.starterArtIds.find((id) => {
      const art = ART_BY_ID[id];
      return art && art.playable !== false && art.requiredWeaponTypes.includes(wid);
    });
    if (pick) {
      rpgStore.setState(slot === 0 ? { activePrimaryArtId: pick } : { activeSecondaryArtId: pick });
      bound.push(slot);
    }
  }
  return { ok: true, learned: learnedNow, bound, internal: internal ?? undefined };
}

export interface LeaveResult {
  ok: boolean;
  reason?: string;
  /** 被师门收回的镇派武学 */
  revoked: string[];
  cost: number;
}

/**
 * 判师：
 * - 支付 100 铜钱安家费，清空门派声望并回到无门派
 * - 基础 / 进阶 / 古谱武学保留；镇派武学被师门收回（需重新累积声望或日后以重金赎回）
 * - 已学会的内功予以保留（v9）
 */
export function leaveSchool(): LeaveResult {
  const s = rpgStore.getState();
  if (s.schoolId === "none") return { ok: false, reason: "你本就无门无派", revoked: [], cost: 0 };
  if (s.copper < BETRAY_COST) {
    return { ok: false, reason: `判师需缴纳 ${BETRAY_COST} 铜钱安家费（当前仅有 ${s.copper}）`, revoked: [], cost: BETRAY_COST };
  }
  const revoked = s.learnedArts.filter((id) => ART_BY_ID[id]?.tier === "supreme");
  const learnedArts = s.learnedArts.filter((id) => !revoked.includes(id));
  if (!learnedArts.includes(ENTRY_ART_ID)) learnedArts.unshift(ENTRY_ART_ID);
  const fix = (cur: string) => (revoked.includes(cur) || !learnedArts.includes(cur) ? ENTRY_ART_ID : cur);
  rpgStore.setState({
    copper: s.copper - BETRAY_COST,
    schoolId: "none",
    schoolReputation: 0,
    learnedArts,
    activePrimaryArtId: fix(s.activePrimaryArtId),
    activeSecondaryArtId: fix(s.activeSecondaryArtId),
  });
  return { ok: true, revoked, cost: BETRAY_COST };
}

/* =====================================================================
 *  古谱残卷
 * ===================================================================== */
export interface ScrollGain {
  artId: string;
  artName: string;
  name: string;
  count: number;
  need: number;
  /** 本次集齐并习得 */
  learned: boolean;
}

/** 增加一张残卷，集齐后自动学会对应套路 */
export function addArtScroll(artId: string, n = 1): ScrollGain | null {
  const def = SCROLL_BY_ART[artId];
  const art = ART_BY_ID[artId];
  if (!def || !art) return null;
  const s = rpgStore.getState();
  const cur = s.artScrolls[artId] ?? 0;
  const count = Math.min(def.need, cur + n);
  const artScrolls = { ...s.artScrolls, [artId]: count };
  let learnedNow = false;
  let learnedArts = s.learnedArts;
  if (count >= def.need && !learnedArts.includes(artId)) {
    learnedArts = [...learnedArts, artId];
    learnedNow = true;
  }
  rpgStore.setState({ artScrolls, learnedArts });
  return { artId, artName: art.name, name: def.name, count, need: def.need, learned: learnedNow };
}

/** 随机掉落一张尚未集齐的古谱残卷；全部学会后返回 null */
export function rollScrollDrop(): ScrollGain | null {
  const s = rpgStore.getState();
  const pool = SCROLL_ARTS.filter(
    (x) => !s.learnedArts.includes(x.artId) && (s.artScrolls[x.artId] ?? 0) < x.need
  );
  if (!pool.length) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return addArtScroll(pick.artId, 1);
}

/** 按概率掉落残卷（奇遇 / 精英 / 首领） */
export function tryScrollDrop(chance: number): ScrollGain | null {
  if (Math.random() >= chance) return null;
  return rollScrollDrop();
}

/** 残卷进度（面板展示用） */
export function scrollState(artId: string): { count: number; need: number; learned: boolean } {
  const s = rpgStore.getState();
  const def = SCROLL_BY_ART[artId];
  return {
    count: s.artScrolls[artId] ?? 0,
    need: def?.need ?? 3,
    learned: s.learnedArts.includes(artId),
  };
}
