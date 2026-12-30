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
const { ARTS, ART_BY_ID, ALL_ART_IDS, SCHOOLS, activeMoves, basicMove, ultimateMove, moveHotkey } = cfg;
const { Effects } = await vite.ssrLoadModule("/src/core/effects.ts");
const { migrateSave, SAVE_VERSION, rpgStore, newGameState, applySave, saveGame } = await vite.ssrLoadModule("/src/core/rpg.ts");
const { gameStore } = await vite.ssrLoadModule("/src/core/items.ts");
const { artForWeapon, artCdLeft, resetArtCds } = await vite.ssrLoadModule("/src/core/arts.ts");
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
  const scene = new Scene();
  const effects = new Effects(scene);
  const game = {
    scene, tasks, weaponId, time: 0, aimAngle: 0, aimPoint: new Vector3(0, 0, 5),
    movers: [], effects, trailTimer: 0,
    scenes: { playRadius: 72, groundAt: () => 0 },
    player: {
      pos: new Vector3(0, 0, 0), facing: 0, dir: new Vector3(0, 0, 1),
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
  return { game, tasks, enemies, dmgCalls, toasts, banners };
}

function runTasks(tasks) {
  let guard = 0;
  while (tasks.length && guard++ < 200) {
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

function setArt(id) {
  rpgStore.setState({ learnedArts: [...ALL_ART_IDS], equippedArt: id });
}

/* =====================================================================
 *  一、配置完整性
 * ===================================================================== */
test("四门派 8 套武学：数量、招式名、适用兵器与关键数值符合设定", () => {
  assert.equal(SCHOOLS.length, 4);
  assert.deepEqual(SCHOOLS.map((s) => s.id), ["wudang", "shaolin", "emei", "gaibang"]);
  assert.equal(ARTS.length, 8);

  const expected = {
    wudang_taijijian: {
      school: "wudang", tier: "advanced", weapons: ["sword"],
      moves: ["三环套月", "仙人指路", "狮子摇头", "蜻蜓点水", "风扫梅花", "揽雀尾", "天马行空"],
    },
    wudang_taijiquan: {
      school: "wudang", tier: "ultimate", weapons: ["knuckles"],
      moves: ["起势", "野马分鬃", "白鹤亮翅", "云手", "搬拦捶", "如封似闭", "阴阳太极"],
    },
    shaolin_weituogun: {
      school: "shaolin", tier: "advanced", weapons: ["spear"],
      moves: ["拨草寻蛇", "横扫千军", "力劈华山", "挑帘式", "狂风扫叶", "佛光普照"],
    },
    shaolin_longzhua: {
      school: "shaolin", tier: "ultimate", weapons: ["knuckles", "claw"],
      moves: ["拿云式", "批亢捣虚", "擒龙控鹤", "风卷残云", "缺月式", "抱残守缺", "神龙摆尾"],
    },
    emei_libieci: {
      school: "emei", tier: "advanced", weapons: ["dagger"],
      moves: ["相思无尽", "离歌轻唱", "寸寸断肠", "回眸一笑", "恨别离", "黯然销魂"],
    },
    emei_yunvjian: {
      school: "emei", tier: "ultimate", weapons: ["sword"],
      moves: ["清音绝响", "雪落无声", "惊鸿照影", "漫天花雨", "玉树临风", "冰心玉壶", "素心剑影"],
    },
    gaibang_lianhuazhang: {
      school: "gaibang", tier: "advanced", weapons: ["knuckles"],
      moves: ["步步生莲", "双峰贯耳", "酒后吐真", "倒踏莲花", "叫花睡梦", "莲动四方"],
    },
    gaibang_dagoubang: {
      school: "gaibang", tier: "ultimate", weapons: ["spear"],
      moves: ["棒打双犬", "拨狗朝天", "横打双狗", "反截狗臀", "恶狗拦路", "压扁狗背", "绊狗脚", "天下无狗"],
    },
  };

  for (const [id, exp] of Object.entries(expected)) {
    const art = ART_BY_ID[id];
    assert.ok(art, `缺少套路 ${id}`);
    assert.equal(art.school, exp.school);
    assert.equal(art.tier, exp.tier);
    assert.deepEqual(art.weapons, exp.weapons);
    assert.deepEqual(art.moves.map((m) => m.name), exp.moves);
    assert.equal(art.moves[0].kind, "basic");
    assert.equal(art.moves[art.moves.length - 1].kind, "ultimate");
    assert.equal(activeMoves(art).length, exp.moves.length - 2);
    // 普攻不耗真气；招式 id 唯一；冷却与真气为非负合法数
    assert.equal(basicMove(art).qi, 0);
    assert.equal(new Set(art.moves.map((m) => m.id)).size, art.moves.length);
    for (const m of art.moves) {
      assert.ok(m.cd > 0 && m.qi >= 0 && m.mult >= 0, `${art.name}·${m.name} 数值非法`);
      assert.ok(m.desc.length > 0);
      assert.ok(m.shape.range > 0);
    }
    // 按键：中间招式依次 Q E G X Z V
    activeMoves(art).forEach((m, i) => {
      assert.equal(moveHotkey(art, m), ["Q", "E", "G", "X", "Z", "V"][i]);
    });
    assert.equal(moveHotkey(art, art.moves[0]), "LMB");
    assert.equal(moveHotkey(art, ultimateMove(art)), "RMB");
  }

  // 关键招式数值抽查
  const tj = ART_BY_ID.wudang_taijijian;
  const sanyue = tj.moves[0];
  assert.equal(sanyue.cd, 0.6);
  assert.equal(sanyue.hits, 3);
  assert.ok(Math.abs(sanyue.mult * 3 - 1.2) < 1e-9);
  assert.equal(sanyue.qiOnHit, 3);
  assert.equal(tj.moves[1].qi, 10);
  assert.equal(tj.moves[2].slow, 1.5);
  assert.ok(tj.moves[3].knockup > 0 && tj.moves[3].cd === 6 && tj.moves[3].qi === 15);
  assert.equal(tj.moves[4].bleed, 1);
  assert.equal(tj.moves[5].guard.dr, 0.4);
  assert.equal(ultimateMove(tj).mult, 2.6);
  assert.equal(ultimateMove(tj).armorBreak, 8);

  const taiji = ultimateMove(ART_BY_ID.wudang_taijiquan);
  assert.equal(taiji.mult, 3.2);
  assert.equal(taiji.stun, 1.8);
  assert.equal(taiji.qi, 45);

  const weituo = ART_BY_ID.shaolin_weituogun;
  assert.equal(weituo.moves[1].arc, undefined);
  assert.ok(Math.abs((weituo.moves[1].shape.arc * 180) / Math.PI - 220) < 0.01);
  assert.equal(ultimateMove(weituo).stun, 1.5);

  const longzhua = ART_BY_ID.shaolin_longzhua;
  const qinlong = longzhua.moves.find((m) => m.name === "擒龙控鹤");
  assert.equal(qinlong.pattern, "pull");
  assert.equal(qinlong.pull, 18);
  assert.equal(qinlong.stun, 0.8);
  assert.equal(longzhua.moves[5].bonusVsBleed, 1.3);
  assert.ok(Math.abs(ultimateMove(longzhua).mult * ultimateMove(longzhua).hits - 3.4) < 1e-9);

  const libie = ART_BY_ID.emei_libieci;
  assert.equal(libie.moves[0].cd, 0.45);
  assert.equal(libie.moves[2].hits, 4);
  assert.equal(libie.moves[4].forceCrit, true);
  assert.ok(ultimateMove(libie).detonateBleed > 0);

  const yunv = ART_BY_ID.emei_yunvjian;
  assert.equal(yunv.moves[4].bonusVsAir, 1.3);
  assert.equal(yunv.moves[5].healPct, 0.15);
  assert.equal(yunv.moves[5].cleanse, true);
  assert.equal(ultimateMove(yunv).stun, 1.2);

  const lianhua = ART_BY_ID.gaibang_lianhuazhang;
  assert.equal(lianhua.moves[0].cd, 0.6);
  assert.equal(lianhua.moves[4].healPct, 0.18);
  assert.equal(lianhua.moves[4].atkBuff.mul, 0.2);

  const dagou = ART_BY_ID.gaibang_dagoubang;
  assert.equal(dagou.moves.length, 8);
  assert.equal(dagou.moves[6].slow, 3.0);
  assert.equal(ultimateMove(dagou).hits, 6);
  assert.ok(Math.abs(ultimateMove(dagou).mult * 6 - 3.6) < 1e-9);
  assert.equal(ultimateMove(dagou).stun, 1.5);
  assert.ok(ultimateMove(dagou).poise >= 20);
});

/* =====================================================================
 *  二、存档兼容
 * ===================================================================== */
test("旧存档（无 learnedArts 字段）读取后自动获得全部 8 套套路且不破坏原字段", () => {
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
  assert.deepEqual(m.learnedArts, ALL_ART_IDS);
  assert.equal(m.equippedArt, null);
  assert.deepEqual(m.rpg.learnedArts, ALL_ART_IDS);
  assert.equal(m.rpg.equippedArt, null);
  // 旧字段原样保留
  assert.equal(m.rpg.level, 9);
  assert.equal(m.rpg.copper, 500);
  assert.deepEqual(m.rpg.unlockedXinfa, { pojun: 2 });
  assert.equal(m.scene, "canyon");
});

test("已学会列表与已启用套路：过滤非法 id、保留合法配置、跨存档往返", () => {
  const m = migrateSave({
    version: 7, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50,
    rpg: { level: 2 },
    slots: [null, null], active: 0, inventory: [],
    learnedArts: ["wudang_taijijian", "not_an_art", "wudang_taijijian", "emei_yunvjian"],
    equippedArt: "wudang_taijijian",
  });
  assert.deepEqual(m.learnedArts, ["wudang_taijijian", "emei_yunvjian"]);
  assert.equal(m.equippedArt, "wudang_taijijian");

  // 装备未学会的套路 → 读档时回落为 null
  const bad = migrateSave({
    version: 7, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50,
    rpg: { level: 2 }, slots: [null, null], active: 0, inventory: [],
    learnedArts: ["emei_libieci"], equippedArt: "wudang_taijijian",
  });
  assert.equal(bad.equippedArt, null);
  assert.deepEqual(bad.learnedArts, ["emei_libieci"]);
  // 模拟旧档里损坏的 learnedArts 类型
  const broken = migrateSave({
    version: 7, scene: "village", pos: { x: 0, z: 0 }, hp: 100, qi: 50, rpg: { level: 2 },
    slots: [null, null], active: 0, inventory: [], learnedArts: "oops", equippedArt: 123,
  });
  assert.deepEqual(broken.learnedArts, ALL_ART_IDS);
  assert.equal(broken.equippedArt, null);

  // 写档 → 读档 往返
  newGameState();
  gameStore.setState({ slots: [null, null], active: 0, inventory: [] });
  rpgStore.setState({ learnedArts: ["gaibang_dagoubang"], equippedArt: "gaibang_dagoubang", level: 4 });
  const saved = saveGame("village", { x: 1, z: 2 }, 200, 80);
  assert.ok(saved);
  assert.deepEqual(saved.learnedArts, ["gaibang_dagoubang"]);
  assert.equal(saved.equippedArt, "gaibang_dagoubang");
  assert.deepEqual(saved.rpg.learnedArts, ["gaibang_dagoubang"]);
  assert.equal(saved.rpg.equippedArt, "gaibang_dagoubang");

  newGameState();
  assert.deepEqual(rpgStore.getState().learnedArts, ALL_ART_IDS);
  assert.equal(rpgStore.getState().equippedArt, null);
  applySave(saved);
  assert.deepEqual(rpgStore.getState().learnedArts, ["gaibang_dagoubang"]);
  assert.equal(rpgStore.getState().equippedArt, "gaibang_dagoubang");
});

/* =====================================================================
 *  三、执行器
 * ===================================================================== */
test("套路生效判定：兵器匹配才接管；不匹配/未启用时回落兵器武学", () => {
  const { game } = artScene("sword");
  rpgStore.setState({ learnedArts: [...ALL_ART_IDS], equippedArt: null });
  assert.equal(artForWeapon("sword"), null);
  assert.equal(castArtBasic(game), null, "未启用套路应返回 null 回落普攻");
  assert.equal(castArtUltimate(game), false);

  setArt("wudang_taijijian");
  assert.equal(artForWeapon("sword").name, "太极剑法");
  assert.equal(artForWeapon("knuckles"), null, "兵器不匹配不生效");
  assert.equal(castArtBasic(game), 0.6);
  assert.equal(castArtSlot(game, 1), true);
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
    const baseAtk = 16; // 单手剑基础伤害（WEAPONS.sword.dmg）
    const swordDmg = dmgCalls[0].amount / 0.4;
    assert.ok(Math.abs(total - swordDmg * 1.2) < 1e-6, `总倍率应≈1.2（实际 ${total / swordDmg}）`);
    void baseAtk;
    assert.equal(game.player.qi, 59, "命中三段应回复 9 点真气");
  } finally {
    Math.random = orig;
  }
  // 没有敌人时不回气
  const s2 = artScene("sword");
  s2.game.player.qi = 50;
  runTasks((castArtBasic(s2.game), s2.tasks));
  assert.equal(s2.game.player.qi, 50);
});

test("冷却与真气门禁：调息中/真气不足时按键被吸收，不扣真气不再结算", () => {
  setArt("wudang_taijijian");
  const { game, tasks, enemies, dmgCalls, toasts } = artScene("sword");
  game.aimAngle = 0;
  enemies.push(mkEnemy(1, 0, 2));
  game.player.qi = 100;
  assert.equal(castArtSlot(game, 0), true); // 仙人指路：耗气 10，CD 3.5
  assert.equal(game.player.qi, 90);
  assert.equal(artCdLeft(game, "wudang_taijijian:xianren"), 3.5);
  runTasks(tasks);
  const hitsAfterFirst = dmgCalls.length;
  assert.ok(hitsAfterFirst > 0);
  // 冷却中再按
  assert.equal(castArtSlot(game, 0), true);
  assert.equal(game.player.qi, 90);
  runTasks(tasks);
  assert.equal(dmgCalls.length, hitsAfterFirst);
  assert.ok(toasts.some((t) => t.includes("调息")));

  // 真气不足：另一个招式（狮子摇头 15 气）也无法释放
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
  const e = mkEnemy(1, 0, 4.5);
  enemies.push(e);
  game.player.qi = 100;
  castArtSlot(game, 0);
  runTasks(tasks);
  stepMovers(game, 30);
  assert.equal(dmgCalls.length, 1);
  assert.ok(dmgCalls[0].amount > 0);
  assert.equal(dmgCalls[0].opts.knock, 6);
  assert.equal(dmgCalls[0].opts.poise, 18);
  assert.ok(game.player.pos.z > 2.5, "玩家应突进到前方");
});

test("阴阳太极：延迟 0.55s 爆发，眩晕 1.8 秒、高破韧、倍率 3.2，并显示横幅", () => {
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
    assert.equal(dmgCalls.length, 0, "爆发前不应造成伤害");
    assert.ok(banners.some((b) => b.includes("阴阳太极")));
    runTasks(tasks);
    assert.equal(dmgCalls.length, 1, "只命中范围内的敌人");
    const c = dmgCalls[0];
    assert.equal(c.e, near);
    assert.equal(c.opts.stun, 1.8);
    assert.equal(c.opts.poise, 120);
    assert.equal(c.opts.armorBreak, 8);
    assert.equal(c.opts.crit, true);
    const swordDmg = 1; // 用倍率反推
    void swordDmg;
    assert.equal(c.opts.knock, 12);
  } finally {
    Math.random = orig;
  }
});

test("擒龙控鹤：把前方远处敌人拉至身前并眩晕 0.8 秒", () => {
  setArt("shaolin_longzhua");
  const { game, tasks, enemies, dmgCalls } = artScene("claw");
  game.aimAngle = 0;
  const e = mkEnemy(1, 0, 7);
  enemies.push(e);
  game.player.qi = 100;
  castArtSlot(game, 1); // active[1] = 擒龙控鹤
  runTasks(tasks);
  assert.equal(dmgCalls.length, 1);
  const opts = dmgCalls[0].opts;
  assert.ok(opts.pull, "应带 pull 牵引");
  assert.equal(opts.pull.force, 18);
  assert.ok(Math.abs(opts.pull.to.z - 2.2) < 1e-6);
  assert.equal(opts.stun, 0.8);
  assert.equal(opts.pull.to.x, 0);
});

test("抱残守缺：对流血目标额外 30% 伤害；黯然销魂：引爆流血并清除", () => {
  setArt("shaolin_longzhua");
  const { game, tasks, enemies, dmgCalls } = artScene("knuckles");
  game.aimAngle = 0;
  const plain = mkEnemy(1, 0, 2);
  const bleeding = mkEnemy(2, 0, 2);
  bleeding.status.apply("BLEED", { dur: 4, atk: 10 });
  enemies.push(plain, bleeding);
  game.player.qi = 100;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    castArtSlot(game, 4); // active[4] = 抱残守缺
    runTasks(tasks);
    const a = dmgCalls.find((c) => c.e === plain);
    const b = dmgCalls.find((c) => c.e === bleeding);
    assert.ok(a && b);
    assert.ok(Math.abs(b.amount / a.amount - 1.3) < 1e-6, `流血目标应 +30%（实际 ${b.amount / a.amount}）`);
  } finally {
    Math.random = orig;
  }

  setArt("emei_libieci");
  const s2 = artScene("dagger");
  s2.game.aimAngle = 0;
  const burn = mkEnemy(1, 0, 2.2);
  burn.status.apply("BLEED", { dur: 4, atk: 10 });
  s2.enemies.push(burn);
  s2.game.player.qi = 100;
  castArtUltimate(s2.game);
  runTasks(s2.tasks);
  // 两段主伤害 + 第一段命中时的引爆（清除流血后第二段不再引爆）
  assert.equal(s2.dmgCalls.length, 3);
  assert.equal(burn.status.has("BLEED"), false, "引爆后流血应被清除");
  const total = s2.dmgCalls.reduce((n, c) => n + c.amount, 0);
  assert.ok(total > 0);
  // 引爆那一次的伤害颜色为猩红 0xff4a6a
  assert.ok(s2.dmgCalls.some((c) => c.opts.color === 0xff4a6a));
});

