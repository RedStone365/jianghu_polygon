import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Scene, Vector3 } from "three";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const cfg = await vite.ssrLoadModule("/src/core/SchoolsAndArtsConfig.ts");
const { ENTRY_ART_ID, ART_BY_ID } = cfg;
const rpg = await vite.ssrLoadModule("/src/core/rpg.ts");
const {
  migrateSave, SAVE_VERSION, rpgStore, newGameState, applySave, saveGame, addCultivation, addCopper,
  cultivationFromKill, claimQuest, QUESTS, maxHpOf, maxQiOf, regenFactor, playerStats, augmentStats,
  mirrorKeyOf, saveMirror, readMirror, clearMirror, KILL_CULT_RATIO,
} = rpg;
const internalCfg = await vite.ssrLoadModule("/src/core/InternalArtsConfig.ts");
const {
  INTERNAL_ARTS, INTERNAL_BY_ID, INTERNAL_MAX, INTERNAL_COSTS, internalUpgradeCost, activeInternal, internalTotals,
  internalLayer, schoolInternalArtId, internalBonusLines, internalHeavyMul, internalVsStateMul, internalCritDmgMul,
  BASIC_REGEN_MUL, WUDANG_HIT_QI, WUDANG_SHIELD_DR, SHAOLIN_DR, SHAOLIN_POISE, EMEI_HEAL_PCT, EMEI_HEAL_CD,
  GAIBANG_LOWHP_MAX, GAIBANG_HEAVY_MUL, TANGMEN_BLEED_BONUS, JINYIWEI_VS_STATE_MUL, JINYIWEI_KILL_HEAL,
  JUNZITANG_MSPEED, JILEGU_LIFESTEAL, JILEGU_CRIT_BURST, wudangShieldChance, tangmenRefreshChance,
} = internalCfg;
const arts = await vite.ssrLoadModule("/src/core/arts.ts");
const {
  artLevelOf, artLevelUp, artUpgradeCost, artDmgMul, artCdMul, artQiMul, artStatusMul, artCritBonus, artQiCost,
  reduceArtCds, artCdLeft, setArtCd, tickArts, ART_LEVEL_MAX, ART_LEVEL_COSTS, bindArtToSlot,
} = arts;
const { learnInternalArt, activateInternalArt, upgradeInternalArt, isInternalLearned, grantSchoolInternalArt } =
  await vite.ssrLoadModule("/src/core/internal.ts");
const { joinSchool, leaveSchool } = await vite.ssrLoadModule("/src/core/school.ts");
const { BOUNTIES, acceptBounty, bountyEvent, claimBounty } = await vite.ssrLoadModule("/src/core/bounty.ts");
const { ENCOUNTER_CULTIVATION } = await vite.ssrLoadModule("/src/core/encounter.ts");
const { castArtBasic, castArtSlot, castArtUltimate } = await vite.ssrLoadModule("/src/core/artSkills.ts");
const { Effects } = await vite.ssrLoadModule("/src/core/effects.ts");
const { BASE_STATS, gameStore, makeItem } = await vite.ssrLoadModule("/src/core/items.ts");
const { StatusManager } = await vite.ssrLoadModule("/src/core/status.ts");
const { EnemyManager } = await vite.ssrLoadModule("/src/core/combat.ts");
const { Player } = await vite.ssrLoadModule("/src/core/player.ts");

/* ---------------- 脚手架 ---------------- */
function setArt(id, secondary = ENTRY_ART_ID) {
  rpgStore.setState({
    learnedArts: [...new Set([ENTRY_ART_ID, id, secondary])],
    activePrimaryArtId: id,
    activeSecondaryArtId: secondary,
  });
}
function setSlots(a, b) {
  gameStore.setState({
    slots: [a ? makeItem(a, 1, 1) : null, b ? makeItem(b, 1, 1) : null],
    active: 0,
  });
}
function withRandom(v, fn) {
  const orig = Math.random;
  Math.random = typeof v === "function" ? v : () => v;
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}
/** 学会并运行某内功（测试用） */
function useInternal(id) {
  if (!isInternalLearned(id)) learnInternalArt(id);
  assert.equal(activateInternalArt(id).ok, true);
}

function mkEnemy(id, x, z, extra = {}) {
  const fx = {};
  return {
    id, pos: new Vector3(x, 0, z), radius: 0.5, y: 0, yaw: 0, state: "chase",
    hp: 100000, maxHp: 100000, vel: new Vector3(), boss: false, elite: false,
    status: {
      fx,
      airborne: false,
      stunned: false,
      canAct: true,
      has(t) { return Boolean(fx[t]); },
      apply(t, o) {
        fx[t] = { ...o };
        if (t === "KNOCKUP") this.airborne = true;
        if (t === "STUN") this.stunned = true;
        return true;
      },
      clear() {
        for (const k of Object.keys(fx)) delete fx[k];
        this.airborne = false;
        this.stunned = false;
      },
    },
    ...extra,
  };
}

function artScene(weaponId = "sword") {
  const tasks = [];
  const enemies = [];
  const dmgCalls = [];
  const toasts = [];
  const banners = [];
  const shots = [];
  const critBonuses = [];
  const scene = new Scene();
  const effects = new Effects(scene);
  const game = {
    scene, tasks, weaponId, time: 0, aimAngle: 0, aimPoint: new Vector3(0, 0, 5),
    movers: [], effects, trailTimer: 0,
    scenes: { playRadius: 72, groundAt: () => 0 },
    player: {
      pos: new Vector3(0, 0, 0), facing: 0, dir: new Vector3(0, 0, 1), activeSlot: 0,
      hp: 240, maxHp: 240, qi: 100, maxQi: 100, invuln: 0, dead: false, snowDmg: 1,
      stats: { area: 0, atkMul: 0, flatAtk: 0, crit: 0.1, critDmg: 1.6 },
      startAnim() {}, leapTo(to) { this.pos.copy(to); },
      heal(v) { this.hp = Math.min(this.maxHp, this.hp + v); },
      refreshStats() {},
      status: { canAct: true, cleared: false, clear() { this.cleared = true; } },
    },
    enemies: {
      alive: () => enemies.filter((e) => e.state !== "dead"),
      damage: (e, amount, opts = {}) => { dmgCalls.push({ e, amount, opts }); if (!e.dummy) e.hp -= amount; },
    },
    projectiles: {
      spawnShuriken: (from, dir, speed, dmg, onHit, extra, critBonus = 0) => {
        const proj = { from: from.clone(), dir: dir.clone(), speed, dmg, onHit, extra, critBonus, pierce: 0 };
        shots.push(proj);
        return proj;
      },
    },
    weaponAtkMul: 1, dmgMul: 1,
    combo: { onAttack: () => ({ chained: false, mul: 1, stacks: 0, fast: 1 }) },
    audio: { ultimate() {}, slash() {}, hit() {} },
    showBanner: (b) => banners.push(b),
    showDamage() {}, toast: (t) => toasts.push(t), screenShake() {},
    scheduler: { after: (d, fn) => tasks.push({ d, fn }) },
    rollCrit: (e, bonus = 0) => { critBonuses.push(bonus); return false; },
    consumeSnowStrike: () => false,
    armSnow() {},
  };
  return { game, tasks, enemies, dmgCalls, toasts, banners, shots, critBonuses };
}
function runTasks(tasks) {
  let guard = 0;
  while (tasks.length && guard++ < 300) {
    tasks.sort((a, b) => a.d - b.d);
    tasks.shift().fn();
  }
}
function stepMovers(game, frames = 90, dt = 1 / 60) {
  for (let i = 0; i < frames; i++) {
    for (let j = game.movers.length - 1; j >= 0; j--) {
      const m = game.movers[j];
      if (!m.update(dt)) {
        m.dispose?.();
        game.movers.splice(j, 1);
      }
    }
  }
}

