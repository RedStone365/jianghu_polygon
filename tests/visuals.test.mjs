import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Scene, Vector3 } from "three";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { Effects } = await vite.ssrLoadModule("/src/core/effects.ts");
const { castArtBasic, castArtSlot } = await vite.ssrLoadModule("/src/core/artSkills.ts");
const { rpgStore } = await vite.ssrLoadModule("/src/core/rpg.ts");
const { ENTRY_ART_ID } = await vite.ssrLoadModule("/src/core/SchoolsAndArtsConfig.ts");
const { Player } = await vite.ssrLoadModule("/src/core/player.ts");
const { equipItem, gameStore, makeItem } = await vite.ssrLoadModule("/src/core/items.ts");
const { createArrowGeometry, createShurikenGeometry, createBoss, createMinionRig } = await vite.ssrLoadModule("/src/core/meshFactory.ts");
const { modelYaw, poseEnemy, strideAt } = await vite.ssrLoadModule("/src/core/enemyMotion.ts");
const { ProjectileSystem } = await vite.ssrLoadModule("/src/core/combat.ts");
const { altarHeight } = await vite.ssrLoadModule("/src/core/ProceduralProps.ts");
const { WuxiaCharacterBuilder } = await vite.ssrLoadModule("/src/core/WuxiaCharacterBuilder.ts");

test("切图立即清除刀光、残影、延迟光环和火花", () => {
  const scene = new Scene();
  const fx = new Effects(scene);
  const p = new Vector3();
  fx.sweep(p, 0, 3, 2, 0xffffff);
  fx.slashLine(p, new Vector3(2, 0, 0));
  fx.afterimage(p, 0);
  fx.ring(p, 0.4, 3, 0xffffff, 0.5, 0.08);
  fx.spark(p, 5, 0xffffff);
  fx.seal(p, 3, 0xffffff);
  fx.fracture(p, 4, 0xffffff);
  fx.update(0.02);
  const visible = () => scene.children.filter(m => m.visible && m.count !== 0).length;
  assert.ok(visible() >= 4);
  fx.clear();
  assert.equal(visible(), 0);
  fx.update(0.1);
  assert.equal(visible(), 0);
});

test("火花只绘制存活实例，过期后停止绘制", () => {
  const scene = new Scene();
  const fx = new Effects(scene);
  const sparks = scene.children.find(m => m.isInstancedMesh);
  fx.spark(new Vector3(), 5, 0xffffff);
  fx.update(0.02);
  assert.equal(sparks.count, 5);
  fx.update(1);
  assert.equal(sparks.count, 0);
});

test("主角有可开关的描边，且描边跟随骨骼", () => {
  const rig = new WuxiaCharacterBuilder().build();
  assert.ok(rig.outlines.length > 0);
  for (const on of [false, true]) {
    rig.setOutline(on);
    for (const mesh of rig.outlines) {
      assert.equal(mesh.visible, on);
      assert.ok(mesh.parent.children.some(o => o !== mesh && o.geometry === mesh.geometry));
    }
  }
});

function skillScene(weaponId) {
  const tasks = [];
  const scene = new Scene();
  return {
    scene, tasks, weaponId, time: 0, aimAngle: Math.PI / 2, movers: [],
    aimPoint: new Vector3(), effects: new Effects(scene),
    scenes: { playRadius: 72, groundAt: () => 0 },
    player: {
      pos: new Vector3(0, 0, 48), dir: new Vector3(1, 0, 0),
      stats: { iaiBonus: 0, area: 0, atkMul: 0, flatAtk: 0 },
      qi: 100, invuln: 0, startAnim() {}, rig: {},
    },
    weaponAtkMul: 1, dmgMul: 1,
    combo: { onAttack: () => ({ chained: false }) },
    audio: { ultimate() {}, slash() {} }, showBanner() {},
    scheduler: { after: (delay, fn) => tasks.push({ delay, fn }) },
  };
}

const bindArt = (id) => rpgStore.setState({
  learnedArts: [...new Set([ENTRY_ART_ID, id])],
  activePrimaryArtId: id,
  activeSecondaryArtId: ENTRY_ART_ID,
});

function heroScene() {
  const game = skillScene("greatsword");
  game.trail = game.effects.trail(0xffffff);
  game.scenes.collision = { resolve() {} };
  game.player = new Player(game);
  bindArt(ENTRY_ART_ID);
  return game;
}