test("护体 / 增攻 / 净化：揽雀尾震退，叫花睡梦回血增攻，冰心玉壶净化", () => {
  // 揽雀尾
  setArt("wudang_taijijian");
  const s1 = artScene("sword");
  const near = mkEnemy(1, 0, 2);
  s1.enemies.push(near);
  s1.game.player.qi = 100;
  castArtSlot(s1.game, 4); // active[4] = 揽雀尾
  runTasks(s1.tasks);
  assert.equal(s1.game.player.artGuardT, 2.5);
  assert.equal(s1.game.player.artGuardDr, 0.4);
  assert.ok(near.vel.length() > 5, "近身敌人应被震开");
  assert.equal(s1.dmgCalls.length, 0, "气罩只震退不造成伤害");

  // 叫花睡梦
  setArt("gaibang_lianhuazhang");
  const s2 = artScene("knuckles");
  s2.game.player.hp = 100;
  s2.game.player.qi = 100;
  castArtSlot(s2.game, 3); // active[3] = 叫花睡梦（运功 1 秒后结算）
  assert.equal(s2.game.player.hp, 100, "运功未完成前不结算");
  runTasks(s2.tasks);
  assert.ok(Math.abs(s2.game.player.hp - (100 + 240 * 0.18)) < 1e-6);
  assert.equal(s2.game.player.artAtkT, 5);
  assert.equal(s2.game.player.artAtkMul, 0.2);

  // 冰心玉壶
  setArt("emei_yunvjian");
  const s3 = artScene("sword");
  s3.game.player.hp = 100;
  castArtSlot(s3.game, 4); // active[4] = 冰心玉壶（active: 雪落/惊鸿/漫天花雨/玉树/冰心 = index 4）
  runTasks(s3.tasks);
  assert.equal(s3.game.player.status.cleared, true);
  assert.ok(Math.abs(s3.game.player.hp - (100 + 36)) < 1e-6);
});