/* =====================================================================
 *  一、内功配置与武学升重数值
 * ===================================================================== */
test("内功配置：1 套通用 + 8 套门派内功，上限 9 层，消耗修为递增", () => {
  assert.equal(INTERNAL_ARTS.length, 9);
  assert.equal(INTERNAL_MAX, 9);
  assert.equal(INTERNAL_COSTS.length, 8);
  for (let i = 1; i < INTERNAL_COSTS.length; i++) assert.ok(INTERNAL_COSTS[i] > INTERNAL_COSTS[i - 1]);
  assert.equal(internalUpgradeCost(1), 120);
  assert.equal(internalUpgradeCost(8), 1000);
  assert.equal(internalUpgradeCost(9), null);
  const basic = INTERNAL_BY_ID.internal_basic;
  assert.equal(basic.schoolId, "none");
  assert.equal(basic.name, "江湖吐纳功");
  assert.equal(schoolInternalArtId("none"), "internal_basic");
  const schools = ["wudang", "shaolin", "emei", "gaibang", "tangmen", "jinyiwei", "junzitang", "jilegu"];
  const ids = new Set();
  for (const sid of schools) {
    const id = schoolInternalArtId(sid);
    assert.notEqual(id, "internal_basic", `${sid} 应有门派内功`);
    assert.ok(INTERNAL_BY_ID[id], `${sid} 门派内功未登记`);
    assert.equal(INTERNAL_BY_ID[id].schoolId, sid);
    assert.ok(!ids.has(id), `${sid} 门派内功重复`);
    ids.add(id);
    const def = INTERNAL_BY_ID[id];
    assert.ok(def.passive && def.passive.length > 5, `${def.name} 缺少被动说明`);
    assert.ok(Object.keys(def.perLayer).length > 0, `${def.name} 缺少每层常驻加成`);
  }
  assert.equal(ids.size, 8);
  // 文案：每层 + 当前合计
  const l1 = internalBonusLines(basic, 1).join("|");
  const l3 = internalBonusLines(basic, 3).join("|");
  assert.ok(l1.includes("气血上限 +10%/层（当前 +10%）"));
  assert.ok(l1.includes("真气上限 +5%/层（当前 +5%）"));
  assert.ok(l3.includes("气血上限 +10%/层（当前 +30%）"));
  assert.ok(internalBonusLines(basic, 0).join("|").includes("气血上限 +10%/层") === true);
  // 被动常量与纯判定函数
  assert.equal(internalHeavyMul("internal_gaibang"), GAIBANG_HEAVY_MUL);
  assert.equal(internalHeavyMul("internal_basic"), 1);
  assert.equal(internalVsStateMul("internal_jinyiwei", { stunned: true }), JINYIWEI_VS_STATE_MUL);
  assert.equal(internalVsStateMul("internal_jinyiwei", { pulled: true }), JINYIWEI_VS_STATE_MUL);
  assert.equal(internalVsStateMul("internal_jinyiwei", { armorBroken: true }), JINYIWEI_VS_STATE_MUL);
  assert.equal(internalVsStateMul("internal_jinyiwei", {}), 1);
  assert.equal(internalCritDmgMul("internal_emei", { slowed: true }), 1.25);
  assert.equal(internalCritDmgMul("internal_emei", { bleeding: true }), 1.25);
  assert.equal(internalCritDmgMul("internal_emei", {}), 1);
  assert.ok(wudangShieldChance(1) === 0.25 && Math.abs(wudangShieldChance(9) - 0.41) < 1e-9);
  assert.ok(Math.abs(tangmenRefreshChance(1) - 0.25) < 1e-9 && Math.abs(tangmenRefreshChance(9) - 0.45) < 1e-9);
});

test("武学升重数值：伤害 +8%/重、冷却 -2%/重（上限 16%）、3 重真气 -15%、6 重状态+20%、9 重暴击 +10%", () => {
  assert.equal(ART_LEVEL_MAX, 9);
  assert.deepEqual(ART_LEVEL_COSTS[0], { cultivation: 150, copper: 30 });
  assert.deepEqual(ART_LEVEL_COSTS[7], { cultivation: 1200, copper: 300 });
  for (let i = 1; i < ART_LEVEL_COSTS.length; i++) {
    assert.ok(ART_LEVEL_COSTS[i].cultivation > ART_LEVEL_COSTS[i - 1].cultivation);
    assert.ok(ART_LEVEL_COSTS[i].copper > ART_LEVEL_COSTS[i - 1].copper);
  }
  assert.equal(artUpgradeCost(1).cultivation, 150);
  assert.equal(artUpgradeCost(8).copper, 300);
  assert.equal(artUpgradeCost(9), null);
  assert.ok(Math.abs(artDmgMul(1) - 1) < 1e-9);
  assert.ok(Math.abs(artDmgMul(2) - 1.08) < 1e-9);
  assert.ok(Math.abs(artDmgMul(9) - 1.64) < 1e-9);
  assert.ok(Math.abs(artCdMul(1) - 1) < 1e-9);
  assert.ok(Math.abs(artCdMul(2) - 0.98) < 1e-9);
  assert.ok(Math.abs(artCdMul(9) - 0.84) < 1e-9);
  assert.equal(artQiMul(2), 1);
  assert.equal(artQiMul(3), 0.85);
  assert.equal(artQiCost(10, 1), 10);
  assert.equal(artQiCost(10, 3), 9);
  assert.equal(artQiCost(18, 3), 15);
  assert.equal(artQiCost(45, 3), 38);
  assert.equal(artStatusMul(5), 1);
  assert.equal(artStatusMul(6), 1.2);
  assert.equal(artStatusMul(9), 1.2);
  assert.equal(artCritBonus(8), 0);
  assert.equal(artCritBonus(9), 0.1);
});

/* =====================================================================
 *  二、存档 v9 迁移与账号隔离
 * ===================================================================== */
