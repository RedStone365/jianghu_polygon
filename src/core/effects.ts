import * as THREE from "three";
import { easeOutCubic, rand, TAU, terrainHeight } from "./mathx";
import { createSilhouette } from "./meshFactory";

/* ---------- 刀光拖尾（Ribbon） ---------- */
export class RibbonTrail {
  mesh: THREE.Mesh;
  private pts: THREE.Vector3[] = [];
  private max: number;
  private width: number;
  private geo: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  mat: THREE.MeshBasicMaterial;
  life = 0;
  color: THREE.Color;

  constructor(scene: THREE.Scene, color: number, width = 0.22, max = 16) {
    this.max = max;
    this.width = width;
    this.color = new THREE.Color(color);
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(max * 2 * 3), 3);
    this.colAttr = new THREE.BufferAttribute(new Float32Array(max * 2 * 3), 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("position", this.posAttr);
    this.geo.setAttribute("color", this.colAttr);
    const idx: number[] = [];
    for (let i = 0; i < max - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    this.geo.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  push(p: THREE.Vector3) {
    this.life = 0.16;
    this.pts.unshift(p.clone());
    if (this.pts.length > this.max) this.pts.pop();
    this.rebuild();
  }

  private rebuild() {
    const n = this.pts.length;
    if (n < 2) return;
    const p = this.posAttr.array as Float32Array;
    const c = this.colAttr.array as Float32Array;
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const cur = this.pts[i];
      dir.subVectors(this.pts[Math.max(0, i - 1)], this.pts[Math.min(i + 1, n - 1)]);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      dir.normalize();
      side.crossVectors(dir, up);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      side.normalize().multiplyScalar(this.width * (1 - i / n));
      const o = i * 6;
      p[o] = cur.x + side.x; p[o + 1] = cur.y + side.y; p[o + 2] = cur.z + side.z;
      p[o + 3] = cur.x - side.x; p[o + 4] = cur.y - side.y; p[o + 5] = cur.z - side.z;
      const f = 1.5 * Math.pow(1 - i / (n - 1), 1.4);
      c[o] = this.color.r * f; c[o + 1] = this.color.g * f; c[o + 2] = this.color.b * f;
      c[o + 3] = this.color.r * f * 0.03; c[o + 4] = this.color.g * f * 0.03; c[o + 5] = this.color.b * f * 0.03;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.geo.setDrawRange(0, (n - 1) * 6);
    this.mesh.visible = true;
  }

  update(dt: number) {
    if (this.life > 0) {
      this.life -= dt;
      if (this.life <= 0) {
        this.life = 0;
        this.pts.length = 0;
        this.mesh.visible = false;
      } else {
        this.mat.opacity = Math.min(1, this.life / 0.12);
      }
    }
  }

  clear() {
    this.pts.length = 0;
    this.life = 0;
    this.mesh.visible = false;
  }
}

/* ---------- 粒子（火花 / 血 / 真气） ---------- */
interface Particle {
  pos: THREE.Vector3; vel: THREE.Vector3; life: number; maxLife: number;
  size: number; color: THREE.Color; gravity: number;
}

/** 同一条细分带：弯成刀弧或涟漪，弧度为零时沿 +Z 拉成直线。 */
const strip = new THREE.PlaneGeometry(1, 1, 64, 1);
export function createStroke(arc = 0, color = 0xffffff) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      arc: { value: arc }, tint: { value: new THREE.Color(color) }, age: { value: 0 },
    },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float arc;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        float a = arc * (uv.x - 0.5);
        if (arc < 0.) {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(uv.x*2.-1., 0., uv.y*2.-1., 1.);
          return;
        }
        float r = mix(arc > 6.28 ? 0.62 : 0.28, 1.0, uv.y);
        vec3 p = arc == 0.0 ? vec3(uv.y - 0.5, 0., uv.x)
                            : vec3(sin(a) * r, 0., cos(a) * r);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
      }
    `,
    fragmentShader: `
      uniform float arc, age;
      uniform vec3 tint;
      varying vec2 vUv;
      float stroke(float d, float w) {
        return 1. - smoothstep(w, w + max(fwidth(d), 0.002), abs(d));
      }
      void main() {
        // 以极坐标画崩裂和莲纹，两者共用现有笔触池与淡出时钟。
        if (arc < 0.) {
          vec2 p = vUv * 2. - 1.;
          float a = atan(p.y, p.x);
          float r = length(p);
          if (r > 1.) discard;
          float mask = 1. - smoothstep(.74,1.,r);
          if (arc < -1.5) {
            float sector = (a + 3.141593) * 1.909859;
            float id = floor(sector);
            float k = r * 12.;
            float zigzag = mix(sin(floor(k)*32.4+id*5.),sin((floor(k)+1.)*32.4+id*5.),fract(k));
            float x = (fract(sector) - .5) * r + (.064 * zigzag + .055 * sin(14.*r + id)) * min(1.,r*5.);
            float vein = min(abs(x),abs(x + .035 - abs(fract(r*2.5+id*.37)-.5)*.22)*1.8);
            float w = .028 * (1. - r);
            float hot = stroke(vein, w*.5) * (1. - smoothstep(.18,.75,age));
            float cut = stroke(vein,w*1.65);
            gl_FragColor = vec4(mix(vec3(.032,.016,.028),tint*3.4,hot), cut*mask*(1.-age*age));
          } else {
            float petal = abs(cos(a*4. - age*1.45));
            float line = stroke(r - .57 - .25*petal,.007) + stroke(r - .29 - .5*petal,.005);
            line += stroke(r - .9,.009) + stroke(r - .85,.003)*step(.12,cos(a*40.+age*3.));
            float mist = exp(-abs(r-.64)*7.)*.3;
            gl_FragColor = vec4(tint*(1.6+line) + .3*line, min(1.,line+mist)*(1.-age*age));
          }
          return;
        }
        float u = vUv.x;
        float v = vUv.y;
        float taper = sin(3.141593 * u);
        float phase = 6.283185 * (u - age * 0.21);
        float core, wash, thread, fade;
        if (arc > 6.28) {
          // 整圈保留清晰外沿，内圈断续旋开。
          float d = v - 0.9;
          core = stroke(d, 0.019);
          wash = exp(-abs(d) * 7.) * 0.68;
          thread = stroke(v - 0.56 - 0.09 * sin(phase * 3.), 0.011)
                   * smoothstep(-0.45, 0.7, cos(phase * 6.));
          fade = 1. - age;
        } else {
          // 两端收锋，亮刃内侧留一层有色笔触和游丝。
          float w = taper * (1. - age * 0.7);
          float d = arc == 0. ? abs(v - 0.5) : v - 0.94 + 0.075 * w;
          core = stroke(d, w * 0.026);
          wash = exp(-abs(d) * (d > 0. && arc != 0. ? 42. : 6.) / (w + 0.03));
          float offset = arc == 0. ? -0.23 : 0.26;
          thread = stroke(d + offset * w * (1. + 0.2 * sin(phase * 2.)), 0.009 * w)
                   + stroke(d - 0.087 * w, 0.005) * smoothstep(-0.5, 0.5, sin(phase * 5.));
          fade = smoothstep(0., 0.22, taper) * (1. - age * age);
        }
        float light = core + 0.55 * thread;
        float gleam = arc > 6.28 ? 0.32 : 1.1;
        vec3 rgb = tint * (0.65 + wash * 0.55 + light) + gleam * light * light;
        // 弧内沿留一带断墨，不把整片攻击范围涂白。
        float ink = 0.;
        if (arc > .5 && arc < 6.28) {
          float grain = sin(v*193. + 12.*sin(phase) + 2.*sin(36.*u));
          ink = .64*stroke(v-.69+.08*taper+.035*grain,.062*taper)*smoothstep(-.86,.32,grain);
        }
        gl_FragColor = vec4(mix(rgb, vec3(.02,.05,.09), ink), min(1.,light + wash*.86 + ink) * fade);
      }
    `,
  });
  const mesh = new THREE.Mesh(strip, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

interface Stroke {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  time: number; duration: number; from: number; to: number;
}

export class Effects {
  ribbons: RibbonTrail[] = [];
  private sparks: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private strokes: Stroke[] = [];
  private images: { mesh: THREE.Mesh; life: number; max: number }[] = [];
  private imgPool: THREE.Mesh[] = [];
  private dummy = new THREE.Object3D();
  private direction = new THREE.Vector3();

  constructor(private scene: THREE.Scene) {
    const geo = new THREE.OctahedronGeometry(0.09);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.sparks = new THREE.InstancedMesh(geo, mat, 480);
    this.sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparks.frustumCulled = false;
    this.sparks.count = 0;
    scene.add(this.sparks);

    for (let i = 0; i < 24; i++) {
      const mesh = createStroke();
      mesh.visible = false;
      scene.add(mesh);
      this.strokes.push({ mesh, time: 0, duration: 0, from: 0, to: 0 });
    }

    const sil = createSilhouette();
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(sil, new THREE.MeshBasicMaterial({
        color: 0x2b2b2b, transparent: true, opacity: 0, depthWrite: false,
      }));
      m.visible = false;
      scene.add(m);
      this.imgPool.push(m);
    }
  }

  trail(color: number, width = 0.24) {
    const t = new RibbonTrail(this.scene, color, width);
    this.ribbons.push(t);
    return t;
  }

  spark(pos: THREE.Vector3, count: number, color: number, speed = 6, upBias = 0.6, size = 1, gravity = 18) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.sparks.instanceMatrix.count) this.particles.shift();
      const a = rand(0, TAU);
      const s = speed * rand(0.35, 1.2);
      const life = rand(0.22, 0.55);
      this.particles.push({
        pos: pos.clone().add(new THREE.Vector3(rand(-0.1, 0.1), rand(-0.1, 0.3), rand(-0.1, 0.1))),
        vel: new THREE.Vector3(Math.cos(a) * s, rand(0.3, 1) * speed * upBias, Math.sin(a) * s),
        life, maxLife: life, size, color: new THREE.Color(color).multiplyScalar(2.1), gravity,
      });
    }
  }

  private stroke(pos: THREE.Vector3, angle: number, arc: number, color: number, duration: number,
                 from: number, to: number, height: number, delay = 0) {
    const slot = this.strokes.find(s => !s.mesh.visible);
    if (!slot) return;
    const { mesh } = slot;
    slot.time = -delay;
    slot.duration = duration;
    slot.from = from;
    slot.to = to;
    mesh.position.set(pos.x, pos.y + height, pos.z);
    mesh.rotation.set(0, angle, 0, "YXZ");
    mesh.renderOrder = arc < 0 ? 0 : 3;
    mesh.scale.set(from, 1, arc === 0 ? to : from);
    mesh.material.uniforms.arc.value = arc;
    mesh.material.uniforms.tint.value.set(color);
    mesh.material.uniforms.age.value = delay ? 1 : 0;
    mesh.visible = true;
    return mesh;
  }

  ring(pos: THREE.Vector3, from: number, to: number, color: number, life = 0.55, delay = 0, y = 0.12) {
    this.stroke(pos, 0, TAU, color, life, from, to, y, delay);
  }

  sweep(pos: THREE.Vector3, angle: number, radius: number, arc: number, color: number, dur = 0.28, tilt = 0) {
    if (arc < 0.5) {
      this.stroke(pos, angle, 0, color, dur, arc * radius, radius, 1.1);
    } else {
      const mesh = this.stroke(pos, angle, arc, color, dur, radius * 0.9, radius, 1.1);
      if (mesh) mesh.rotation.z = tilt;
    }
  }

  slashLine(a: THREE.Vector3, b: THREE.Vector3, color = 0xff6a4a, life = 0.42) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const mesh = this.stroke(a, Math.atan2(dx, dz), 0, color, life, 1.25, a.distanceTo(b), 1);
    if (mesh) mesh.rotation.x = Math.atan2(a.y - b.y, Math.hypot(dx, dz));
  }

  seal(pos: THREE.Vector3, radius: number, color: number, life = 0.72) {
    this.stroke(pos, 0, -1, color, life, radius * 0.58, radius, 0.128);
  }

  fracture(pos: THREE.Vector3, radius: number, color: number) {
    this.stroke(pos, 0, -2, color, 0.82, radius * 0.52, radius, 0.118);
  }

  /** 切痕穿过命中点，不受角色转身影响。 */
  cross(pos: THREE.Vector3, yaw: number, color: number, size = 1.35) {
    for (const s of [-1, 1]) {
      const a = yaw + s * 0.65;
      const d = this.direction.set(Math.sin(a) * size, s * 0.57, Math.cos(a) * size);
      this.slashLine(pos.clone().sub(d), pos.clone().add(d), color, 0.31);
    }
  }

  afterimage(pos: THREE.Vector3, rotY: number, color = 0x2b2b2b, life = 0.45) {
    const m = this.imgPool.find((x) => !x.visible);
    if (!m) return;
    m.position.copy(pos);
    m.rotation.set(0, rotY, 0);
    m.scale.setScalar(1.16);
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    mat.opacity = 0.45;
    m.visible = true;
    this.images.push({ mesh: m, life, max: life });
  }

  update(dt: number) {
    // 粒子
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      const gy = terrainHeight(p.pos.x, p.pos.z);
      if (p.pos.y < gy + 0.04) {
        p.pos.y = gy + 0.04;
        p.vel.y *= -0.35;
        p.vel.x *= 0.7;
        p.vel.z *= 0.7;
      }

      const k = p.life / p.maxLife;
      this.dummy.position.copy(p.pos);
      this.direction.copy(p.vel).normalize();
      this.dummy.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.direction);
      const size = p.size * Math.sqrt(k);
      this.dummy.scale.set(0.55 * size, (0.8 + 0.36 * p.vel.length()) * size, 0.55 * size);
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(n, this.dummy.matrix);
      this.sparks.setColorAt(n, p.color);
      n++;
    }
    this.sparks.count = n;
    if (n > 0) {
      this.sparks.instanceMatrix.clearUpdateRanges();
      this.sparks.instanceMatrix.addUpdateRange(0, n * 16);
      this.sparks.instanceMatrix.needsUpdate = true;
      const colors = this.sparks.instanceColor!;
      colors.clearUpdateRanges();
      colors.addUpdateRange(0, n * 3);
      colors.needsUpdate = true;
    }

    for (const s of this.strokes) {
      const m = s.mesh;
      if (!m.visible) continue;
      s.time += dt;
      if (s.time < 0) continue;
      if (s.time >= s.duration) { m.visible = false; continue; }
      const t = s.time / s.duration;
      m.material.uniforms.age.value = t;
      if (m.material.uniforms.arc.value === 0) {
        m.scale.x = s.from * (1 - t * 0.65);
      } else {
        const spread = m.material.uniforms.arc.value === -2 ? Math.min(1, t * 4) : t;
        const r = s.from + (s.to - s.from) * easeOutCubic(spread);
        m.scale.set(r, 1, r);
      }
    }

    // 残影
    for (let i = this.images.length - 1; i >= 0; i--) {
      const im = this.images[i];
      im.life -= dt;
      const mat = im.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, im.life / im.max) * 0.46;
      if (im.life <= 0) { im.mesh.visible = false; this.images.splice(i, 1); }
    }

    for (const r of this.ribbons) r.update(dt);
  }

  clear() {
    this.particles.length = 0;
    this.sparks.count = 0;
    for (const s of this.strokes) s.mesh.visible = false;
    this.images.forEach((i) => { i.mesh.visible = false; });
    this.images.length = 0;
    this.ribbons.forEach((r) => r.clear());
  }
}