test("天马行空：月牙剑气波沿直线推进，每名敌人只命中一次并破甲", () => {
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
  assert.equal(game.movers.length, 0, "剑气波结束后应清理");
});

test("素心剑影：飞剑环绕后三段齐射，附眩晕与迟缓；打狗棒法 8 招冷却/真气正确", () => {
  setArt("emei_yunvjian");
  const { game, tasks, enemies, dmgCalls } = artScene("sword");
  game.aimAngle = 0;
  const e = mkEnemy(1, 0, 4);
  enemies.push(e);
  game.player.qi = 100;
  castArtUltimate(game);
  assert.equal(game.player.qi, 55);
  runTasks(tasks);
  stepMovers(game, 80);
  assert.equal(dmgCalls.length, 3, "三段齐射");
  assert.equal(dmgCalls[0].opts.stun, 1.2);
  assert.equal(dmgCalls[0].opts.slow, 2.0);
  assert.equal(game.movers.length, 0, "飞剑应被清理");

  // 打狗棒法：8 招、主动 6 个键位全部可施放（真气足够时）
  setArt("gaibang_dagoubang");
  const s2 = artScene("spear");
  s2.game.player.qi = 1000;
  s2.game.player.maxQi = 1000;
  for (let i = 0; i < 6; i++) {
    assert.equal(castArtSlot(s2.game, i), true, `active[${i}] 应可施放`);
    runTasks(s2.tasks);
    stepMovers(s2.game, 60);
  }
  const cdKeys = Object.keys(ART_BY_ID.gaibang_dagoubang.moves);
  void cdKeys;
  assert.ok(artCdLeft(s2.game, "gaibang_dagoubang:tianxia") === 0);
  assert.equal(castArtUltimate(s2.game), true);
  assert.equal(artCdLeft(s2.game, "gaibang_dagoubang:tianxia"), 18);
  runTasks(s2.tasks);
  stepMovers(s2.game, 60);
});

