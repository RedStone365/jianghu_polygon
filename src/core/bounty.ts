import { addCopper, addCultivation, addExp, addMaterial, rpgStore } from "./rpg";

export type BountyKind = "kill" | "boss" | "encounter" | "forge";

export interface BountyReward {
  copper: number;
  stones: number;
  exp: number;
  insight?: number;
  /** 额外奖励的修为 */
  cultivation?: number;
}

export interface BountyDef {
  id: string;
  name: string;
  desc: string;
  kind: BountyKind;
  /** kill / boss 时的敌人类型 */
  target?: string;
  need: number;
  reward: BountyReward;
}

/** 青溪村告示牌上的江湖悬赏（固定榜，可同时接 3 条） */
export const BOUNTIES: BountyDef[] = [
  {
    id: "b-bandit", name: "清剿山贼", desc: "讨伐 8 名荒郊山贼",
    kind: "kill", target: "bandit", need: 8,
    reward: { copper: 120, stones: 2, exp: 200, cultivation: 100 },
  },
  {
    id: "b-wolf", name: "狼患未平", desc: "猎杀 6 头恶狼",
    kind: "kill", target: "wolf", need: 6,
    reward: { copper: 150, stones: 2, exp: 260, cultivation: 120 },
  },
  {
    id: "b-brigand", name: "峡口截杀", desc: "击退 5 名黑风匪",
    kind: "kill", target: "brigand", need: 5,
    reward: { copper: 220, stones: 3, exp: 380, cultivation: 180 },
  },
  {
    id: "b-boss", name: "寨主授首", desc: "击败黑风寨主",
    kind: "boss", target: "boss", need: 1,
    reward: { copper: 800, stones: 15, exp: 1500, insight: 1, cultivation: 500 },
  },
  {
    id: "b-encounter", name: "寻幽探秘", desc: "完成 2 次荒郊奇遇",
    kind: "encounter", need: 2,
    reward: { copper: 300, stones: 4, exp: 500, cultivation: 220 },
  },
  {
    id: "b-forge", name: "铸兵有道", desc: "强化兵器 3 次",
    kind: "forge", need: 3,
    reward: { copper: 180, stones: 2, exp: 150, cultivation: 100 },
  },
];

export const MAX_ACTIVE_BOUNTIES = 3;

const st = () => rpgStore.getState();

export const isAccepted = (id: string) => st().bountyActive.includes(id);
export const isClaimed = (id: string) => st().bountyClaimed.includes(id);
export const progressOf = (id: string) => st().bountyProgress[id] ?? 0;

export function canClaim(def: BountyDef): boolean {
  return isAccepted(def.id) && !isClaimed(def.id) && progressOf(def.id) >= def.need;
}

/** 接下悬赏（最多同时 3 条） */
export function acceptBounty(id: string): boolean {
  const s = st();
  if (s.bountyActive.includes(id) || s.bountyClaimed.includes(id)) return false;
  if (s.bountyActive.length >= MAX_ACTIVE_BOUNTIES) return false;
  const def = BOUNTIES.find((b) => b.id === id);
  if (!def) return false;
  rpgStore.setState({
    bountyActive: [...s.bountyActive, id],
    bountyProgress: { ...s.bountyProgress, [id]: s.bountyProgress[id] ?? 0 },
  });
  return true;
}

/** 战斗/奇遇/锻造事件推进悬赏进度 */
export function bountyEvent(kind: BountyKind, target?: string, n = 1) {
  const s = st();
  if (!s.bountyActive.length) return;
  let changed = false;
  const progress = { ...s.bountyProgress };
  for (const id of s.bountyActive) {
    if (s.bountyClaimed.includes(id)) continue;
    const def = BOUNTIES.find((b) => b.id === id);
    if (!def || def.kind !== kind) continue;
    if (def.target && target && def.target !== target) continue;
    if (def.target && !target) continue;
    const cur = progress[id] ?? 0;
    if (cur >= def.need) continue;
    progress[id] = Math.min(def.need, cur + n);
    changed = true;
  }
  if (changed) rpgStore.setState({ bountyProgress: progress });
}

/** 领取悬赏奖励 */
export function claimBounty(id: string): BountyDef | null {
  const def = BOUNTIES.find((b) => b.id === id);
  if (!def || !canClaim(def)) return null;
  const s = st();
  addCopper(def.reward.copper);
  addMaterial(def.reward.stones);
  addExp(def.reward.exp);
  addCultivation(def.reward.cultivation ?? 0);
  rpgStore.setState({
    bountyClaimed: [...s.bountyClaimed, id],
    bountyActive: s.bountyActive.filter((x) => x !== id),
    insightPoints: s.insightPoints + (def.reward.insight ?? 0),
  });
  return def;
}

/** 榜单统计：可领取数量 */
export const claimableCount = () => BOUNTIES.filter(canClaim).length;