test("旧档（v6/v8）读取：自动补全修为/套路重数/内功默认值；曾拜师者补发门派内功", () => {
  assert.equal(SAVE_VERSION, 9);
  const v8 = {
    version: 8, time: 111, scene: "canyon", pos: { x: 2, z: -3 }, hp: 150, qi: 60,
    rpg: { level: 8, copper: 300, schoolId: "wudang", schoolReputation: 66, learnedArts: [ENTRY_ART_ID, "wudang_taijijian"] },
    slots: [null, null], active: 0, inventory: [],
    learnedArts: [ENTRY_ART_ID, "wudang_taijijian"],
    activePrimaryArtId: ENTRY_ART_ID, activeSecondaryArtId: ENTRY_ART_ID,
    schoolId: "wudang", schoolReputation: 66, artScrolls: { ancient_canhe: 2 },
  };
  const m = migrateSave(v8);
  assert.ok(m);
  assert.equal(m.version, 9);
  assert.equal(m.cultivationExp, 0);
  assert.deepEqual(m.artLevels, {});
  assert.equal(m.activeInternalArtId, "internal_basic");
  assert.ok(m.learnedInternalArts.includes("internal_basic"));
  assert.ok(m.learnedInternalArts.includes("internal_wudang"), "旧档曾拜入武当 → 自动补发太极神功");
  assert.equal(m.internalArtLevels.internal_basic, 1);
  assert.equal(m.internalArtLevels.internal_wudang, 1);
  // rpg 内双写 & 旧字段保留
  assert.equal(m.rpg.cultivationExp, 0);
  assert.equal(m.rpg.schoolId, "wudang");
  assert.equal(m.rpg.artScrolls.ancient_canhe, 2);
  assert.equal(m.rpg.level, 8);
  assert.ok(m.rpg.learnedInternalArts.includes("internal_wudang"));

  // 无门派旧档：只补江湖吐纳功
  const m2 = migrateSave({ ...v8, version: 6, rpg: { level: 3 }, schoolId: "none", rpg2: undefined });
  assert.deepEqual(m2.learnedInternalArts, ["internal_basic"]);
  assert.deepEqual(m2.internalArtLevels, { internal_basic: 1 });
  // 残卷/绑定等原有 v8 字段不受影响
  assert.equal(m2.activeInternalArtId, "internal_basic");

  // 非法/越界字段清洗
  const bad = migrateSave({
    version: 9, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50,
    rpg: { level: 2 }, slots: [null, null], active: 0, inventory: [],
    learnedArts: [ENTRY_ART_ID], schoolId: "none", schoolReputation: 0,
    cultivationExp: -50,
    artLevels: { jianghu_cuqian: 99, bad_id: 5, jinyiwei_yingzhuagong: 3 },
    learnedInternalArts: ["bad", "internal_shaolin", "internal_shaolin"],
    internalArtLevels: { internal_basic: 88, internal_wudang: 5, internal_shaolin: 0 },
    activeInternalArtId: "internal_wudang",
  });
  assert.equal(bad.cultivationExp, 0);
  assert.deepEqual(bad.artLevels, { jianghu_cuqian: 9, jinyiwei_yingzhua: 3 });
  assert.deepEqual(bad.learnedInternalArts, ["internal_basic", "internal_shaolin"]);
  assert.deepEqual(bad.internalArtLevels, { internal_basic: 9, internal_shaolin: 1 }, "只保留已学内功并夹在 1~9");
  assert.equal(bad.activeInternalArtId, "internal_basic", "运行未学会的内功 → 回落吐纳功");
  const up = migrateSave({
    version: 9, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50,
    rpg: { level: 2 }, slots: [null, null], active: 0, inventory: [],
    learnedInternalArts: ["internal_basic", "internal_jilegu"], internalArtLevels: { internal_basic: 3, internal_jilegu: 6 },
    activeInternalArtId: "internal_jilegu", cultivationExp: 321.9,
  });
  assert.equal(up.activeInternalArtId, "internal_jilegu");
  assert.equal(up.internalArtLevels.internal_jilegu, 6);
  assert.equal(up.cultivationExp, 321);
});

test("v9 存档往返：修为 / 重数 / 内功层数与运行状态保存并原样还原，邮箱镜像互不串档", () => {
  newGameState();
  assert.equal(rpgStore.getState().cultivationExp, 0);
  assert.deepEqual(rpgStore.getState().learnedInternalArts, ["internal_basic"]);
  assert.equal(rpgStore.getState().activeInternalArtId, "internal_basic");
  setSlots("sword", null);
  rpgStore.setState({
    schoolId: "tangmen", schoolReputation: 40, copper: 500,
    learnedArts: [ENTRY_ART_ID, "tangmen_mihunbiao", "ancient_canhe"],
    artLevels: { tangmen_mihunbiao: 5, jianghu_cuqian: 2 },
    learnedInternalArts: ["internal_basic", "internal_tangmen"],
    internalArtLevels: { internal_basic: 3, internal_tangmen: 4 },
    activeInternalArtId: "internal_tangmen",
    cultivationExp: 777,
  });
  const saved = saveGame("village", { x: 1, z: 2 }, 200, 80);
  assert.ok(saved);
  assert.equal(saved.cultivationExp, 777);
  assert.deepEqual(saved.artLevels, { tangmen_mihunbiao: 5, jianghu_cuqian: 2 });
  assert.deepEqual(saved.learnedInternalArts, ["internal_basic", "internal_tangmen"]);
  assert.deepEqual(saved.internalArtLevels, { internal_basic: 3, internal_tangmen: 4 });
  assert.equal(saved.activeInternalArtId, "internal_tangmen");
  assert.equal(saved.rpg.cultivationExp, 777);
  assert.equal(saved.rpg.activeInternalArtId, "internal_tangmen");
  assert.equal(saved.rpg.internalArtLevels.internal_tangmen, 4);

  newGameState();
  applySave(saved);
  const st = rpgStore.getState();
  assert.equal(st.cultivationExp, 777);
  assert.equal(st.artLevels.tangmen_mihunbiao, 5);
  assert.equal(st.activeInternalArtId, "internal_tangmen");
  assert.equal(st.internalArtLevels.internal_tangmen, 4);

  // 邮箱镜像隔离（Node 无 localStorage，这里注入最小实现）
  globalThis.localStorage = {
    _m: new Map(),
    getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
    setItem(k, v) { this._m.set(k, String(v)); },
    removeItem(k) { this._m.delete(k); },
  };
  const k1 = mirrorKeyOf("A@Example.com ");
  const k2 = mirrorKeyOf("b@example.com");
  assert.notEqual(k1, k2);
  saveMirror("a@example.com", saved);
  saveMirror("b@example.com", { ...saved, cultivationExp: 5 });
  assert.equal(readMirror("a@example.com").cultivationExp, 777);
  assert.equal(readMirror("b@example.com").cultivationExp, 5);
  clearMirror("a@example.com");
  assert.equal(readMirror("a@example.com"), null);
  clearMirror("b@example.com");
});