test("小角度回头不挪脚，转身时支撑脚保持原地，另一脚迈出", () => {
  const p = heroScene().player;
  const { root, torso, head, footL, footR } = p.rig;
  const pos = foot => foot.getWorldPosition(new Vector3());
  const left = pos(footL), right = pos(footR);
  const idle = new Vector3();
  p.update(1 / 60, idle, 0.3, false);
  assert.ok(head.rotation.y > torso.rotation.y && torso.rotation.y > 0);
  for (let i = 0; i < 30; i++) p.update(1 / 60, idle, 0.3, false);
  assert.ok(pos(footL).distanceTo(left) < 1e-5 && pos(footR).distanceTo(right) < 1e-5);

  let raisedL = false, raisedR = false;
  for (let i = 0; i < 30; i++) {
    const prevL = pos(footL), prevR = pos(footR);
    p.update(1 / 60, idle, Math.PI, false);
    const l = pos(footL), r = pos(footR);
    if (l.y > left.y + 0.1) {
      assert.ok(r.distanceTo(prevR) < 1e-5);
      raisedL = true;
    }
    if (r.y > right.y + 0.1) {
      assert.ok(l.distanceTo(prevL) < 1e-5);
      raisedR = true;
    }
  }
  assert.ok(raisedL && raisedR && Math.cos(root.rotation.y) < -0.999);
  assert.deepEqual(p.pos, idle);
});

test("跨过正负 π 不绕圈，转身中出招仍立即按鼠标方向判定", () => {
  const game = heroScene();
  const p = game.player, idle = new Vector3();
  const from = Math.PI - 0.05;
  p.facing = p.rig.root.rotation.y = from;
  p.update(1 / 60, idle, -from, false);
  assert.equal(p.rig.root.rotation.y, from);
  assert.ok(p.facing > from && p.facing < Math.PI);
  for (let i = 0; i < 3; i++) p.update(1 / 60, idle, 0, false);
  game.comboSide = 1;
  game.combo.onAttack = () => ({ fast: 1 });
  game.armSnow = () => {};
  assert.ok(castArtBasic(game) > 0);
  assert.equal(p.facing, game.aimAngle);
  for (let i = 0; i < 8; i++) p.update(1 / 60, idle, game.aimAngle, false);
  assert.ok(Math.abs(p.rig.root.rotation.y - game.aimAngle) < 0.05);
});

test("边走边挥招仍交替迈步，顶住障碍后停步", () => {
  const game = heroScene();
  const p = game.player;
  const height = foot => foot.getWorldPosition(new Vector3()).y;
  const standing = height(p.rig.footR);
  game.comboSide = 1;
  game.combo.onAttack = () => ({ fast: 1 });
  game.armSnow = () => {};
  assert.ok(castArtBasic(game) > 0);
  const heights = [];
  const step = () => p.update(1 / 60, p.dir, p.facing, true);
  for (let frame = 0; frame < 36; frame++) {
    if (frame > 0 && frame % 14 === 0) castArtBasic(game);
    step();
    heights.push(height(p.rig.footR) - height(p.rig.footL));
  }
  assert.equal(p.anim, "slash");
  assert.ok(Math.max(...heights) > 0.1 && Math.min(...heights) < -0.1);
  const wall = p.pos.clone();
  game.scenes.collision.resolve = pos => pos.copy(wall);
  for (let frame = 0; frame < 60; frame++) step();
  for (const foot of [p.rig.footL, p.rig.footR]) assert.ok(Math.abs(height(foot) - standing) < 0.001);
});

test("套路普攻连挥左右交替，命中帧早于收招，收势后恢复站姿", t => {
  const before = gameStore.getState();
  t.after(() => gameStore.setState(before));
  for (const id of ["greatsword", "odachi", "sword", "katana"]) {
    const item = makeItem(id, 1, 1);
    item.affixes = [];
    equipItem(0, item);
    bindArt(ENTRY_ART_ID);
    const game = heroScene();
    Object.assign(game, { weaponId: id, comboSide: 1, comboIdx: 0, aimAngle: 0, leftDown: false, armSnow() {} });
    game.combo.onAttack = () => ({ fast: 1 });
    const p = game.player, idle = new Vector3();
    const tick = () => p.update(1 / 60, idle, 0, false);
    const tip = () => p.weapon.tip.getWorldPosition(new Vector3());
    for (const side of [1, -1]) {
      assert.ok(castArtBasic(game) > 0, id);
      assert.equal(p.animSide, side, id);
      assert.equal(p.anim, "slash", id);
      const hit = Math.ceil(game.tasks.at(-1).delay * 60);
      assert.ok(hit >= 3 && hit <= 7, `${id} 命中帧 ${hit}`);
      let sawCut = false;
      for (let i = 0; i < Math.ceil(p.animDur * 60) + 4; i++) {
        tick();
        if (p.cutting) sawCut = true;
      }
      assert.ok(sawCut, `${id} 挥砍期间应出现刀光判定帧`);
      assert.ok(!p.cutting, `${id} 收势应停止拖光`);
      for (let i = 0; i < 14; i++) tick();
      assert.ok(Math.abs(tip().x) < 1.4, `${id} 收势后武器回到身前`);
    }
    game.leftDown = false;
    for (let i = 0; i < 30; i++) tick();
    assert.ok(Math.abs(tip().x) < 0.8 && p.rig.body.position.z === 0, id);
    assert.deepEqual(p.pos, idle);
  }
});

function fighter(kind) {
  return { kind, pos: new Vector3(), stride: strideAt(0, 0), y: 0, yaw: 0,
    state: "chase", speed: 3, timer: 0, flash: 0, boss: kind === "boss" };
}

