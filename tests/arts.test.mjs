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
const {
  ARTS, ART_BY_ID, SCHOOLS, SCHOOL_IDS, SCHOOL_NAME, ENTRY_ART_ID, ALL_ART_IDS, SCROLL_ARTS, TIER_NAME,
  activeMoves, basicMove, ultimateMove, moveHotkey, moveKey, SKILL_COUNT,
} = { ...cfg, SKILL_COUNT: undefined };
const { Effects } = await vite.ssrLoadModule("/src/core/effects.ts");
const { migrateSave, SAVE_VERSION, rpgStore, newGameState, applySave, saveGame } = await vite.ssrLoadModule("/src/core/rpg.ts");
const { gameStore, makeItem, equipItem } = await vite.ssrLoadModule("/src/core/items.ts");
const { artForSlot, artCdLeft, resetArtCds, bindArtToSlot, bindArtToMatchingSlots, tickArts } = await vite.ssrLoadModule("/src/core/arts.ts");
const {
  joinSchool, leaveSchool, addSchoolRep, addArtScroll, rollScrollDrop, tryScrollDrop, schoolDef,
  BETRAY_COST, REP_BOUNTY,
} = await vite.ssrLoadModule("/src/core/school.ts");
const { castArtBasic, castArtSlot, castArtUltimate } = await vite.ssrLoadModule("/src/core/artSkills.ts");

/* ---------------- 测试脚手架 ---------------- */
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
      spawnShuriken: (from, dir, speed, dmg, onHit, extra) => {
        const proj = { from: from.clone(), dir: dir.clone(), speed, dmg, onHit, extra, pierce: 0 };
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
    rollCrit: () => false,
    consumeSnowStrike: () => false,
    armSnow() {},
  };
  return { game, tasks, enemies, dmgCalls, toasts, banners, shots };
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

/** 直接设定主副手绑定（测试执行器用，不依赖 slot 兵器） */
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

/* =====================================================================
 *  一、八大门派 / 套路数据架构
 * ===================================================================== */
test("八大门派 + 散人 + 古谱：门派结构、每个门派至少 1 套 6~8 招可战斗套路", () => {
  assert.equal(SCHOOLS.length, 8);
  assert.deepEqual(SCHOOLS.map((s) => s.id), ["wudang", "shaolin", "emei", "gaibang", "tangmen", "jinyiwei", "junzitang", "jilegu"]);
  for (const id of SCHOOL_IDS) {
    const sc = schoolDef(id);
    assert.ok(sc, `缺少门派 ${id}`);
    assert.ok(sc.motto && sc.color > 0);
    assert.equal(sc.repThreshold, 100);
    const starter = sc.starterArtIds.map((x) => ART_BY_ID[x]);
    assert.ok(starter.length >= 1, `${id} 缺少入门套路`);
    for (const art of starter) {
      assert.ok(art, `${id} 入门套路未登记`);
      assert.equal(art.schoolId, id);
      assert.notEqual(art.playable, false);
      assert.ok(art.skills.length >= 6 && art.skills.length <= 8, `${art.name} 招数 ${art.skills.length} 不在 6~8`);
      assert.equal(art.skills[0].kind, "basic");
      assert.equal(art.skills[art.skills.length - 1].kind, "ultimate");
    }
    assert.ok(sc.supremeArtId && ART_BY_ID[sc.supremeArtId], `${id} 缺少镇派预留位`);
  }

  // 全部可战斗套路：6~8 招、普攻不耗真气、技能 id 唯一、数值合法
  for (const art of ARTS) {
    if (art.playable === false) {
      assert.equal(art.skills.length, 0, `${art.name} 预留套路不应带技能`);
      assert.ok(art.hint && art.hint.length > 0, `${art.name} 预留需带获取提示`);
      continue;
    }
    assert.ok(art.skills.length >= 6 && art.skills.length <= 8, `${art.name} 招数超界`);
    assert.ok(["basic", "advanced", "supreme", "ancient"].includes(art.tier));
    assert.ok(TIER_NAME[art.tier]);
    assert.ok(art.requiredWeaponTypes.length >= 1);
    assert.equal(basicMove(art).qi, 0);
    assert.equal(new Set(art.skills.map((m) => m.id)).size, art.skills.length);
    for (const m of art.skills) {
      assert.ok(m.cd > 0 && m.qi >= 0 && m.mult >= 0, `${art.name}·${m.name} 数值非法`);
      assert.ok(m.desc.length > 0 && m.shape.range > 0);
    }
    activeMoves(art).forEach((m, i) => assert.equal(moveHotkey(art, m), ["Q", "E", "G", "X", "Z", "V"][i]));
    assert.equal(moveHotkey(art, basicMove(art)), "LMB");
    assert.equal(moveHotkey(art, ultimateMove(art)), "RMB");
  }
  assert.equal(ART_BY_ID.jianghu_cuqian.requiredWeaponTypes.length, 10, "散人入门功法适配全部 10 种兵器");
  assert.equal(ART_BY_ID.jianghu_cuqian.tier, "basic");
  assert.equal(ART_BY_ID.jianghu_cuqian.skills.length, 6);
  assert.equal(ART_BY_ID.wudang_taijijian.tier, "advanced");
  assert.equal(ART_BY_ID.wudang_taijiquan.tier, "supreme");
  assert.equal(ART_BY_ID.tangmen_mihunbiao.schoolId, "tangmen");
  assert.deepEqual(ART_BY_ID.tangmen_mihunbiao.requiredWeaponTypes, ["shuriken"]);
  assert.deepEqual(ART_BY_ID.jinyiwei_yingzhuagong.requiredWeaponTypes, ["claw"]);
  assert.deepEqual(ART_BY_ID.junzitang_luoyingfeihua.requiredWeaponTypes, ["sword"]);
  assert.deepEqual(ART_BY_ID.jilegu_zhuifengdao.requiredWeaponTypes, ["katana"]);
  assert.equal(ART_BY_ID.ancient_xuezhai.tier, "ancient");
  assert.equal(ART_BY_ID.ancient_canhe.tier, "ancient");
  assert.equal(SCROLL_ARTS.length, 2);
  for (const s of SCROLL_ARTS) {
    assert.equal(ART_BY_ID[s.artId].scrollNeed, s.need);
    assert.equal(s.need, 3);
  }
  // 关键数值抽查（保留自第一批）
  const tj = ART_BY_ID.wudang_taijijian;
  assert.equal(tj.skills[0].cd, 0.6);
  assert.ok(Math.abs(tj.skills[0].mult * tj.skills[0].hits - 1.2) < 1e-9);
  assert.equal(tj.skills[0].qiOnHit, 3);
  assert.equal(ultimateMove(tj).mult, 2.6);
  assert.equal(ultimateMove(ART_BY_ID.wudang_taijiquan).stun, 1.8);
  assert.equal(ultimateMove(ART_BY_ID.gaibang_dagoubang).hits, 6);
  assert.ok(Math.abs(ultimateMove(ART_BY_ID.gaibang_dagoubang).mult * 6 - 3.6) < 1e-9);
});