/* =====================================================================
 *  三、武学升重 / 内功修炼 / 门派内功
 * ===================================================================== */
test("武学升重：扣修为与铜钱、逐重递增；修为/铜钱不足或未学会时拒绝", () => {
  newGameState();
  // 未学会
  assert.equal(artLevelUp("tangmen_jinsheci").ok, false);
  setArt("jianghu_cuqian");
  assert.equal(artLevelOf("jianghu_cuqian"), 1, "默认 1 重");
  // 修为不足
  let r = artLevelUp("jianghu_cuqian");
  assert.equal(r.ok, false);
  assert.ok(r.reason.includes("修为不足"));
  // 修为够、铜钱不足（1→2 需 150 修为 + 30 铜钱）
  rpgStore.setState({ cultivationExp: 1000, copper: 20 });
  r = artLevelUp("jianghu_cuqian");
  assert.equal(r.ok, false);
  assert.ok(r.reason.includes("铜钱不足"));
  assert.equal(artLevelOf("jianghu_cuqian"), 1, "失败不扣资源");
  assert.equal(rpgStore.getState().cultivationExp, 1000);
  // 成功 1→2
  addCopper(10);
  r = artLevelUp("jianghu_cuqian");
  assert.equal(r.ok, true);
  assert.equal(r.level, 2);
  let s = rpgStore.getState();
  assert.equal(s.cultivationExp, 850);
  assert.equal(s.copper, 0);
  assert.equal(s.artLevels.jianghu_cuqian, 2);
  assert.equal(artLevelOf("jianghu_cuqian"), 2);
  // 2→3 需 240 修为 + 45 铜钱
  addCultivation(10000);
  addCopper(100);
  r = artLevelUp("jianghu_cuqian");
  assert.equal(r.ok, true);
  s = rpgStore.getState();
  assert.equal(s.cultivationExp, 850 + 10000 - 240);
  assert.equal(s.copper, 100 - 45);
  // 一路升到 9 重，再升被拒
  for (let lv = 3; lv < 9; lv++) {
    addCultivation(5000);
    addCopper(1000);
    const up = artLevelUp("jianghu_cuqian");
    assert.equal(up.ok, true, `升至 ${lv + 1} 重`);
    assert.equal(up.level, lv + 1);
  }
  assert.equal(artLevelOf("jianghu_cuqian"), 9);
  const maxed = artLevelUp("jianghu_cuqian");
  assert.equal(maxed.ok, false);
  assert.ok(maxed.reason.includes("大圆满") || maxed.reason.includes("9"));
  assert.equal(artLevelOf("jianghu_cuqian"), 9);
  // 预留套路不可升重
  rpgStore.setState({ learnedArts: [ENTRY_ART_ID, "shaolin_taizuchangquan"] });
  assert.equal(artLevelUp("shaolin_taizuchangquan").ok, false);
});

test("内功运行与修炼：默认吐纳功；消耗修为升层；同时只运行一套；未学会不可运行", () => {
  newGameState();
  const base = rpgStore.getState();
  assert.deepEqual(base.learnedInternalArts, ["internal_basic"]);
  assert.deepEqual(base.internalArtLevels, { internal_basic: 1 });
  assert.equal(base.activeInternalArtId, "internal_basic");

  assert.equal(activateInternalArt("internal_wudang").ok, false, "未学会不可运行");
  let r = upgradeInternalArt("internal_basic");
  assert.equal(r.ok, false, "修为不足");
  assert.ok(r.reason.includes("修为不足"));

  addCultivation(500);
  r = upgradeInternalArt("internal_basic");
  assert.equal(r.ok, true);
  assert.equal(r.layer, 2);
  assert.equal(rpgStore.getState().cultivationExp, 380);
  assert.equal(rpgStore.getState().internalArtLevels.internal_basic, 2);

  // 学会武当内功并切换：同时只能运行一套
  assert.equal(learnInternalArt("internal_wudang"), true);
  assert.equal(learnInternalArt("internal_wudang"), false, "重复学习不再叠加");
  assert.equal(activateInternalArt("internal_wudang").ok, true);
  assert.equal(rpgStore.getState().activeInternalArtId, "internal_wudang");
  assert.equal(activateInternalArt("internal_basic").ok, true);
  assert.equal(rpgStore.getState().activeInternalArtId, "internal_basic");

  // 升到 9 层后拒绝
  addCultivation(50000);
  for (let lv = 2; lv < INTERNAL_MAX; lv++) {
    const up = upgradeInternalArt("internal_basic");
    assert.equal(up.ok, true);
    assert.equal(up.layer, lv + 1);
  }
  const maxed = upgradeInternalArt("internal_basic");
  assert.equal(maxed.ok, false);
  assert.equal(internalLayer(rpgStore.getState(), "internal_basic"), 9);
  // 未学会的内功不可修炼
  assert.equal(upgradeInternalArt("internal_emei").ok, false);
});

test("内功常驻加成：吐纳功气血/真气上限与脱战回复；太极神功均衡加成；切内功后即时变化", () => {
  newGameState();
  // 吐纳功 1 层：气血 +10% → 264，真气 +5% → 105，脱战回复 ×1.3
  assert.equal(maxHpOf(), Math.round(240 * 1.1));
  assert.equal(maxQiOf(), Math.round(100 * 1.05));
  assert.ok(Math.abs(regenFactor() - (1 + BASIC_REGEN_MUL)) < 1e-9);
  // 升到 3 层：气血 +30% → 312，真气 +15% → 115
  rpgStore.setState({ internalArtLevels: { internal_basic: 3 } });
  assert.equal(maxHpOf(), Math.round(240 * 1.3));
  assert.equal(maxQiOf(), Math.round(100 * 1.15));
  // 太极神功 1 层：耐力 +1、敏捷 +1、气血/真气上限各 +2%
  learnInternalArt("internal_wudang");
  assert.equal(activateInternalArt("internal_wudang").ok, true);
  assert.equal(maxHpOf(), Math.round(240 * 1.02));
  assert.equal(maxQiOf(), Math.round((100 + 10) * 1.02));
  assert.ok(Math.abs(regenFactor() - 1) < 1e-9, "非吐纳功不再有脱战回复加成");
  const st = playerStats(null);
  assert.ok(Math.abs(st.crit - (0.08 + 0.008)) < 1e-9, "敏捷 +1 → 暴击 +0.8%");
  assert.ok(Math.abs(augmentStats(BASE_STATS).defense - 0) < 1e-9);
  // 太极 4 层：气血 (240)*1.08
  rpgStore.setState({ internalArtLevels: { internal_basic: 3, internal_wudang: 4 } });
  assert.equal(maxHpOf(), Math.round(240 * 1.08));
  // 毒经：流血加成写入 stats.bleedBonus（由 Player.refreshStats 叠加）
  learnInternalArt("internal_tangmen");
  activateInternalArt("internal_tangmen");
  const tot = internalTotals(rpgStore.getState());
  assert.ok(Math.abs(tot.crit - 0.015) < 1e-9);
  assert.equal(TANGMEN_BLEED_BONUS, 0.35);
});