test("狼扑过目标后落地才回身，下一次起手对准目标", () => {
  const wolf = fighter("wolf");
  wolf.state = "attack";
  wolf.lungeDir = new Vector3(0, 0, 1);
  wolf.yaw = Math.PI;
  assert.equal(modelYaw(wolf, 1 / 60), 0);
  wolf.state = "chase";
  const turn = Math.abs(modelYaw(wolf, 1 / 60));
  assert.ok(turn > 0 && turn < Math.PI / 2);
  wolf.state = "windup";
  assert.equal(modelYaw(wolf, 1 / 60), wolf.yaw);
});

test("同批山贼各自迈步和收招，挥击经过正前方，不改变碰撞位置", () => {
  const rig = createMinionRig("bandit");
  const a = fighter("bandit"), b = fighter("bandit");
  const tick = (e, wind = 0, release = 0) => poseEnemy(rig, e, 0, 1 / 60, wind, release);
  const tip = () => rig.handR.localToWorld(new Vector3(0, 0, 1)).sub(a.pos);
  const steps = [];
  for (let i = 0; i < 32; i++) {
    a.pos.z += a.speed / 60;
    tick(a);
    steps.push(rig.legR.position.y - rig.legL.position.y);
    tick(b);
    assert.equal(rig.legR.position.y + rig.legL.position.y, 0);
  }
  assert.ok(Math.max(...steps) > 0.1 && Math.min(...steps) < -0.1);
  const pos = a.pos.clone();
  a.state = "windup";
  tick(a, 0.65);
  assert.ok(tip().x > 1);
  a.state = "attack";
  tick(a, 1);
  assert.ok(Math.abs(tip().x) < 0.25 && tip().z > 1.5);
  tick(a, 1, 0.36);
  assert.ok(tip().x < -1);
  tick(b);
  assert.equal(Math.abs(rig.body.rotation.y), 0);
  assert.deepEqual(a.pos, pos);
});

test("寨主举刀震地、压肩冲锋，禅师合掌到音波爆发时才展臂", () => {
  const e = fighter("boss");
  const judge = createBoss(), zen = createBoss("zen");
  const tick = (rig, wind, release = 0) => poseEnemy(rig, e, 0, 1 / 60, wind, release);
  const hand = arm => arm.getWorldPosition(new Vector3());
  e.bossMove = "quake";
  tick(judge, 0.67);
  assert.ok(hand(judge.handR).y > 3.6 && hand(judge.handL).y > 3.6);
  tick(judge, 1);
  assert.ok(hand(judge.handR).y < 0.8 && hand(judge.handL).y < 0.8);
  e.bossMove = "charge";
  tick(judge, 0.67);
  assert.ok(judge.body.rotation.x > 0.25 && hand(judge.handL).z > hand(judge.handR).z + 2);
  e.bossVariant = "zen";
  e.bossMove = "sonic";
  const span = () => hand(zen.handR).distanceTo(hand(zen.handL));
  tick(zen, 1, 0.7);
  assert.ok(span() < 0.5);
  tick(zen, 1, 1);
  assert.ok(span() > 3.5);
  e.state = "stun";
  tick(zen, 0);
  assert.ok(hand(zen.handR).y < 1.4 && zen.body.rotation.x > 0.4);
});

test("轻功跃击在空中收腿举剑，落地时下压，随后恢复站姿", () => {
  const game = heroScene();
  const p = game.player;
  Object.assign(game, { weaponId: "sword" });
  bindArt("wudang_taijijian");
  game.aimPoint.set(4, 0, 0);
  assert.equal(castArtSlot(game, 2), true); // 蜻蜓点水
  const tick = () => p.update(1 / 60, new Vector3(), game.aimAngle, false);
  const height = obj => obj.getWorldPosition(new Vector3()).y - p.jumpY;
  const landingTask = game.tasks.find(t => t.delay > 0.3);
  const landing = Math.ceil(landingTask.delay * 60);
  const apex = Math.floor(landing / 2);
  for (let i = 0; i < apex; i++) tick();
  assert.ok(p.jumpY > 3 && height(p.rig.footR) > 0.3);
  assert.ok(height(p.weapon.tip) > height(p.rig.head));
  for (let i = apex; i < landing; i++) tick();
  assert.equal(p.jumpY, 0);
  assert.ok(Math.abs(p.pos.x - 4) < 1e-6, "落在指定落点");
  assert.ok(height(p.weapon.tip) < 0.4 && p.rig.body.position.y < 0.7);
  for (let i = 0; i < 30; i++) tick();
  assert.equal(p.anim, "none");
  assert.ok(p.rig.body.position.y >= 0.88);
});

test("祭坛预警贴合台面、台阶和八角边缘", () => {
  assert.equal(altarHeight(0, 0), 1.07);
  assert.equal(altarHeight(0, 8), 0.18);
  assert.equal(altarHeight(5, 5), 0.42);
  assert.equal(altarHeight(6, 6), 0);
});