/* =====================================================================
 *  二、存档兼容（v6 / v7 → v8）
 * ===================================================================== */
test("v6 旧档（无套路/门派字段）读取：补默认散人、入门套路并挂载主副手，不丢旧字段", () => {
  const old = {
    version: 6, time: 123, scene: "canyon",
    pos: { x: 3, z: -8 }, hp: 180, qi: 66,
    rpg: {
      level: 9, exp: 12, attrPoints: 2, str: 3, vit: 4, end: 1, agi: 2,
      copper: 500, stones: 7, questIndex: 1, questProgress: 2,
      unlockedXinfa: { pojun: 2 }, insightPoints: 3,
      canyonUnlocked: true, comboBest: 2, comboTotal: 14, rage: 40,
      bountyActive: ["b1"], bountyProgress: { b1: 2 }, bountyClaimed: [],
      codex: { weapons: ["sword"], kills: { bandit: 3 }, encounters: [], affixes: ["atk"], claimed: [] },
      discoveredMaps: ["village", "canyon"], activeBuffs: [], homePoint: "village",
      scene: "canyon", savedAt: 123,
    },
    slots: [null, null], active: 0, inventory: [],
  };
  const m = migrateSave(old);
  assert.ok(m);
  assert.equal(m.version, SAVE_VERSION);
  assert.equal(m.schoolId, "none");
  assert.equal(m.schoolReputation, 0);
  assert.deepEqual(m.learnedArts, [ENTRY_ART_ID]);
  assert.equal(m.activePrimaryArtId, ENTRY_ART_ID);
  assert.equal(m.activeSecondaryArtId, ENTRY_ART_ID);
  assert.deepEqual(m.artScrolls, {});
  assert.equal(m.rpg.schoolId, "none");
  assert.deepEqual(m.rpg.learnedArts, [ENTRY_ART_ID]);
  assert.equal(m.rpg.activePrimaryArtId, ENTRY_ART_ID);
  // 旧字段全部保留
  assert.equal(m.rpg.level, 9);
  assert.equal(m.rpg.copper, 500);
  assert.deepEqual(m.rpg.unlockedXinfa, { pojun: 2 });
  assert.equal(m.scene, "canyon");
});

test("v7 旧档兼容：沿用 learnedArts / equippedArt，按兵器匹配自动挂到主副手", () => {
  const v7 = (active, slots, extra = {}) => ({
    version: 7, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50,
    rpg: { level: 5 },
    slots, active,
    inventory: [],
    learnedArts: ["wudang_taijijian", "wudang_taijiquan", "bad_id", "wudang_taijijian"],
    equippedArt: "wudang_taijijian",
    ...extra,
  });
  const sword = { uid: 1, weaponId: "sword", rarity: 1, name: "剑", affixes: [], power: 10, plus: 0 };
  const knuckle = { uid: 2, weaponId: "knuckles", rarity: 1, name: "拳套", affixes: [], power: 10, plus: 0 };
  // 主手单手剑、副手指虎：equippedArt 只匹配主手
  const m = migrateSave(v7(0, [sword, knuckle]));
  assert.equal(m.schoolId, "none");
  assert.deepEqual(m.learnedArts, [ENTRY_ART_ID, "wudang_taijijian", "wudang_taijiquan"], "合法旧套路保留，入门功法自动补入");
  assert.equal(m.activePrimaryArtId, "wudang_taijijian");
  assert.equal(m.activeSecondaryArtId, ENTRY_ART_ID);
  // 副手是单手剑时也会自动挂载
  const m2 = migrateSave(v7(1, [knuckle, sword]));
  assert.equal(m2.activePrimaryArtId, ENTRY_ART_ID);
  assert.equal(m2.activeSecondaryArtId, "wudang_taijijian");
  // 旧 equippedArt 与两把兵器都不匹配 → 两手均回落入门功法
  const m3 = migrateSave(v7(0, [knuckle, knuckle]));
  assert.equal(m3.activePrimaryArtId, ENTRY_ART_ID);
  assert.equal(m3.activeSecondaryArtId, ENTRY_ART_ID);
  // learnedArts 损坏类型 → 至少保留入门功法
  const m4 = migrateSave({ ...v7(0, [sword, null]), learnedArts: "oops" });
  assert.deepEqual(m4.learnedArts, [ENTRY_ART_ID]);
  assert.equal(m4.activePrimaryArtId, ENTRY_ART_ID);
});