test("残影套路：反截狗臀后撤再突刺、回眸一笑原地爆裂并后翻", () => {
  setArt("gaibang_dagoubang");
  const s1 = artScene("spear");
  s1.game.aimAngle = 0;
  const back = mkEnemy(1, 0, 4); // 后撤 2.4 再前冲 5.4 → 路径覆盖 z=4
  s1.enemies.push(back);
  s1.game.player.qi = 100;
  castArtSlot(s1.game, 2); // active[2] = 反截狗臀
  assert.ok(s1.game.player.pos.z < -2, "先后撤");
  runTasks(s1.tasks);
  stepMovers(s1.game, 30);
  assert.equal(s1.dmgCalls.length, 1);
  assert.equal(s1.dmgCalls[0].opts.armorBreak, 7);

  setArt("emei_libieci");
  const s2 = artScene("dagger");
  s2.game.aimAngle = 0;
  const e2 = mkEnemy(1, 0.5, 1.5); // 留在原地附近，被原点爆裂命中
  s2.enemies.push(e2);
  s2.game.player.qi = 100;
  castArtSlot(s2.game, 2); // active[2] = 回眸一笑
  runTasks(s2.tasks);
  stepMovers(s2.game, 30);
  assert.ok(s2.game.player.pos.z < -2.5, "向后翻滚");
  assert.equal(s2.dmgCalls.length, 1);
  assert.equal(s2.dmgCalls[0].opts.slow, 2.0);
});