test("门派内功：拜师即传授本门内功；判师后已学内功保留且运行状态不变", () => {
  newGameState();
  setSlots("sword", null);
  const r = joinSchool("wudang");
  assert.equal(r.ok, true);
  assert.equal(r.internal, "internal_wudang");
  assert.ok(rpgStore.getState().learnedInternalArts.includes("internal_wudang"));
  assert.equal(rpgStore.getState().activeInternalArtId, "internal_basic", "拜师不强行切换运行内功");
  assert.equal(activateInternalArt("internal_wudang").ok, true);

  rpgStore.setState({ copper: 200 });
  const left = leaveSchool();
  assert.equal(left.ok, true);
  const s = rpgStore.getState();
  assert.equal(s.schoolId, "none");
  assert.ok(s.learnedInternalArts.includes("internal_wudang"), "判师保留内功");
  assert.equal(s.activeInternalArtId, "internal_wudang", "运行中的内功不被卸下");
  // 改投别派：再学新门派内功，旧内功仍在
  const r2 = joinSchool("jilegu");
  assert.equal(r2.ok, true);
  assert.equal(r2.internal, "internal_jilegu");
  assert.ok(rpgStore.getState().learnedInternalArts.includes("internal_wudang"));
  assert.ok(rpgStore.getState().learnedInternalArts.includes("internal_jilegu"));
  // 再次回到已学过的门派内功：不会重复
  assert.equal(grantSchoolInternalArt("jilegu"), null);
});

/* =====================================================================
 *  四、修为产出
 * ===================================================================== */
test("修为产出：击杀为敌人经验 60%；任务 / 悬赏 / 奇遇给固定修为", () => {
  assert.equal(KILL_CULT_RATIO, 0.6);
  assert.equal(cultivationFromKill(20), 12);
  assert.equal(cultivationFromKill(100), 60);
  assert.equal(cultivationFromKill(35), 21);
  assert.ok(cultivationFromKill(1) >= 1);

  newGameState();
  addCultivation(30);
  assert.equal(rpgStore.getState().cultivationExp, 30);
  addCultivation(-100);
  assert.equal(rpgStore.getState().cultivationExp, 0);

  // 任务：初入江湖 100 修为
  assert.equal(QUESTS[0].cultivation, 100);
  for (const q of QUESTS) assert.ok(q.cultivation >= 100 && q.cultivation <= 500);
  rpgStore.setState({ questProgress: QUESTS[0].need });
  claimQuest();
  assert.equal(rpgStore.getState().cultivationExp, QUESTS[0].cultivation);
  // 下一段任务
  rpgStore.setState({ questProgress: QUESTS[1].need });
  claimQuest();
  assert.equal(rpgStore.getState().cultivationExp, QUESTS[0].cultivation + QUESTS[1].cultivation);

  // 悬赏：每条均带固定修为，领取后到账
  for (const b of BOUNTIES) assert.ok((b.reward.cultivation ?? 0) >= 100 && (b.reward.cultivation ?? 0) <= 500);
  const before = rpgStore.getState().cultivationExp;
  assert.equal(acceptBounty("b-bandit"), true);
  bountyEvent("kill", "bandit", 8);
  const got = claimBounty("b-bandit");
  assert.ok(got);
  assert.equal(rpgStore.getState().cultivationExp, before + BOUNTIES.find((b) => b.id === "b-bandit").reward.cultivation);
  // 奇遇
  assert.ok(ENCOUNTER_CULTIVATION >= 100 && ENCOUNTER_CULTIVATION <= 500);
});

/* =====================================================================
 *  五、执行器：重数加成实时生效
 * ===================================================================== */