test("v8 存档：门派 / 声望 / 残卷 / 双套路绑定往返，非法绑定回落", () => {
  newGameState();
  assert.equal(rpgStore.getState().schoolId, "none");
  assert.deepEqual(rpgStore.getState().learnedArts, [ENTRY_ART_ID]);
  assert.equal(rpgStore.getState().activePrimaryArtId, ENTRY_ART_ID);
  assert.equal(rpgStore.getState().activeSecondaryArtId, ENTRY_ART_ID);
  setSlots("sword", "knuckles");
  rpgStore.setState({
    schoolId: "wudang", schoolReputation: 42,
    learnedArts: [ENTRY_ART_ID, "wudang_taijijian", "wudang_taijiquan", "ancient_xuezhai"],
    activePrimaryArtId: "wudang_taijijian",
    activeSecondaryArtId: "wudang_taijiquan",
    artScrolls: { ancient_xuezhai: 2, evil_id: 9 },
  });
  const saved = saveGame("village", { x: 1, z: 2 }, 200, 80);
  assert.ok(saved);
  assert.equal(saved.schoolId, "wudang");
  assert.equal(saved.schoolReputation, 42);
  assert.deepEqual(saved.learnedArts, [ENTRY_ART_ID, "wudang_taijijian", "wudang_taijiquan", "ancient_xuezhai"]);
  assert.equal(saved.activePrimaryArtId, "wudang_taijijian");
  assert.equal(saved.activeSecondaryArtId, "wudang_taijiquan");
  assert.equal(saved.artScrolls.ancient_xuezhai, 2);
  assert.equal(saved.rpg.schoolId, "wudang");
  assert.equal(saved.rpg.artScrolls.ancient_xuezhai, 2);

  newGameState();
  applySave(saved);
  const st = rpgStore.getState();
  assert.equal(st.schoolId, "wudang");
  assert.equal(st.schoolReputation, 42);
  assert.deepEqual(st.artScrolls, { ancient_xuezhai: 2 });
  assert.equal(st.activeSecondaryArtId, "wudang_taijiquan");

  // 绑定了与槽位兵器不符的套路 → 读档回落入门功法
  const bad = migrateSave({
    version: SAVE_VERSION, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50,
    rpg: { level: 2 }, slots: [null, null], active: 0, inventory: [],
    learnedArts: ["wudang_taijijian", "tangmen_mihunbiao"],
    activePrimaryArtId: "tangmen_mihunbiao", activeSecondaryArtId: "nope",
    schoolId: "not_a_school", schoolReputation: 999999, artScrolls: { ancient_canhe: 99, bad: 5 },
  });
  assert.equal(bad.activePrimaryArtId, ENTRY_ART_ID);
  assert.equal(bad.activeSecondaryArtId, ENTRY_ART_ID);
  assert.equal(bad.schoolId, "none");
  assert.ok(bad.schoolReputation <= 9999);
  assert.deepEqual(bad.artScrolls, { ancient_canhe: 3 }, "残卷数量夹在需求上限内");
});

/* =====================================================================
 *  三、门派：拜师 / 声望 / 判师 / 残卷
 * ===================================================================== */
test("拜师：无门派可拜入，自动学会门派套路并按兵器绑定；有门派不可直接改投", () => {
  newGameState();
  setSlots("sword", "sword");
  rpgStore.setState({ learnedArts: [ENTRY_ART_ID], activePrimaryArtId: ENTRY_ART_ID, activeSecondaryArtId: ENTRY_ART_ID });

  const bad = joinSchool("unknown");
  assert.equal(bad.ok, false);
  const r = joinSchool("wudang");
  assert.equal(r.ok, true);
  assert.deepEqual(r.learned, ["wudang_taijijian"]);
  const s = rpgStore.getState();
  assert.equal(s.schoolId, "wudang");
  assert.equal(s.schoolReputation, 0);
  assert.ok(s.learnedArts.includes("wudang_taijijian"));
  assert.equal(s.activePrimaryArtId, "wudang_taijijian");
  assert.equal(s.activeSecondaryArtId, "wudang_taijijian");

  const again = joinSchool("shaolin");
  assert.equal(again.ok, false);
  assert.ok(again.reason.includes("判师"));
  const same = joinSchool("wudang");
  assert.equal(same.ok, false);

  // 唐门：飞镖套路只绑到飞镖槽
  rpgStore.setState({
    schoolId: "none", schoolReputation: 0,
    learnedArts: [ENTRY_ART_ID], activePrimaryArtId: ENTRY_ART_ID, activeSecondaryArtId: ENTRY_ART_ID,
  });
  setSlots("shuriken", "sword");
  const r2 = joinSchool("tangmen");
  assert.equal(r2.ok, true);
  assert.equal(rpgStore.getState().activePrimaryArtId, "tangmen_mihunbiao");
  assert.equal(rpgStore.getState().activeSecondaryArtId, ENTRY_ART_ID);
});