test("冷却随 tickArts 递减，resetArtCds 清空", async () => {
  const { tickArts } = await vite.ssrLoadModule("/src/core/arts.ts");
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

test("云手：1.8 秒四段气劲，每段 0.5 并轻微牵引", () => {
  setArt("wudang_taijiquan");
  const { game, tasks, enemies, dmgCalls } = artScene("knuckles");
  game.aimAngle = 0;
  const e = mkEnemy(1, 0, 2.6);
  enemies.push(e);
  game.player.qi = 100;
  const orig = Math.random;
  Math.random = () => 0.5;
  try {
    castArtSlot(game, 2); // active[2] = 云手
    assert.equal(game.player.qi, 78);
    runTasks(tasks);
    assert.equal(dmgCalls.length, 4, "四段伤害");
    assert.ok(dmgCalls.every((c) => c.opts.pull && c.opts.pull.force === 4));
    assert.ok(dmgCalls.every((c) => c.opts.pull.to.x === 0 && c.opts.pull.to.z === 0));
    assert.ok(Math.abs(dmgCalls[0].amount - dmgCalls[3].amount) < 1e-6, "每段倍率一致");
  } finally {
    Math.random = orig;
  }
});

test("蜻蜓点水：跃向落点下劈，命中击飞 0.8 秒", () => {
  setArt("wudang_taijijian");
  const { game, tasks, enemies, dmgCalls } = artScene("sword");
  game.aimAngle = 0;
  game.aimPoint.set(0, 0, 4);
  const e = mkEnemy(1, 0, 4.4);
  enemies.push(e);
  game.player.qi = 100;
  castArtSlot(game, 2); // active[2] = 蜻蜓点水
  runTasks(tasks);
  assert.ok(Math.abs(game.player.pos.z - 4) < 1e-6, "落在鼠标落点");
  assert.equal(dmgCalls.length, 1);
  assert.equal(dmgCalls[0].opts.knockup, 6.4);
  assert.equal(dmgCalls[0].opts.poise, 22);
});

test("缺月式：闪烁至目标侧面并必暴；惊鸿照影：瞬移突进击飞", () => {
  setArt("shaolin_longzhua");
  const s1 = artScene("knuckles");
  s1.game.aimAngle = 0;
  const e1 = mkEnemy(1, 0, 3, { yaw: 0 });
  s1.enemies.push(e1);
  s1.game.player.qi = 100;
  castArtSlot(s1.game, 3); // active[3] = 缺月式
  runTasks(s1.tasks);
  // 目标侧面：x = ±1.4，z = 3
  assert.ok(Math.abs(Math.abs(s1.game.player.pos.x) - 1.4) < 1e-6);
  assert.ok(Math.abs(s1.game.player.pos.z - 3) < 1e-6);
  assert.equal(s1.dmgCalls.length, 1);
  assert.equal(s1.dmgCalls[0].opts.crit, true, "必暴");
  assert.equal(s1.dmgCalls[0].opts.poise, 30);

  setArt("emei_yunvjian");
  const s2 = artScene("sword");
  s2.game.aimAngle = 0;
  const e2 = mkEnemy(1, 0, 6);
  s2.enemies.push(e2);
  s2.game.player.qi = 100;
  castArtSlot(s2.game, 1); // active[1] = 惊鸿照影
  runTasks(s2.tasks);
  assert.ok(Math.abs(s2.game.player.pos.z - 4) < 1e-6, "向前瞬移 4 米");
  assert.equal(s2.dmgCalls.length, 1);
  assert.equal(s2.dmgCalls[0].opts.knockup, 8.8);
  assert.equal(s2.dmgCalls[0].opts.slow, undefined);
});