test("升重战斗生效：2 重伤害 ×1.08、冷却 -2%；3 重真气 -15%；6 重状态/削韧 +20%；9 重暴击 +10%", () => {
  // 1 重基准：太极剑法·三环套月
  newGameState();
  setArt("wudang_taijijian");
  {
    const { game, tasks, enemies, dmgCalls, critBonuses } = artScene("sword");
    game.aimAngle = 0;
    enemies.push(mkEnemy(1, 0, 2.2));
    withRandom(0.5, () => {
      assert.equal(castArtBasic(game), 0.6);
      runTasks(tasks);
      assert.equal(dmgCalls.length, 3);
      const total = dmgCalls.reduce((n, c) => n + c.amount, 0);
      const base = dmgCalls[0].amount / 0.4;
      assert.ok(Math.abs(total - base * 1.2) < 1e-6);
      assert.ok(critBonuses.every((b) => b === 0), "1 重无额外暴击加成");
    });
  }
  // 2 重：伤害 ×1.08，普攻冷却 0.6 × 0.98
  rpgStore.setState({ artLevels: { wudang_taijijian: 2 } });
  {
    const { game, tasks, enemies, dmgCalls } = artScene("sword");
    game.aimAngle = 0;
    enemies.push(mkEnemy(1, 0, 2.2));
    withRandom(0.5, () => {
      const cd = castArtBasic(game);
      assert.ok(Math.abs(cd - 0.6 * 0.98) < 1e-9, "冷却 -2%");
      runTasks(tasks);
      const total = dmgCalls.reduce((n, c) => n + c.amount, 0);
      const base = dmgCalls[0].amount / (0.4 * 1.08);
      assert.ok(Math.abs(total - base * 1.08 * 1.2) < 1e-6, "伤害 ×1.08");
    });
  }
  // 3 重：真气消耗 -15%（仙人指路 10 → 9），冷却 3.5 × 0.96
  rpgStore.setState({ artLevels: { wudang_taijijian: 3 } });
  {
    const { game, tasks, enemies } = artScene("sword");
    game.aimAngle = 0;
    enemies.push(mkEnemy(1, 0, 4.5));
    game.player.qi = 100;
    castArtSlot(game, 0);
    assert.equal(game.player.qi, 91, "10 真气 → 9");
    assert.ok(Math.abs(artCdLeft(game, "wudang_taijijian:xianren") - 3.5 * 0.96) < 1e-9);
    runTasks(tasks);
  }
  // 6 重：状态持续 +20%（armorBreak 8 → statusMul 1.2）、削韧 +20%（poise 18 → 21.6）
  rpgStore.setState({ artLevels: { wudang_taijijian: 6 } });
  {
    const { game, tasks, enemies, dmgCalls } = artScene("sword");
    game.aimAngle = 0;
    enemies.push(mkEnemy(1, 0, 4.5));
    game.player.qi = 100;
    castArtSlot(game, 0); // 仙人指路 poise 18
    assert.equal(game.player.qi, 91);
    assert.ok(Math.abs(artCdLeft(game, "wudang_taijijian:xianren") - 3.5 * (1 - 5 * 0.02)) < 1e-9);
    runTasks(tasks);
    assert.equal(dmgCalls.length, 1);
    assert.equal(dmgCalls[0].opts.statusMul, 1.2, "状态 / 削韧倍率交给战斗结算");
    assert.equal(dmgCalls[0].opts.poise, 18);
  }
  {
    // 6 重：破甲 8 时长走 statusMul 1.2（天马行空）
    const { game, tasks, enemies, dmgCalls } = artScene("sword");
    game.aimAngle = 0;
    enemies.push(mkEnemy(1, 0, 5));
    game.player.qi = 100;
    castArtUltimate(game);
    runTasks(tasks);
    stepMovers(game, 80);
    assert.equal(dmgCalls[0].opts.armorBreak, 8);
    assert.equal(dmgCalls[0].opts.statusMul, 1.2);
  }
  // 9 重：暴击率额外 +10%（传给 rollCrit）；伤害 ×1.64；冷却 0.6 × 0.84
  rpgStore.setState({ artLevels: { wudang_taijijian: 9 } });
  {
    const { game, tasks, enemies, dmgCalls, critBonuses } = artScene("sword");
    game.aimAngle = 0;
    enemies.push(mkEnemy(1, 0, 2.2));
    withRandom(0.5, () => {
      const cd = castArtBasic(game);
      assert.ok(Math.abs(cd - 0.6 * 0.84) < 1e-9, "9 重冷却 -16%");
      runTasks(tasks);
      assert.equal(critBonuses.length, 3);
      assert.ok(critBonuses.every((b) => Math.abs(b - 0.1) < 1e-9), "9 重暴击 +10%");
      const total = dmgCalls.reduce((n, c) => n + c.amount, 0);
      const base = dmgCalls[0].amount / (0.4 * 1.64);
      assert.ok(Math.abs(total - base * 1.64 * 1.2) < 1e-6, "9 重伤害 ×1.64");
    });
  }
  // 飞镖套路（迷魂镖）：9 重暴击加成传给投射物，6 重状态倍率写入 extra
  setArt("tangmen_mihunbiao");
  rpgStore.setState({ artLevels: { tangmen_mihunbiao: 6 } });
  {
    const { game, tasks, shots } = artScene("shuriken");
    game.aimAngle = 0;
    game.player.qi = 100;
    withRandom(0.5, () => {
      castArtSlot(game, 1); // 天女散花 5 镖 + 迟缓 1.8
      assert.equal(game.player.qi, 100 - Math.round(16 * 0.85), "3 重起 16 → 14");
      runTasks(tasks);
      assert.equal(shots.length, 5);
      assert.equal(shots[0].extra.slow, 1.8);
      assert.equal(shots[0].extra.statusMul, 1.2);
      assert.equal(shots[0].critBonus, 0, "6 重尚未到 9 重");
    });
  }
  rpgStore.setState({ artLevels: { tangmen_mihunbiao: 9 } });
  {
    const { game, tasks, shots } = artScene("shuriken");
    game.aimAngle = 0;
    game.player.qi = 100;
    castArtSlot(game, 1);
    assert.equal(game.player.qi, 86);
    runTasks(tasks);
    assert.equal(shots[0].critBonus, 0.1, "9 重飞镖暴击 +10%");
    assert.equal(shots[0].extra.statusMul, 1.2);
  }
  // 冷却表缩短（明玉功 · 换兵式）
  {
    const g = {};
    setArtCd(g, "a", 3.5);
    setArtCd(g, "b", 0.5);
    reduceArtCds(g, 1);
    assert.ok(Math.abs(artCdLeft(g, "a") - 2.5) < 1e-9);
    assert.equal(artCdLeft(g, "b"), 0);
    tickArts(g, 0.5);
    assert.ok(Math.abs(artCdLeft(g, "a") - 2.0) < 1e-9);
  }
});

test("降龙心法低血增伤：T() 随已损失气血比例提升，最高 +25%", () => {
  newGameState();
  setArt("jianghu_cuqian");
  const run = (hp) => {
    const { game, tasks, dmgCalls } = artScene("sword");
    game.aimAngle = 0;
    game.player.maxHp = 240;
    game.player.hp = hp;
    (game.enemies.alive.length);
    const enemies = [];
    const near = mkEnemy(1, 0, 2.2);
    game.enemies.alive = () => [near];
    withRandom(0.5, () => {
      castArtBasic(game);
      runTasks(tasks);
    });
    return dmgCalls[0].amount;
  };
  const full = run(240);
  // 未运行降龙心法：满血 / 残血伤害一致
  assert.ok(Math.abs(run(120) - full) < 1e-6);
  // 运行降龙心法：半血 +12.5%，空血 +25%
  useInternal("internal_gaibang");
  const gFull = run(240);
  const gHalf = run(120);
  const gLow = run(1);
  assert.ok(Math.abs(gFull - full) < 1e-6, "满血不增伤");
  assert.ok(Math.abs(gHalf / gFull - (1 + GAIBANG_LOWHP_MAX * 0.5)) < 1e-6, "半血 +12.5%");
  assert.ok(Math.abs(gLow / gFull - (1 + GAIBANG_LOWHP_MAX * (239 / 240))) < 1e-6);
});

/* =====================================================================
 *  六、内功被动：Player（护盾 / 减伤 / 回春）与 EnemyManager.damage
 * ===================================================================== */
function fakeWorld() {
  const scene = new Scene();
  const effects = new Effects(scene);
  const dmgTexts = [];
  const player = {
    pos: new Vector3(0, 0, 0), facing: 0, dir: new Vector3(0, 0, 1), hp: 240, maxHp: 240,
    qi: 100, maxQi: 100, dead: false, invuln: 0, invulnT: 0,
    stats: { ...BASE_STATS, critDmg: 1.55 },
    heal(v) { this.hp = Math.min(this.maxHp, this.hp + v); },
  };
  const game = {
    scene, effects, player, hits: 0, rage: 0, time: 0,
    scenes: { playRadius: 99, groundAt: () => 0 },
    audio: { hit() {}, hurt() {}, ultimate() {}, slash() {}, metal() {} },
    showDamage: (pos, text, cls) => dmgTexts.push({ text, cls }),
    addHitstop() {}, addRage() {}, screenShake() {}, onBossHp() {},
    onEnemyKilled() {}, onDummyHit() {}, onPlayerDeath() {},
    hurtPlayer() {}, addToInventory() {}, ui: { flashHurt() {} },
  };
  return { game, effects, scene, dmgTexts, player };
}
function realEnemy(id = 1, x = 0, z = 2) {
  return {
    id, kind: "bandit", pos: new Vector3(x, 0, z), radius: 0.5, y: 0, vy: 0, yaw: 0, state: "chase",
    level: 3, hp: 100000, maxHp: 100000, vel: new Vector3(), boss: false, elite: false, dummy: false,
    flash: 0, aggro: false, aggroT: 0, weakT: 0, poise: 0, maxPoise: 0, poiseBreakT: 0, poiseRegenT: 0,
    stride: 0, yawAnim: 0, animT: 0,
    status: new StatusManager(),
  };
}