test("门派声望：悬赏/击杀累积，达到 100 自动领悟镇派武学且不重复解锁", () => {
  newGameState();
  setSlots("knuckles", null);
  rpgStore.setState({ schoolId: "none" });
  assert.equal(addSchoolRep(50).unlocked, null, "无门派时不涨声望");
  assert.equal(rpgStore.getState().schoolReputation, 0);

  joinSchool("wudang");
  rpgStore.setState({ activePrimaryArtId: ENTRY_ART_ID }); // 换成拳套槽：太极剑法不匹配
  let res = addSchoolRep(REP_BOUNTY);
  assert.equal(res.rep, 15);
  assert.equal(res.unlocked, null);
  res = addSchoolRep(84);
  assert.equal(res.rep, 99);
  assert.equal(res.unlocked, null);
  res = addSchoolRep(1);
  assert.equal(res.rep, 100);
  assert.equal(res.unlocked, "wudang_taijiquan");
  const s = rpgStore.getState();
  assert.ok(s.learnedArts.includes("wudang_taijiquan"));
  assert.equal(s.activePrimaryArtId, "wudang_taijiquan", "拳套槽原为入门功法，自动挂上镇派");
  // 再涨不再重复
  res = addSchoolRep(30);
  assert.equal(res.unlocked, null);
  assert.equal(res.rep, 130);
  assert.equal(s.learnedArts.filter((x) => x === "wudang_taijiquan").length, 1);
});

test("判师：需 100 铜钱，清声望回无门派；基础/进阶保留、镇派收回、绑定回落", () => {
  newGameState();
  setSlots("sword", "knuckles");
  joinSchool("wudang");
  rpgStore.setState({
    copper: 50, schoolReputation: 120,
    learnedArts: [ENTRY_ART_ID, "wudang_taijijian", "wudang_taijiquan", "ancient_xuezhai"],
    activePrimaryArtId: "wudang_taijijian", activeSecondaryArtId: "wudang_taijiquan",
  });
  const poor = leaveSchool();
  assert.equal(poor.ok, false);
  assert.ok(poor.reason.includes("铜钱"));
  assert.equal(rpgStore.getState().schoolId, "wudang");

  rpgStore.setState({ copper: 500 });
  const r = leaveSchool();
  assert.equal(r.ok, true);
  assert.equal(r.cost, BETRAY_COST);
  assert.deepEqual(r.revoked, ["wudang_taijiquan"]);
  const s = rpgStore.getState();
  assert.equal(s.copper, 400);
  assert.equal(s.schoolId, "none");
  assert.equal(s.schoolReputation, 0);
  assert.ok(s.learnedArts.includes(ENTRY_ART_ID));
  assert.ok(s.learnedArts.includes("wudang_taijijian"), "进阶武学保留");
  assert.ok(s.learnedArts.includes("ancient_xuezhai"), "古谱保留");
  assert.equal(s.learnedArts.includes("wudang_taijiquan"), false, "镇派被收回");
  assert.equal(s.activePrimaryArtId, "wudang_taijijian");
  assert.equal(s.activeSecondaryArtId, ENTRY_ART_ID, "被收回的镇派绑定回落入门功法");
  // 已无门派再判师失败
  assert.equal(leaveSchool().ok, false);
  // 可改投他派
  const rejoin = joinSchool("emei");
  assert.equal(rejoin.ok, true);
  assert.equal(rpgStore.getState().schoolId, "emei");
});

test("古谱残卷：逐张累积，集齐 3 张自动习得；掉落只给未集齐的古谱", () => {
  newGameState();
  rpgStore.setState({ learnedArts: [ENTRY_ART_ID], artScrolls: {} });
  assert.equal(addArtScroll("not_exist"), null);
  let r = addArtScroll("ancient_xuezhai");
  assert.deepEqual([r.count, r.need, r.learned], [1, 3, false]);
  r = addArtScroll("ancient_xuezhai", 1);
  assert.deepEqual([r.count, r.learned], [2, false]);
  r = addArtScroll("ancient_xuezhai");
  assert.deepEqual([r.count, r.learned], [3, true]);
  assert.ok(rpgStore.getState().learnedArts.includes("ancient_xuezhai"));
  // 再投不超上限、不重复
  r = addArtScroll("ancient_xuezhai", 5);
  assert.deepEqual([r.count, r.learned], [3, false]);
  assert.equal(rpgStore.getState().learnedArts.filter((x) => x === "ancient_xuezhai").length, 1);

  assert.equal(tryScrollDrop(0), null, "概率 0 不掉落");
  const orig = Math.random;
  Math.random = () => 0.1;
  try {
    const d = tryScrollDrop(1);
    assert.ok(d);
    assert.equal(d.artId, "ancient_canhe", "只应掉落尚未集齐的古谱");
  } finally {
    Math.random = orig;
  }
  // 全部学会后不再掉落
  addArtScroll("ancient_canhe", 2);
  assert.equal(rollScrollDrop(), null);
});

