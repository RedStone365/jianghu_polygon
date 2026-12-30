import { createStore } from "zustand/vanilla";
import { AFFIX_POOL, RARITY, WEAPONS, type Rarity, type WeaponId } from "./palette";
import { pick, rand, randInt } from "./mathx";

export interface Affix {
  key: string;
  name: string;
  text: string;
  value: number;
}

export interface WeaponItem {
  uid: number;
  weaponId: WeaponId;
  rarity: Rarity;
  name: string;
  affixes: Affix[];
  power: number;
  /** 铁匠强化等级 +N（每级 +15% 基础攻击） */
  plus?: number;
}

export interface Stats {
  atkMul: number;
  crit: number;
  critDmg: number;
  lifesteal: number;
  mspeed: number;
  haste: number;
  area: number;
  range: number;
  qiregen: number;
  /** 力量带来的固定攻击加成 */
  flatAtk: number;
  /** 体魄带来的外功防御 */
  defense: number;
  extraShuriken: number;
  iaiBonus: number;
  backstabBonus: number;
  /** 对眩晕 / 击飞目标的额外伤害（追击） */
  chaseBonus: number;
  /** 流血伤害加成（流血锋芒） */
  bleedBonus: number;
  /** 命中回气（嗜血夺魄） */
  hitQi: number;
  /** 削韧加成（破阵重击） */
  poiseBonus: number;
}

export const BASE_STATS: Stats = {
  atkMul: 0, crit: 0.08, critDmg: 1.55, lifesteal: 0, mspeed: 0,
  haste: 0, area: 0, range: 0, qiregen: 1.5,
  flatAtk: 0, defense: 0,
  extraShuriken: 0, iaiBonus: 0, backstabBonus: 0,
  chaseBonus: 0, bleedBonus: 0, hitQi: 0, poiseBonus: 0,
};

const PREFIX: Record<Rarity, string[]> = {
  0: [""],
  1: ["青锋·", "素心·", "苍竹·"],
  2: ["寒星·", "流云·", "松风·"],
  3: ["惊鸿·", "玄霜·", "断岳·"],
  4: ["赤霄·", "太虚·", "无咎·"],
};

let uid = 1;

