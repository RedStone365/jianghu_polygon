import * as THREE from "three";
import type { Game } from "./game";
import { WEAPONS } from "./palette";
import { rand } from "./mathx";
import { activeWeapon, gameStore } from "./items";
import type { HitOpts } from "./combat";
import { rpgStore } from "./rpg";
import { GAIBANG_LOWHP_MAX, JUNZITANG_CD_CUT, JUNZITANG_SWAP_MUL, activeInternal } from "./InternalArtsConfig";
import { reduceArtCds } from "./arts";

/**
 * 技能伤害口径：单次伤害 = (兵器基础攻击力 × 强化 × 招式倍率 × 词缀加成) + 力量固定攻击
 * 招式本身全部来自武学套路配置，本模块只保留通用伤害公式与「易武技」。
 */
export const T = (game: Game, mul: number) => {
  const st = game.player.stats;
  const base = WEAPONS[game.weaponId].dmg * game.weaponAtkMul;
  let m = mul;
  // 降龙心法：气血越低外功伤害越高（最高 +25%，线性随已损失气血比例提升）
  const ia = activeInternal(rpgStore.getState());
  if (ia?.def.id === "internal_gaibang") {
    const p = game.player;
    const missing = p.maxHp > 0 ? Math.max(0, Math.min(1, 1 - p.hp / p.maxHp)) : 0;
    m *= 1 + GAIBANG_LOWHP_MAX * missing;
  }
  return (base * m * (1 + st.atkMul) + st.flatAtk * m) * game.dmgMul * rand(0.94, 1.06);
};

/** 命中圆形范围（易武技用） */
function hitCircle(game: Game, center: THREE.Vector3, radius: number, mul: number, opts: HitOpts = {}): number {
  const p = game.player;
  const dmg = T(game, mul);
  let n = 0;
  for (const e of game.enemies.alive()) {
    const d = Math.hypot(e.pos.x - center.x, e.pos.z - center.z);
    if (d > radius + e.radius) continue;
    const away = new THREE.Vector3(e.pos.x - center.x, 0, e.pos.z - center.z);
    if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
    away.normalize();
    game.enemies.damage(e, dmg, {
      crit: game.rollCrit ? game.rollCrit(e) : false,
      knock: 8,
      knockDir: away,
      stun: opts.stun,
      ...opts,
    });
    n++;
  }
  return n;
}

/**
 * 易武技（Tab / 1 / 2）：切换兵器的通用环身一震，与兵器类型无关。
 * 同时开启 0.45s 换兵连携窗口。
 */
export function swapWeapon(game: Game) {
  const st = gameStore.getState();
  const next = (st.active === 0 ? 1 : 0) as 0 | 1;
  if (!st.slots[next]) {
    game.toast("另一兵器槽为空");
    return;
  }
  const p = game.player;
  p.equip(next);
  p.invuln = Math.max(p.invuln, 0.32);
  const def = WEAPONS[activeWeapon()];
  const radius = 3.0 * (1 + p.stats.area);
  // 明玉功：换兵式额外 +20% 伤害，并缩短 1 秒技能冷却
  const junz = activeInternal(rpgStore.getState())?.def.id === "internal_junzitang";
  hitCircle(game, p.pos, radius, 1.25 * (junz ? JUNZITANG_SWAP_MUL : 1), { stun: 0.35, color: def.accent, shake: 0.4 });
  if (junz) {
    reduceArtCds(game, JUNZITANG_CD_CUT);
    game.showDamage?.(p.pos.clone().setY(2.15), "明玉功 · 换兵式", "chain");
  }
  game.effects.ring(p.pos, 0.4, radius, def.accent, 0.55);
  game.effects.spark(p.pos.clone().setY(p.pos.y + 1), 24, def.accent, 7, 0.9, 1.2);
  const aura = p.rig.aura.material as THREE.MeshBasicMaterial;
  aura.opacity = 1;
  p.rig.aura.scale.setScalar(1);
  game.toast(`易武 · ${def.name}`);
  // 开启 0.45s 换兵窗口
  game.combo.onSwap(game);
}