/* =====================================================================
 *  四、执行器（沿用第一批 54 招的判定细节，并验证新套路）
 * ===================================================================== */
test("绑定与回落：主副手各自生效，兵器不符回落《江湖粗浅功》；无套路也能普攻", () => {
  newGameState();
  setSlots("sword", "knuckles");
  rpgStore.setState({
    learnedArts: [ENTRY_ART_ID, "wudang_taijijian", "tangmen_mihunbiao", "wudang_taijiquan"],
    activePrimaryArtId: "wudang_taijijian",
    activeSecondaryArtId: "tangmen_mihunbiao",
  });
  // 主手剑：太极剑法
  assert.equal(artForSlot(0, "sword").id, "wudang_taijijian");
  // 副手指虎绑定的是飞镖套路 → 回落入门功法
  assert.equal(artForSlot(1, "knuckles").id, ENTRY_ART_ID);
  // 主手换成指虎后绑定不匹配 → 回落入门功法
  assert.equal(artForSlot(0, "knuckles").id, ENTRY_ART_ID);

  // 绑定校验：兵器不符 / 预留 / 未学会
  setSlots("sword", "shuriken");
  const mismatch = bindArtToSlot(0, "tangmen_mihunbiao");
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.reason.includes("飞镖") && mismatch.reason.includes("单手剑"));
  const reserved = bindArtToSlot(0, "tangmen_jinsheci");
  assert.equal(reserved.ok, false);
  assert.ok(reserved.reason.includes("尚未开放"));
  const notLearned = bindArtToSlot(0, "jilegu_zhuifengdao");
  assert.equal(notLearned.ok, false);
  assert.ok(notLearned.reason.includes("尚未习得"));
  // 合法绑定
  assert.equal(bindArtToSlot(1, "tangmen_mihunbiao").ok, true);
  assert.equal(rpgStore.getState().activeSecondaryArtId, "tangmen_mihunbiao");
  // 批量绑到匹配槽位
  rpgStore.setState({ activePrimaryArtId: ENTRY_ART_ID, activeSecondaryArtId: ENTRY_ART_ID });
  assert.deepEqual(bindArtToMatchingSlots("wudang_taijijian"), [0]);

  // 即便没有任何绑定/学习记录，入门功法也兜底可普攻（模拟旧数据损坏）
  rpgStore.setState({ learnedArts: [ENTRY_ART_ID], activePrimaryArtId: "", activeSecondaryArtId: "" });
  const { game } = artScene("greatsword");
  game.aimAngle = 0;
  assert.equal(castArtBasic(game), 0.65);
  assert.ok(castArtSlot(game, 0));
});

test("太极剑法·三环套月：三段总倍率 1.2、冷却 0.6、每段命中回 3 真气", () => {
  setArt("wudang_taijijian");
  const { game, tasks, enemies, dmgCalls } = artScene("sword");
  game.aimAngle = 0;
  enemies.push(mkEnemy(1, 0, 2.2));
  game.player.qi = 50;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    const cd = castArtBasic(game);
    assert.equal(cd, 0.6);
    assert.equal(game.player.facing, 0);
    runTasks(tasks);
    assert.equal(dmgCalls.length, 3, "三段伤害");
    const total = dmgCalls.reduce((n, c) => n + c.amount, 0);
    const base = dmgCalls[0].amount / 0.4;
    assert.ok(Math.abs(total - base * 1.2) < 1e-6);
    assert.equal(game.player.qi, 59, "命中三段应回复 9 点真气");
  } finally {
    Math.random = orig;
  }
  const s2 = artScene("sword");
  s2.game.player.qi = 50;
  runTasks((castArtBasic(s2.game), s2.tasks));
  assert.equal(s2.game.player.qi, 50);
});

test("冷却与真气门禁：调息中/真气不足时按键被吸收", () => {
  setArt("wudang_taijijian");
  const { game, tasks, enemies, dmgCalls, toasts } = artScene("sword");
  game.aimAngle = 0;
  enemies.push(mkEnemy(1, 0, 2));
  game.player.qi = 100;
  assert.equal(castArtSlot(game, 0), true);
  assert.equal(game.player.qi, 90);
  assert.equal(artCdLeft(game, "wudang_taijijian:xianren"), 3.5);
  runTasks(tasks);
  const hitsAfterFirst = dmgCalls.length;
  assert.ok(hitsAfterFirst > 0);
  assert.equal(castArtSlot(game, 0), true);
  assert.equal(game.player.qi, 90);
  runTasks(tasks);
  assert.equal(dmgCalls.length, hitsAfterFirst);
  assert.ok(toasts.some((t) => t.includes("调息")));

  game.player.qi = 5;
  const before = dmgCalls.length;
  assert.equal(castArtSlot(game, 1), true);
  assert.equal(game.player.qi, 5);
  runTasks(tasks);
  assert.equal(dmgCalls.length, before);
  assert.ok(toasts.some((t) => t.includes("真气不足")));
});