test("内功被动（Player）：易筋经减伤 15%、太极神功命中护盾 -15%、玉女心经低血回春", () => {
  newGameState();
  setSlots("sword", null);
  // ---- 用轻量 Player 实例验证 takeDamage / update ----
  const mkPlayer = () => {
    const w = fakeWorld();
    const g = {
      ...w.game,
      trail: w.effects.trail(0xffffff),
      resonance: null,
      scenes: { ...w.game.scenes, collision: { resolve() {} } },
      combo: { onAttack: () => ({ chained: false, mul: 1, stacks: 0, fast: 1 }), onSwap() {} },
      showBanner() {},
      showDamage: w.game.showDamage,
      toast() {},
    };
    g.player = w.player;
    const p = new Player(g);
    g.player = p;
    return { g, p };
  };

  // 易筋经：受击 -15%，防御来自体魄 + 外功防御（1 层：体魄 +2、防御 +3）
  useInternal("internal_shaolin");
  {
    const { p } = mkPlayer();
    p.invuln = 0;
    const hp0 = p.hp;
    p.takeDamage(100);
    const def = p.stats.defense; // 体魄 +2 → 防御 +2；易筋经 +3 → 5
    assert.equal(def, 5);
    const expect = Math.max(1, Math.round(100 * (1 - SHAOLIN_DR) * (20 / (20 + def))));
    assert.equal(hp0 - p.hp, expect, "易筋经受击 -15%");
  }
  // 太极神功：概率护盾（Math.random 0 → 必触发），护盾期间 -15%
  useInternal("internal_wudang");
  {
    const { p } = mkPlayer();
    p.invuln = 0;
    const hp0 = p.hp;
    withRandom(0, () => p.takeDamage(100));
    assert.equal(p.internalShieldT, 4, "触发 4 秒真气护盾");
    assert.equal(hp0 - p.hp, Math.round(100 * (1 - WUDANG_SHIELD_DR)), "护盾抵消 15%");
    // 护盾到期后再次受击，随机未触发 → 全额
    p.internalShieldT = 0;
    p.invuln = 0;
    const hp1 = p.hp;
    withRandom(0.99, () => p.takeDamage(100));
    assert.equal(p.internalShieldT, 0, "未触发护盾");
    assert.equal(hp1 - p.hp, 100);
  }
  // 玉女心经：气血低于 40% 自动回复 15%（冷却 30s）
  useInternal("internal_emei");
  {
    const { p, g } = mkPlayer();
    const maxHp = p.maxHp;
    p.hp = Math.floor(maxHp * 0.3);
    const before = p.hp;
    const idle = new Vector3();
    for (let i = 0; i < 4; i++) p.update(1 / 60, idle, 0, false);
    assert.ok(Math.abs(p.hp - (before + maxHp * EMEI_HEAL_PCT)) < 1.5, "触发回春 +15%");
    assert.ok(p.emeiHealCd > EMEI_HEAL_CD - 1 && p.emeiHealCd <= EMEI_HEAL_CD);
    // 冷却期间不再触发
    p.hp = Math.floor(maxHp * 0.2);
    const hp2 = p.hp;
    for (let i = 0; i < 4; i++) p.update(1 / 60, idle, 0, false);
    assert.ok(p.hp - hp2 < maxHp * 0.05, "冷却中不回血");
    void g;
  }
  // 常驻被动写入 stats：明玉功移速 +15%（另含每层敏捷 +2 → 0.5%）
  useInternal("internal_junzitang");
  {
    const { p } = mkPlayer();
    assert.ok(Math.abs(p.stats.mspeed - (JUNZITANG_MSPEED + 0.0025 * 2)) < 1e-9, "明玉功：移速 +15% + 敏捷 2 点");
  }
});