export function rollRarity(wave = 1, bonus = 0): Rarity {
  const weights = RARITY.map((r, i) => {
    const extraLuck = 1 + wave * 0.012 + bonus;
    if (i === 4) return r.weight * extraLuck;
    if (i === 3) return r.weight * (0.9 + wave * 0.01);
    return r.weight;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let t = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    t -= weights[i];
    if (t <= 0) return i as Rarity;
  }
  return 0;
}

export function makeItem(weaponId?: WeaponId, rarity?: Rarity, wave = 1): WeaponItem {
  const wid = weaponId ?? pick(Object.keys(WEAPONS)) as WeaponId;
  const r = rarity ?? rollRarity(wave);
  const def = WEAPONS[wid];
  const count = r === 0 ? 0 : r === 1 ? 1 : r === 2 ? 2 : r === 3 ? 3 : 4;
  const used = new Set<string>();
  const affixes: Affix[] = [];

  for (let i = 0; i < count; i++) {
    let tries = 0;
    while (tries++ < 12) {
      const pool = AFFIX_POOL.filter((a) => !used.has(a.key));
      if (!pool.length) break;
      const a = pick(pool);
      used.add(a.key);
      const v = a.roll() * (1 + r * 0.08);
      affixes.push({ key: a.key, name: a.name, text: a.fmt(v), value: v });
      break;
    }
  }

  // 绝世神兵：专属词缀，实际改变武学行为
  if (r === 4) {
    const uniques: Record<string, { name: string; fmt: (v: number) => string; key: string; value: number }> = {
      shurikenBounce: { key: "shurikenBounce", name: "飞镖散射", fmt: (v) => `连珠镖额外 ${v} 枚`, value: 2 },
      iaiRange: { key: "iaiRange", name: "居合拔刀", fmt: (v) => `瞬步距离 +${Math.round(v * 100)}%`, value: 0.3 },
      backstab: { key: "backstab", name: "背刺", fmt: (v) => `背刺伤害 +${Math.round(v * 100)}%`, value: 0.35 },
    };
    const u = wid === "shuriken" ? uniques.shurikenBounce : wid === "odachi" ? uniques.iaiRange : wid === "dagger" ? uniques.backstab : pick(Object.values(uniques));
    affixes.push({ key: u.key, name: u.name, text: u.fmt(u.value), value: u.value });
  }

  const atkSum = affixes.filter((a) => a.key === "atk").reduce((s, a) => s + a.value, 0);
  const power = Math.round(def.dmg * RARITY[r].scale * (1 + atkSum) * 10);

  return {
    uid: uid++,
    weaponId: wid,
    plus: 0,
    rarity: r,
    name: (PREFIX[r][randInt(0, PREFIX[r].length - 1)] || "") + def.name,
    affixes,
    power,
  };
}

export function statsFromItem(item: WeaponItem | null): Stats {
  const s: Stats = { ...BASE_STATS };
  if (!item) return s;
  s.atkMul += (RARITY[item.rarity].scale - 1) * 0.85;
  for (const a of item.affixes) {
    switch (a.key) {
      case "atk": s.atkMul += a.value; break;
      case "crit": s.crit += a.value; break;
      case "critdmg": s.critDmg += a.value; break;
      case "lifesteal": s.lifesteal += a.value; break;
      case "mspeed": s.mspeed += a.value; break;
      case "haste": s.haste += a.value; break;
      case "area": s.area += a.value; break;
      case "range": s.range += a.value; break;
      case "qi": s.qiregen += a.value; break;
      case "shurikenBounce": s.extraShuriken += a.value; break;
      case "iaiRange": s.iaiBonus += a.value; break;
      case "backstab": s.backstabBonus += a.value; break;
      case "chase": s.chaseBonus += a.value; break;
      case "bleedEdge": s.bleedBonus += a.value; break;
      case "bloodthirst": s.hitQi += a.value; break;
      case "breaker": s.poiseBonus += a.value; break;
    }
  }
  s.crit = Math.min(0.85, s.crit);
  return s;
}

/* ---------------- UI 状态（zustand） ---------------- */
interface GameState {
  slots: [WeaponItem | null, WeaponItem | null];
  active: 0 | 1;
  inventory: WeaponItem[];
  banner: string;
  inventoryOpen: boolean;
  hint: string;
}

export const gameStore = createStore<GameState>(() => ({
  slots: [null, null],
  active: 0,
  inventory: [],
  banner: "",
  inventoryOpen: false,
  hint: "",
}));

export const equipItem = (slot: 0 | 1, item: WeaponItem | null) => {
  const st = gameStore.getState();
  const slots: [WeaponItem | null, WeaponItem | null] = [st.slots[0], st.slots[1]];
  slots[slot] = item;
  gameStore.setState({ slots });
};

export const setActiveSlot = (i: 0 | 1) => gameStore.setState({ active: i });

export const addToInventory = (item: WeaponItem) => {
  const st = gameStore.getState();
  const inv = [...st.inventory, item].slice(-16);
  gameStore.setState({ inventory: inv });
};

export const removeFromInventory = (uidToRemove: number) => {
  const st = gameStore.getState();
  gameStore.setState({ inventory: st.inventory.filter((i) => i.uid !== uidToRemove) });
};

/**
 * 拾取后的落槽策略：
 * 1. 比当前主兵强 → 直接换到主兵槽（拾取即可用）
 * 2. 比副兵强 → 换到副兵槽（提示按 Tab 易武）
 * 3. 都更弱 → 收入兵器囊（提示按 B 装备）
 */
export function autoEquip(item: WeaponItem): { slot: 0 | 1 | -1; swapped: WeaponItem | null } {
  const st = gameStore.getState();
  const actSlot = st.active;
  const offSlot: 0 | 1 = actSlot === 0 ? 1 : 0;
  const act = st.slots[actSlot];
  const off = st.slots[offSlot];

  if (!act || item.power > act.power) {
    equipItem(actSlot, item);
    if (act) addToInventory(act);
    return { slot: actSlot, swapped: act };
  }
  if (!off || item.power > off.power) {
    equipItem(offSlot, item);
    if (off) addToInventory(off);
    return { slot: offSlot, swapped: off };
  }
  return { slot: -1, swapped: null };
}

export function activeItem(): WeaponItem | null {
  const st = gameStore.getState();
  return st.slots[st.active];
}

export function activeWeapon(): WeaponId {
  const it = activeItem();
  return it?.weaponId ?? "greatsword";
}

export function currentStats(): Stats {
  const st = gameStore.getState();
  return statsFromItem(st.slots[st.active]);
}

/** 单件兵器的实际暴击率（兵器自带 + 词缀） */
export function itemCrit(item: WeaponItem | null): number {
  if (!item) return 0;
  return Math.min(0.95, statsFromItem(item).crit + WEAPONS[item.weaponId].crit);
}

/** 粗略 DPS 估算，用于兵器平衡展示 */
export function itemDps(item: WeaponItem | null): number {
  if (!item) return 0;
  const def = WEAPONS[item.weaponId];
  const st = statsFromItem(item);
  const crit = itemCrit(item);
  const plus = 1 + (item.plus ?? 0) * 0.15;
  // 招式来自武学套路，DPS 仅按统一 0.5s 出手节奏做粗略对比
  return (def.dmg * plus * (1 + st.atkMul) * (1 + crit * (st.critDmg - 1))) / 0.5;
}

export function makeStarterItems(): [WeaponItem, WeaponItem] {
  const a = makeItem("greatsword", 1, 1);
  const b = makeItem("katana", 1, 1);
  a.affixes = [];
  b.affixes = [];
  a.name = "青锋·玄铁重剑";
  b.name = "青锋·绣春短刀";
  return [a, b];
}

/** 新角色附赠的练习兵器：覆盖八大门派套路涉及的全部兵器类型，便于拜师后直接施展 */
export function makePracticeItems(): WeaponItem[] {
  const named: [WeaponId, string][] = [
    ["sword", "青溪·铁剑"],
    ["knuckles", "青溪·铁指虎"],
    ["spear", "青溪·白蜡枪"],
    ["claw", "青溪·铁飞爪"],
    ["dagger", "青溪·短匕"],
    ["katana", "青溪·柳叶刀"],
    ["shuriken", "青溪·柳叶镖"],
  ];
  return named.map(([id, name]) => {
    const it = makeItem(id, 1, 1);
    it.affixes = [];
    it.name = name;
    return it;
  });
}

export const randAffixValue = (k: string) => AFFIX_POOL.find((a) => a.key === k)?.roll() ?? rand(0, 1);

/** 词缀重铸消耗 */
export const rerollCost = (item: WeaponItem) => ({
  stones: 2 + Math.floor((item.plus ?? 0) / 3),
  copper: 80 + (item.plus ?? 0) * 20,
});

/**
 * 重铸词缀：保留强化等级，重新随机 1~2 条（史诗以上 2 条）。
 * power 按与 rpg.itemPower 相同的公式重算。
 */
export function rerollAffixes(item: WeaponItem): Affix[] {
  const count = item.rarity >= 3 ? 2 : 1;
  const used = new Set<string>();
  const affixes: Affix[] = [];
  for (let i = 0; i < count; i++) {
    const pool = AFFIX_POOL.filter((a) => !used.has(a.key));
    if (!pool.length) break;
    const a = pick(pool);
    used.add(a.key);
    const v = a.roll() * (1 + item.rarity * 0.08);
    affixes.push({ key: a.key, name: a.name, text: a.fmt(v), value: v });
  }
  item.affixes = affixes;
  const atkSum = affixes.filter((a) => a.key === "atk").reduce((s, a) => s + a.value, 0);
  const def = WEAPONS[item.weaponId];
  item.power = Math.round(
    def.dmg * (1 + (item.plus ?? 0) * 0.15) * RARITY[item.rarity].scale * (1 + atkSum) * 10
  );
  return affixes;
}