test("仙人指路：突进并沿路径命中，附带轻微击退与削韧", () => {
  setArt("wudang_taijijian");
  const { game, tasks, enemies, dmgCalls } = artScene("sword");
  game.aimAngle = 0;
  enemies.push(mkEnemy(1, 0, 4.5));
  game.player.qi = 100;
  castArtSlot(game, 0);
  runTasks(tasks);
  stepMovers(game, 30);
  assert.equal(dmgCalls.length, 1);
  assert.equal(dmgCalls[0].opts.knock, 6);
  assert.equal(dmgCalls[0].opts.poise, 18);
  assert.ok(game.player.pos.z > 2.5);
});

test("阴阳太极：延迟 0.55s 爆发，眩晕 1.8 秒、高破韧、倍率 3.2", () => {
  setArt("wudang_taijiquan");
  const { game, tasks, enemies, dmgCalls, banners } = artScene("knuckles");
  game.aimAngle = 0;
  const near = mkEnemy(1, 1.2, 2.0);
  const far = mkEnemy(2, 8, 0);
  enemies.push(near, far);
  game.player.qi = 100;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    assert.equal(castArtUltimate(game), true);
    assert.equal(game.player.qi, 55);
    assert.equal(artCdLeft(game, "wudang_taijiquan:yinyang"), 18);
    assert.equal(dmgCalls.length, 0);
    assert.ok(banners.some((b) => b.includes("阴阳太极")));
    runTasks(tasks);
    assert.equal(dmgCalls.length, 1);
    const c = dmgCalls[0];
    assert.equal(c.e, near);
    assert.equal(c.opts.stun, 1.8);
    assert.equal(c.opts.poise, 120);
    assert.equal(c.opts.armorBreak, 8);
    assert.equal(c.opts.crit, true);
    assert.equal(c.opts.knock, 12);
  } finally {
    Math.random = orig;
  }
});

test("擒龙控鹤：拉扯前方远处敌人并眩晕；抱残守缺对流血 +30%；黯然销魂引爆流血", () => {
  setArt("shaolin_longzhua");
  const { game, tasks, enemies, dmgCalls } = artScene("claw");
  game.aimAngle = 0;
  enemies.push(mkEnemy(1, 0, 7));
  game.player.qi = 100;
  castArtSlot(game, 1); // active[1] = 擒龙控鹤
  runTasks(tasks);
  assert.equal(dmgCalls.length, 1);
  const opts = dmgCalls[0].opts;
  assert.ok(opts.pull && opts.pull.force === 18);
  assert.ok(Math.abs(opts.pull.to.z - 2.2) < 1e-6);
  assert.equal(opts.stun, 0.8);

  // 抱残守缺
  setArt("shaolin_longzhua");
  const s2 = artScene("knuckles");
  s2.game.aimAngle = 0;
  const plain = mkEnemy(1, 0, 2);
  const bleeding = mkEnemy(2, 0, 2);
  bleeding.status.apply("BLEED", { dur: 4, atk: 10 });
  s2.enemies.push(plain, bleeding);
  s2.game.player.qi = 100;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    castArtSlot(s2.game, 4); // active[4] = 抱残守缺
    runTasks(s2.tasks);
    const a = s2.dmgCalls.find((c) => c.e === plain);
    const b = s2.dmgCalls.find((c) => c.e === bleeding);
    assert.ok(Math.abs(b.amount / a.amount - 1.3) < 1e-6);
  } finally {
    Math.random = orig;
  }

  // 黯然销魂
  setArt("emei_libieci");
  const s3 = artScene("dagger");
  s3.game.aimAngle = 0;
  const burn = mkEnemy(1, 0, 2.2);
  burn.status.apply("BLEED", { dur: 4, atk: 10 });
  s3.enemies.push(burn);
  s3.game.player.qi = 100;
  castArtUltimate(s3.game);
  runTasks(s3.tasks);
  assert.equal(s3.dmgCalls.length, 3, "两段主伤害 + 首次引爆");
  assert.equal(burn.status.has("BLEED"), false);
  assert.ok(s3.dmgCalls.some((c) => c.opts.color === 0xff4a6a));
});

test("护体 / 增攻 / 净化：揽雀尾、叫花睡梦（运功 1 秒）、冰心玉壶", () => {
  setArt("wudang_taijijian");
  const s1 = artScene("sword");
  const near = mkEnemy(1, 0, 2);
  s1.enemies.push(near);
  s1.game.player.qi = 100;
  castArtSlot(s1.game, 4);
  runTasks(s1.tasks);
  assert.equal(s1.game.player.artGuardT, 2.5);
  assert.equal(s1.game.player.artGuardDr, 0.4);
  assert.ok(near.vel.length() > 5);
  assert.equal(s1.dmgCalls.length, 0);

  setArt("gaibang_lianhuazhang");
  const s2 = artScene("knuckles");
  s2.game.player.hp = 100;
  s2.game.player.qi = 100;
  castArtSlot(s2.game, 3); // 叫花睡梦
  assert.equal(s2.game.player.hp, 100, "运功未完成前不结算");
  runTasks(s2.tasks);
  assert.ok(Math.abs(s2.game.player.hp - (100 + 240 * 0.18)) < 1e-6);
  assert.equal(s2.game.player.artAtkT, 5);
  assert.equal(s2.game.player.artAtkMul, 0.2);

  setArt("emei_yunvjian");
  const s3 = artScene("sword");
  s3.game.player.hp = 100;
  castArtSlot(s3.game, 4);
  runTasks(s3.tasks);
  assert.equal(s3.game.player.status.cleared, true);
  assert.ok(Math.abs(s3.game.player.hp - 136) < 1e-6);
});