test("内功被动（EnemyManager.damage）：回气 / 削韧 / 增伤 / 吸血 / 暴击爆发 / 刷新流血 / 击杀回血", () => {
  newGameState();
  const mk = () => {
    const w = fakeWorld();
    const em = new EnemyManager({ ...w.game, scenes: { ...w.game.scenes, current: "wilderness" } });
    return { ...w, em };
  };
  const hit = (em, e, amount, opts = {}) => em.damage(e, amount, opts);

  // ---- 江湖吐纳功：无被动增伤 ----
  {
    const { em, game } = mk();
    const e = realEnemy();
    const hp0 = e.hp;
    hit(em, e, 100);
    assert.equal(hp0 - e.hp, 100);
    assert.equal(game.player.qi, 100);
  }
  // ---- 太极神功：每次命中回 2 真气 ----
  useInternal("internal_wudang");
  {
    const { em, game } = mk();
    game.player.qi = 50;
    game.player.maxQi = 100;
    const e = realEnemy();
    hit(em, e, 100);
    assert.equal(game.player.qi, 50 + WUDANG_HIT_QI, "命中回气 +2");
  }
  // ---- 易筋经：削韧 +20% ----
  useInternal("internal_shaolin");
  {
    const { em } = mk();
    const e = realEnemy();
    e.maxPoise = 500; e.poise = 500;
    hit(em, e, 10, { poise: 50 });
    assert.ok(Math.abs(500 - e.poise - 50 * (1 + SHAOLIN_POISE)) < 1e-6, "削韧 ×1.2");
  }
  // ---- 玉女心经：对迟缓/流血目标暴击伤害 ×1.25 ----
  useInternal("internal_emei");
  {
    const { em } = mk();
    const plain = realEnemy(1);
    const slowed = realEnemy(2);
    slowed.status.apply("SLOW", { dur: 5 });
    const bleed = realEnemy(3);
    bleed.status.apply("BLEED", { dur: 5, atk: 5 });
    const g2 = em.game;
    const cd0 = g2.player.stats.critDmg;
    hit(em, plain, 100, { crit: true });
    assert.equal(plain.hp, plain.maxHp - Math.round(100 * cd0));
    let hp0 = slowed.hp;
    hit(em, slowed, 100, { crit: true });
    assert.equal(hp0 - slowed.hp, Math.round(100 * cd0 * 1.25), "对迟缓目标暴伤 ×1.25");
    hp0 = bleed.hp;
    hit(em, bleed, 100, { crit: true });
    assert.equal(hp0 - bleed.hp, Math.round(100 * cd0 * 1.25), "对流血目标暴伤 ×1.25");
  }
  // ---- 降龙心法：重击/击飞技 +15% ----
  useInternal("internal_gaibang");
  {
    const { em, game } = mk();
    game.player.hp = game.player.maxHp; // 满血：无低血增伤干扰
    const a = realEnemy(1), b = realEnemy(2);
    hit(em, a, 100);
    hit(em, b, 100, { heavy: true });
    assert.equal(a.maxHp - a.hp, 100);
    assert.equal(b.maxHp - b.hp, Math.round(100 * GAIBANG_HEAVY_MUL), "重击 +15%");
  }
  // ---- 毒经秘录：流血伤害 +35% / 攻击流血目标概率刷新（随机 0 → 必刷新） ----
  useInternal("internal_tangmen");
  {
    const { em } = mk();
    const e = realEnemy();
    // 上流血：perTick = dmg * 0.12 * bleed * (1 + bleedBonus)
    hit(em, e, 100, { bleed: 1 });
    const tick = e.status.fx.BLEED.atk;
    assert.ok(Math.abs(tick - Math.max(2, 100 * 0.12 * 1 * (1 + TANGMEN_BLEED_BONUS))) < 1e-6, "流血伤害 +35%");
    e.status.fx.BLEED.t = 1;
    withRandom(0, () => hit(em, e, 50)); // 命中流血目标 → 刷新
    assert.ok(e.status.fx.BLEED.t > 4, "刷新流血持续时间");
  }
  // ---- 玄冥血功：对 STUN / PULL / ARMOR_BREAK 目标 +25%；击杀回 10% 气血 ----
  useInternal("internal_jinyiwei");
  {
    const { em, game } = mk();
    const run = (st) => {
      const e = realEnemy();
      if (st === "stun") e.status.apply("STUN", { dur: 5 });
      if (st === "pull") e.status.apply("PULL", { dur: 5 });
      if (st === "break") e.status.apply("ARMOR_BREAK", { dur: 5 });
      hit(em, e, 100, { crit: false });
      return e.maxHp - e.hp;
    };
    const base = run("none");
    assert.equal(base, 100);
    assert.equal(run("stun"), Math.round(100 * JINYIWEI_VS_STATE_MUL), "眩晕目标 +25%");
    assert.equal(run("pull"), Math.round(100 * JINYIWEI_VS_STATE_MUL), "拉扯目标 +25%");
    // 破甲本身还会让目标多承受 10.5% 伤害（0.3 × 0.35）
    assert.equal(run("break"), Math.round(100 * JINYIWEI_VS_STATE_MUL * 1.105), "破甲目标 +25%");
    // 击杀回血
    game.player.hp = 50;
    const dying = realEnemy();
    dying.hp = 1;
    hit(em, dying, 100);
    assert.equal(dying.state, "dead");
    assert.ok(Math.abs(game.player.hp - (50 + game.player.maxHp * JINYIWEI_KILL_HEAL)) < 1e-6, "击杀回复 10% 气血");
  }
  // ---- 修罗灭世功：8% 吸血 + 暴击额外暗红爆发 30% ----
  useInternal("internal_jilegu");
  {
    const { em, game } = mk();
    game.player.hp = 50;
    const e = realEnemy();
    hit(em, e, 100, { crit: false });
    assert.ok(Math.abs(game.player.hp - (50 + 100 * JILEGU_LIFESTEAL)) < 1e-6, "吸血 8%");
    const cd = game.player.stats.critDmg;
    const hp0 = e.hp;
    const php = game.player.hp;
    hit(em, e, 100, { crit: true });
    const main = Math.round(100 * cd);
    const burst = Math.round(main * JILEGU_CRIT_BURST);
    assert.equal(hp0 - e.hp, main + burst, "暴击 + 暗红爆发 30%");
    assert.ok(Math.min(game.player.maxHp, php + main * JILEGU_LIFESTEAL) - php <= main * JILEGU_LIFESTEAL + 1e-6);
  }
});

test("木桩练功与击杀修为：击杀 60% 经验、木桩每 10 次 +5 修为并带 20 秒防刷", async () => {
  // 用 Game 原型方法直接测试（无需 WebGL）
  const { Game } = await vite.ssrLoadModule("/src/core/game.ts");
  newGameState();
  const toasts = [];
  const floaters = [];
  const g = Object.create(Game.prototype);
  g.time = 0; g.trainHits = 0; g.trainCd = 0; g.trainToastT = -99;
  g.player = { pos: new Vector3(0, 0, 0), refreshStats() {}, hp: 100, maxHp: 100, qi: 50, maxQi: 100 };
  g.toast = (t) => toasts.push(t);
  g.showDamage = (p, t, c) => floaters.push({ t, c });
  g.audio = { pickup() {} };
  g.effects = { ring() {} };
  // 前 9 次不给
  for (let i = 0; i < 9; i++) g.onDummyHit({});
  assert.equal(rpgStore.getState().cultivationExp, 0);
  g.onDummyHit({});
  assert.equal(rpgStore.getState().cultivationExp, 5, "第 10 次 +5 修为");
  assert.ok(floaters.some((f) => f.t === "+5 修为" && f.c === "cult"));
  // 20 秒内再满 10 次：给调息提示，不再加修为
  for (let i = 0; i < 10; i++) g.onDummyHit({});
  assert.equal(rpgStore.getState().cultivationExp, 5);
  assert.ok(toasts.some((t) => t.includes("调息")), "防刷提示");
  // 冷却结束后可再次获得
  g.trainCd = 0;
  g.time = 30;
  for (let i = 0; i < 10; i++) g.onDummyHit({});
  assert.equal(rpgStore.getState().cultivationExp, 10);

  // 击杀：修为 = 经验 × 60%
  const float2 = [];
  const g2 = Object.create(Game.prototype);
  g2.showDamage = (p, t, c) => float2.push({ t, c });
  g2.player = { pos: new Vector3(0, 0, 0), refreshStats() {}, hp: 100, maxHp: 100, qi: 50, maxQi: 100 };
  g2.audio = { pickup() {} };
  g2.effects = { ring() {}, spark() {} };
  g2.autosave = () => {};
  g2.toast = () => {};
  g2.ui = { banner() {}, syncArtBar() {} };
  g2.loot = { rollDrops() {}, spawn() {}, spawnMaterial() {} };
  g2.panels = { syncHud() {} };
  const before = rpgStore.getState().cultivationExp;
  const expBefore = rpgStore.getState().exp;
  const enemy = { kind: "bandit", level: 3, elite: false, boss: false, dummy: false, pos: new Vector3(1, 0, 1) };
  g2.onEnemyKilled(enemy);
  const expGain = 12 + 3 * 8; // 36
  assert.equal(rpgStore.getState().exp - expBefore, expGain);
  const cultGain = rpgStore.getState().cultivationExp - before;
  assert.equal(cultGain, Math.round(expGain * 0.6), "修为 = 经验 × 60%");
  assert.ok(float2.some((f) => f.c === "cult" && f.t.includes("修为")));
});
