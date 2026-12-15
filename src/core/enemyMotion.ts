import type { Enemy } from "./combat";
import { angleLerp, clamp, damp, lerp, smoothstep, TAU } from "./mathx";
import type { EnemyRig } from "./meshFactory";

export function strideAt(x: number, z: number) {
  return { x, z, phase: 0, forward: 0, lateral: 0, yaw: null as number | null };
}

/** 追击时沿短弧转身；起手对准预警，扑跃途中始终沿位移方向。 */
export function modelYaw(e: Enemy, dt: number) {
  const dir = e.state === "attack" && e.lungeDir;
  const target = dir ? Math.atan2(dir.x, dir.z) : e.yaw;
  const prev = e.stride.yaw;
  e.stride.yaw = prev === null || e.state !== "chase" ? target : angleLerp(prev, target, 1 - Math.exp(-15 * dt));
  return e.stride.yaw;
}

/** 同种小怪共用骨架，步相只记在敌人身上，不能从上一只的关节读回。 */
export function poseEnemy(rig: EnemyRig, e: Enemy, ground: number, dt: number, wind: number, release: number) {
  const { root, body, skirt, armR, armL, handR, handL, legR, legL, waist } = rig;
  const { kind, stride } = e;
  const boss = !!e.boss, zen = e.bossVariant === "zen";
  const scale = root.scale.x;
  const dx = e.pos.x - stride.x, dz = e.pos.z - stride.z;
  stride.x = e.pos.x;
  stride.z = e.pos.z;
  const dist = Math.hypot(dx, dz);
  const yaw = modelYaw(e, dt);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const running = e.state === "chase" || !!e.lungeDir;
  const speed = running && dt > 0 && dist > 0 ? Math.min(1, dist / (dt * e.speed)) / dist : 0;
  stride.forward = damp(stride.forward, (dx * sin + dz * cos) * speed, 22, dt);
  stride.lateral = damp(stride.lateral, (dx * cos - dz * sin) * speed, 22, dt);
  if (running) stride.phase = (stride.phase + Math.min(dist, 0.24) * (boss ? 2.2 : 4.7) / scale) % TAU;
  const run = Math.hypot(stride.forward, stride.lateral);
  const beat = Math.cos(stride.phase), step = Math.sin(stride.phase);
  const swing = step * stride.forward;
  const breath = Math.sin(e.timer * 3);
  const stun = e.state === "stun";
  const flinch = Math.sin(Math.PI * e.flash) * (boss || e.elite ? 0.09 : 0.29);
  const air = clamp(e.y * 1.8, 0, 1);
  root.position.set(e.pos.x, ground + e.y, e.pos.z);
  root.rotation.y = yaw;

  let lean = 0.16 * stride.forward - flinch - air * 0.4;
  let twist = -0.17 * swing, roll = -0.13 * stride.lateral;
  let right = -0.42 - 0.46 * swing, left = -0.31 + 0.52 * swing;
  let yawR = 0, yawL = 0, spreadL = -0.19, wristYaw = 0;
  let pitch = (boss ? -0.23 : -0.73) + 0.08 * swing + 0.035 * breath;
  let drop = 0.016 * (1 - breath) + 0.055 * run * beat * beat;
  let plant = 0;

  // 起手的最后一段加速，切到 attack 当帧恰好到达命中姿势，再顺势收回。
  const weight = smoothstep(0, 0.54, wind) * (1 - smoothstep(0.28, 1, release));
  const drive = smoothstep(0.69, 1, wind);
  const finish = smoothstep(0, 0.36, release);
  const mix = (a: number, b: number) => lerp(a, b, weight);
  const move = e.bossMove;
  if (stun) {
    drop += 0.19;
    lean = 0.51 - flinch;
    roll = 0.16 + 0.05 * breath;
    pitch = -0.32;
    right = left = -0.24;
    plant = 0.7;
  } else if (move === "sonic" && wind > 0) {
    // 禅师先合掌，音波的实际爆发晚于预警结束，届时才展臂。
    const open = smoothstep(0.8, 1, release);
    const hold = smoothstep(0, 0.6, wind) * (1 - smoothstep(1.12, 1.65, release));
    left = right = lerp(-0.38, -1.72 - 0.6 * open, hold);
    yawR = hold * (-0.95 + 1.82 * open);
    yawL = -yawR;
    lean = hold * (0.21 - 0.55 * open);
    drop += hold * 0.14 * (1 - open);
    plant = hold;
  } else if (weight > 0) {
    plant = weight;
    if (move === "charge") {
      const launch = smoothstep(0.8, 1, wind);
      lean = mix(lean, 0.32 + 0.37 * launch);
      drop += weight * (0.25 - 0.16 * launch);
      twist = mix(twist, 0.5 - 0.75 * launch);
      right = mix(right, 0.6 - 1.5 * launch);
      left = mix(left, -1.56 + 2.36 * launch);
      pitch = mix(pitch, -0.65);
    } else if (move === "quake" || kind === "bronze" || kind === "judge") {
      lean = mix(lean, -0.29 + 0.93 * drive);
      drop += weight * (0.035 + 0.23 * drive);
      right = mix(right, -2.92 + 2.17 * drive);
      left = mix(left, -2.77 + 2.12 * drive);
      yawR = -0.32 * weight;
      yawL = -yawR;
      pitch = mix(pitch, -1.52 + 1.03 * drive);
    } else if (kind === "archer" || kind === "crossbow" || kind === "taoist") {
      const cast = kind === "taoist";
      twist = mix(twist, cast ? 0.58 - 0.86 * drive : -0.35);
      lean = mix(lean, cast ? -0.1 + 0.46 * drive : -0.14 * finish);
      right = mix(right, cast ? -2.65 + drive : -1.36 - 0.21 * finish);
      left = mix(left, -1.28 + (kind === "crossbow" ? 0.18 : 1.1) * finish);
      spreadL += weight * 0.19;
      yawL = 1.06 * weight;
      yawR = -0.24 * weight;
      wristYaw = cast ? 0 : 0.59 * weight;
      pitch = mix(pitch, cast ? -0.3 : -0.05 - 0.27 * finish);
      drop += 0.09 * weight;
    } else {
      const arc = 1 - drive - 0.82 * finish;
      twist = mix(twist, 0.96 * arc - 0.24);
      lean = mix(lean, -0.15 + 0.48 * drive);
      roll = mix(roll, -0.17 * arc);
      right = mix(right, -1.05 - (zen ? 0.59 : 0.17) * drive);
      left = mix(left, -1.22 + 1.71 * drive);
      yawR = (0.84 * arc - (boss ? 0.27 : 0.16)) * weight;
      yawL = -0.32 * weight;
      spreadL -= 0.31 * weight;
      pitch = mix(pitch, -0.86 + (boss ? 0.69 : 0.49) * drive);
      drop += (0.08 + 0.09 * drive) * weight;
      if (kind === "brigand") {
        left = mix(left, -1.4 + 0.35 * drive);
        yawL = -yawR;
      }
    }
  }

  body.position.y = waist * (1 - drop);
  body.rotation.set(lean, twist, roll);
  skirt.scale.y = 1 - drop;
  skirt.rotation.y = twist * 0.3;
  armR.rotation.set(right, yawR, 0.19);
  armL.rotation.set(left, yawL, spreadL);
  handR.rotation.set(pitch - right, wristYaw, 0, "XYZ");
  handL.rotation.x = pitch - left;

  const strideZ = (boss ? 0.52 : 0.26) * swing + (boss ? 0.3 : 0.13) * plant;
  const strideX = step * stride.lateral * (boss ? 0.3 : 0.135);
  const lift = (boss ? 0.23 : 0.145) * run;
  legR.position.set(strideX, lift * Math.max(0, beat) + 0.16 * air, strideZ);
  legL.position.set(-strideX, lift * Math.max(0, -beat) + 0.08 * air, -strideZ);
}