test("天马行空：月牙剑气波推进，每名敌人只命中一次并破甲", () => {
  setArt("wudang_taijijian");
  const { game, tasks, enemies, dmgCalls } = artScene("sword");
  game.aimAngle = 0;
  const e1 = mkEnemy(1, 0, 5);
  const e2 = mkEnemy(2, 0, 11);
  enemies.push(e1, e2);
  game.player.qi = 100;
  castArtUltimate(game);
  assert.equal(game.player.qi, 65);
  runTasks(tasks);
  stepMovers(game, 80);
  assert.equal(dmgCalls.filter((c) => c.e === e1).length, 1);
  assert.equal(dmgCalls.filter((c) => c.e === e2).length, 1);
  assert.equal(dmgCalls[0].opts.armorBreak, 8);
  assert.equal(game.movers.length, 0);
});

test("素心剑影飞剑齐射 / 打狗棒法 8 招；反截狗臀与回眸一笑", () => {
  setArt("emei_yunvjian");
  const { game, tasks, enemies, dmgCalls } = artScene("sword");
  game.aimAngle = 0;
  enemies.push(mkEnemy(1, 0, 4));
  game.player.qi = 100;
  castArtUltimate(game);
  assert.equal(game.player.qi, 55);
  runTasks(tasks);
  stepMovers(game, 80);
  assert.equal(dmgCalls.length, 3);
  assert.equal(dmgCalls[0].opts.stun, 1.2);
  assert.equal(dmgCalls[0].opts.slow, 2.0);
  assert.equal(game.movers.length, 0);

  setArt("gaibang_dagoubang");
  const s2 = artScene("spear");
  s2.game.player.qi = 1000;
  s2.game.player.maxQi = 1000;
  for (let i = 0; i < 6; i++) {
    assert.equal(castArtSlot(s2.game, i), true, `active[${i}] 应可施放`);
    runTasks(s2.tasks);
    stepMovers(s2.game, 60);
  }
  assert.equal(castArtUltimate(s2.game), true);
  assert.equal(artCdLeft(s2.game, "gaibang_dagoubang:tianxia"), 18);
  runTasks(s2.tasks);
  stepMovers(s2.game, 60);

  // 反截狗臀
  setArt("gaibang_dagoubang");
  const s3 = artScene("spear");
  s3.game.aimAngle = 0;
  s3.enemies.push(mkEnemy(1, 0, 4));
  s3.game.player.qi = 100;
  castArtSlot(s3.game, 2); // active[2] = 反截狗臀
  assert.ok(s3.game.player.pos.z < -2, "先后撤");
  runTasks(s3.tasks);
  stepMovers(s3.game, 30);
  assert.equal(s3.dmgCalls.length, 1);
  assert.equal(s3.dmgCalls[0].opts.armorBreak, 7);

  // 回眸一笑
  setArt("emei_libieci");
  const s4 = artScene("dagger");
  s4.game.aimAngle = 0;
  s4.enemies.push(mkEnemy(1, 0.5, 1.5));
  s4.game.player.qi = 100;
  castArtSlot(s4.game, 2); // active[2] = 回眸一笑
  runTasks(s4.tasks);
  stepMovers(s4.game, 30);
  assert.ok(s4.game.player.pos.z < -2.5);
  assert.equal(s4.dmgCalls.length, 1);
  assert.equal(s4.dmgCalls[0].opts.slow, 2.0);
});

test("云手四段牵引、蜻蜓点水跃击、缺月式侧闪必暴、惊鸿照影前闪", () => {
  setArt("wudang_taijiquan");
  const s1 = artScene("knuckles");
  s1.game.aimAngle = 0;
  s1.enemies.push(mkEnemy(1, 0, 2.6));
  s1.game.player.qi = 100;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    castArtSlot(s1.game, 2);
    assert.equal(s1.game.player.qi, 78);
    runTasks(s1.tasks);
    assert.equal(s1.dmgCalls.length, 4);
    assert.ok(s1.dmgCalls.every((c) => c.opts.pull && c.opts.pull.force === 4));
    assert.ok(Math.abs(s1.dmgCalls[0].amount - s1.dmgCalls[3].amount) < 1e-6);
  } finally {
    Math.random = orig;
  }

  setArt("wudang_taijijian");
  const s2 = artScene("sword");
  s2.game.aimAngle = 0;
  s2.game.aimPoint.set(0, 0, 4);
  s2.enemies.push(mkEnemy(1, 0, 4.4));
  s2.game.player.qi = 100;
  castArtSlot(s2.game, 2); // 蜻蜓点水
  runTasks(s2.tasks);
  assert.ok(Math.abs(s2.game.player.pos.z - 4) < 1e-6);
  assert.equal(s2.dmgCalls.length, 1);
  assert.equal(s2.dmgCalls[0].opts.knockup, 6.4);
  assert.equal(s2.dmgCalls[0].opts.poise, 22);

  setArt("shaolin_longzhua");
  const s3 = artScene("knuckles");
  s3.game.aimAngle = 0;
  s3.enemies.push(mkEnemy(1, 0, 3, { yaw: 0 }));
  s3.game.player.qi = 100;
  castArtSlot(s3.game, 3); // 缺月式
  runTasks(s3.tasks);
  assert.ok(Math.abs(Math.abs(s3.game.player.pos.x) - 1.4) < 1e-6);
  assert.ok(Math.abs(s3.game.player.pos.z - 3) < 1e-6);
  assert.equal(s3.dmgCalls.length, 1);
  assert.equal(s3.dmgCalls[0].opts.crit, true);

  setArt("emei_yunvjian");
  const s4 = artScene("sword");
  s4.game.aimAngle = 0;
  s4.enemies.push(mkEnemy(1, 0, 6));
  s4.game.player.qi = 100;
  castArtSlot(s4.game, 1); // 惊鸿照影
  runTasks(s4.tasks);
  assert.ok(Math.abs(s4.game.player.pos.x) < 1e-6);
  assert.ok(Math.abs(s4.game.player.pos.z - 4) < 1e-6);
  assert.equal(s4.dmgCalls.length, 1);
  assert.equal(s4.dmgCalls[0].opts.knockup, 8.8);
});

