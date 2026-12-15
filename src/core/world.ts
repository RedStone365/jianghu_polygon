import * as THREE from "three";
import { rand, TAU } from "./mathx";

/** 竹林风场：给标准材质注入顶点摆动（GPU 端，零 CPU 开销） */
export function applyWind(mat: THREE.MeshStandardMaterial, uniforms: { uTime: { value: number } }, strength = 1) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = "uniform float uTime;\n" + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float phase = instanceMatrix[3].x * 0.55 + instanceMatrix[3].z * 0.83;
      #else
        float phase = 0.0;
      #endif
      float h = max(transformed.y, 0.0);
      float breath = sin(uTime * 1.15 + phase) * 0.055 + sin(uTime * 2.7 + phase * 1.9) * 0.018;
      transformed.x += breath * h * h * 0.055 * ${strength.toFixed(2)};
      transformed.z += breath * 0.7 * h * h * 0.05 * ${strength.toFixed(2)};
      `
    );
  };
  mat.customProgramCacheKey = () => "wind" + strength;
}

/** 全局环境：天空、雾、光照、飘叶（场景资产由 SceneManager 负责） */
export class Environment {
  scene: THREE.Scene;
  time = 0;
  private leafMesh!: THREE.InstancedMesh;
  private leafData: { p: THREE.Vector3; r: THREE.Euler; s: number; spin: number }[] = [];
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.buildSky();
    this.buildLights();
    this.buildFallingLeaves();
  }

  private buildSky() {
    const geo = new THREE.SphereGeometry(320, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        cTop: { value: new THREE.Color(0xb3c6c4) },
        cMid: { value: new THREE.Color(0xe8e5d6) },
        cBot: { value: new THREE.Color(0xf6edda) },
        cSun: { value: new THREE.Color(0xffcf94) },
      },
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vPos;
        uniform vec3 cTop, cMid, cBot, cSun;
        void main() {
          vec3 n = normalize(vPos);
          float h = clamp(n.y * 1.15 + 0.08, 0.0, 1.0);
          vec3 col = mix(cBot, cMid, smoothstep(0.0, 0.42, h));
          col = mix(col, cTop, smoothstep(0.4, 1.0, h));
          vec3 sunDir = normalize(vec3(0.62, 0.4, 0.55));
          float sun = pow(max(dot(n, sunDir), 0.0), 12.0);
          col += cSun * sun * 0.6;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    this.scene.add(sky);
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xc7e6ff, 0x849187, 1.28));

    const sun = new THREE.DirectionalLight(0xffebc8, 2.35);
    sun.position.set(60, 88, 46);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -96;
    sun.shadow.camera.right = 96;
    sun.shadow.camera.top = 96;
    sun.shadow.camera.bottom = -96;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 280;
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x99ceff, 0.86);
    fill.position.set(-26, 18, -30);
    this.scene.add(fill);

    this.scene.add(new THREE.AmbientLight(0x6d7a70, 0.35));
  }

  private buildFallingLeaves() {
    const geo = new THREE.PlaneGeometry(0.11, 0.22);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x7d915f, side: THREE.DoubleSide, transparent: true, opacity: 0.95, flatShading: true,
    });
    const COUNT = 120;
    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.leafMesh = mesh;
    for (let i = 0; i < COUNT; i++) {
      this.leafData.push({
        p: new THREE.Vector3(rand(-44, 44), rand(1, 16), rand(-44, 44)),
        r: new THREE.Euler(rand(0, TAU), rand(0, TAU), rand(0, TAU)),
        s: rand(0.6, 1.5),
        spin: rand(-1.6, 1.6),
      });
    }
  }

  update(dt: number) {
    this.time += dt;
    const d = this.dummy;
    for (let i = 0; i < this.leafData.length; i++) {
      const L = this.leafData[i];
      L.p.y -= dt * (0.5 + L.s * 0.4);
      L.p.x += Math.sin(this.time * 0.9 + i) * dt * 0.7;
      L.p.z += Math.cos(this.time * 0.7 + i * 0.6) * dt * 0.5;
      L.r.z += L.spin * dt;
      L.r.x += L.spin * 0.6 * dt;
      if (L.p.y < 0.1) L.p.set(rand(-44, 44), rand(10, 18), rand(-44, 44));
      d.position.copy(L.p);
      d.rotation.copy(L.r);
      d.scale.setScalar(L.s);
      d.updateMatrix();
      this.leafMesh.setMatrixAt(i, d.matrix);
    }
    this.leafMesh.instanceMatrix.needsUpdate = true;
  }
}

/**
 * 低矮植被风场：草叶以自身高度为权重摆动（与竹林的高幅摆动不同）
 * strength 建议 0.28~0.45
 */
export function applyWindSoft(
  mat: THREE.MeshStandardMaterial, uniforms: { uTime: { value: number } }, strength = 0.35
) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = "uniform float uTime;\n" + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float gph = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
      #else
        float gph = 0.0;
      #endif
      float gh = max(transformed.y, 0.0);
      float gust = sin(uTime * 1.7 + gph) * 0.65 + sin(uTime * 3.9 + gph * 2.1) * 0.32;
      transformed.x += gust * gh * ${strength.toFixed(3)};
      transformed.z += gust * 0.55 * gh * ${strength.toFixed(3)};
      transformed.y -= abs(gust) * gh * ${(strength * 0.12).toFixed(3)};
      `
    );
  };
  mat.customProgramCacheKey = () => "windsoft" + strength;
}