test("唐门·迷魂镖：普攻连发两镖、袖里针三镖扇面、暴雨梨花九镖带控", () => {
  setArt("tangmen_mihunbiao");
  const { game, tasks, shots } = artScene("shuriken");
  game.aimAngle = 0;
  game.player.qi = 100;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    assert.equal(castArtBasic(game), 0.55);
    runTasks(tasks);
    assert.equal(shots.length, 2, "连珠镖两镖");
    assert.ok(shots[0].dmg > 0 && shots[1].dmg > 0);
    assert.ok(shots[0].dir.x < 0 && shots[1].dir.x > 0, "两镖微散、左右各一");
    assert.ok(Math.abs(shots[1].dir.x - shots[0].dir.x) < 0.03);
    assert.ok(shots[0].dir.z > 0.99);
    assert.equal(shots[0].speed, 36);
    assert.equal(shots[0].extra.bleed, undefined);

    shots.length = 0;
    castArtSlot(game, 1); // 袖里针：3 镖扇面 + 流血
    runTasks(tasks);
    assert.equal(shots.length, 3);
    assert.ok(shots[0].dir.x < 0 && shots[2].dir.x > 0, "扇面散射");
    assert.equal(shots[0].extra.bleed, 1);
    assert.equal(game.player.qi, 88);

    shots.length = 0;
    castArtUltimate(game); // 暴雨梨花：9 镖
    assert.equal(game.player.qi, 50);
    runTasks(tasks);
    assert.equal(shots.length, 9);
    assert.equal(shots[0].extra.stun, 0.8);
    assert.equal(shots[0].extra.slow, 1.5);
    assert.ok(game.audio);
  } finally {
    Math.random = orig;
  }
});

test("锦衣卫·鹰爪功 / 君子堂·落英飞花剑 / 极乐谷·追风刀 / 古谱 基础招与绝招可正常施放", () => {
  const cases = [
    ["jinyiwei_yingzhuagong", "claw", 0.6, "血鹰夺魄"],
    ["junzitang_luoyingfeihua", "sword", 0.55, "一剑飞仙"],
    ["jilegu_zhuifengdao", "katana", 0.5, "追风逐月"],
    ["ancient_xuezhai", "sword", 0.5, "雪海无涯"],
    ["ancient_canhe", "knuckles", 0.55, "万指朝宗"],
  ];
  for (const [id, weapon, basicCd, ultName] of cases) {
    setArt(id);
    const art = ART_BY_ID[id];
    const { game, tasks, enemies, dmgCalls, banners } = artScene(weapon);
    game.aimAngle = 0;
    game.player.qi = 200;
    game.player.maxQi = 200;
    enemies.push(mkEnemy(1, 0, 2.4), mkEnemy(2, 0, 3.2, { yaw: 0.6 }));
    const orig = Math.random;
    Math.random = () => 0.5;
    try {
      assert.equal(castArtBasic(game), basicCd, `${art.name} 普攻冷却`);
      runTasks(tasks);
      assert.ok(dmgCalls.length >= 2, `${art.name} 普攻应有多段命中`);
      dmgCalls.length = 0;
      assert.equal(castArtUltimate(game), true, `${art.name} 大招`);
      assert.ok(banners.some((b) => b.includes(ultName)), `${art.name} 横幅`);
      runTasks(tasks);
      stepMovers(game, 120);
      assert.ok(dmgCalls.length >= 1, `${art.name} 大招应命中`);
      assert.equal(game.movers.length, 0, `${art.name} 特效对象应清理`);
    } finally {
      Math.random = orig;
    }
  }
});

test("冷却随 tickArts 递减，resetArtCds 清空", () => {
  setArt("gaibang_dagoubang");
  const { game } = artScene("spear");
  game.player.qi = 100;
  castArtSlot(game, 0);
  assert.equal(artCdLeft(game, "gaibang_dagoubang:bodogou"), 4);
  tickArts(game, 1.5);
  assert.ok(Math.abs(artCdLeft(game, "gaibang_dagoubang:bodogou") - 2.5) < 1e-6);
  resetArtCds(game);
  assert.equal(artCdLeft(game, "gaibang_dagoubang:bodogou"), 0);
});
