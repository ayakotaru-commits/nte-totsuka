// 草地の草: 地面の種類 (cover.json) が「草」「木の下」の所に、近くだけ草の房を生やす (風でゆれる)。
// 地面の色だけだと平らに見えるので、背の低い草を立てて「草が生えている」感じにする。
// キャラの周り R m だけ、1 m の升ごとに決まった位置へ並べる (升の位置は固定。動いても草が踊らない)。
// 8 m 動くたびに並べ直す。縁は shader で背を縮めて消す (ぱっと出ない)。
import * as THREE from 'three';
import { H, coverAt, hasCover } from './terrain.js';
import { LOW_MEM } from './lowmem.js';

const R = LOW_MEM ? 20 : 30;            // 草を生やす範囲 (m)
const PER_M2 = LOW_MEM ? 2 : 3;       // 1 m² あたりの房の数 (草地)
const MAX = LOW_MEM ? 5000 : 16000;
const REBUILD = 8;                      // 並べ直す距離 (m)

// 房の形: 先の細い板を 3 枚、60° ずつずらして交差させる。高さ 1。根元は暗く先は明るい (頂点色)
function tuftGeometry() {
  const pos = [], col = [], nor = [], tip = [], idx = [];
  const blades = 5, segs = 3;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI + (b % 2) * 0.4, cx = Math.cos(a), cz = Math.sin(a), base = pos.length / 3;
    const lean = (b % 2 ? 1 : -1) * (0.12 + 0.06 * b), sc = 0.8 + 0.12 * b;   // 先が傾く向きと、板ごとの高さ
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, w = 0.14 * (1 - t * t) + 0.012;       // 板の半幅 (先ほど細い)
      for (const sg of [-1, 1]) {
        pos.push(cx * w * sg - cz * lean * t * t, t * sc, cz * w * sg + cx * lean * t * t);
        const k = 0.4 + 0.6 * t;                         // 根元 0.4 → 先 1.0
        col.push(k, k, k);
        nor.push(0, 1, 0);                               // 法線は真上 (地面と同じ明るさになじむ)
        tip.push(t);
      }
    }
    for (let s = 0; s < segs; s++) { const i = base + s * 2; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1));
  g.setIndex(idx);
  return g;
}

// 升ごとに決まる乱数 (0〜1)
function hash(i, j, k) {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Grass {
  constructor(scene, world) {
    this.world = world; this.cx = 1e9; this.cz = 1e9;
    this.on = hasCover();
    this.u = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector2() }, uR: { value: R } };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      // 板の裏側も表と同じ明るさにする (法線は真上のまま。裏で反転すると真っ暗になる)
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float tip; uniform float uTime, uR; uniform vec2 uCenter;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 ip = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float fd = length(ip.xz - uCenter);
          transformed.y *= 1.0 - smoothstep(uR * 0.72, uR, fd);
          float ph = ip.x * 0.7 + ip.z * 0.9;
          transformed.x += (sin(uTime * 1.6 + ph) * 0.12 + sin(uTime * 3.1 + ph * 1.7) * 0.04) * tip * tip;
          transformed.z += sin(uTime * 1.3 + ph * 1.3) * 0.08 * tip * tip;`);
    };
    this.mesh = new THREE.InstancedMesh(tuftGeometry(), mat, MAX);
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.visible = this.on;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._c = new THREE.Color();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  update(px, pz, time) {
    if (!this.on) return;
    this.u.uTime.value = time; this.u.uCenter.value.set(px, pz);
    if (Math.hypot(px - this.cx, pz - this.cz) < REBUILD) return;
    this.cx = px; this.cz = pz;
    this.rebuild(px, pz);
  }

  rebuild(px, pz) {
    const { mesh, world, _m, _q, _p, _s, _c, _up } = this;
    const reach = R + REBUILD + 1, n = Math.max(1, Math.round(PER_M2));
    const x0 = Math.floor(px - reach), x1 = Math.ceil(px + reach), z0 = Math.floor(pz - reach), z1 = Math.ceil(pz + reach);
    let k = 0;
    for (let gz = z0; gz < z1 && k < MAX; gz++) for (let gx = x0; gx < x1 && k < MAX; gx++) {
      if (hash(gx, gz, 0) > 1) continue;
      for (let m = 0; m < n && k < MAX; m++) {
        const x = gx + hash(gx, gz, 1 + m * 4), z = gz + hash(gx, gz, 2 + m * 4);
        const d = Math.hypot(x - px, z - pz);
        if (d > reach) continue;
        const cov = coverAt(x, z);
        if (cov !== 'grass' && cov !== 'woodfloor') continue;
        // 木の下は疎に (葉の影で草は薄い)
        if (cov === 'woodfloor' && hash(gx, gz, 3 + m * 4) > 0.45) continue;
        // 草の升の外れ (道・建物との境) に出ないよう、周りの升も草・木の下のときだけ
        let ok = true;
        for (const [dx, dz] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) { const c2 = coverAt(x + dx, z + dz); if (c2 !== 'grass' && c2 !== 'woodfloor') { ok = false; break; } }
        if (!ok || world.insideAny(x, z)) continue;
        const h = 0.3 + hash(gx, gz, 4 + m * 4) * 0.4;            // 高さ 0.3〜0.7 m
        const w = 0.9 + hash(gx, gz, 5 + m * 4) * 0.7;            // 房の広がり
        _q.setFromAxisAngle(_up, hash(gx, gz, 6 + m * 4) * Math.PI * 2);
        _p.set(x, H(x, z) - 0.02, z); _s.set(w, h, w);
        _m.compose(_p, _q, _s); mesh.setMatrixAt(k, _m);
        const v = hash(gx, gz, 7 + m * 4);                         // 色: 地面の草色を中心に黄緑〜濃い緑
        _c.setRGB(0.22 + v * 0.12, 0.38 + v * 0.14, 0.14 + v * 0.05);
        mesh.setColorAt(k, _c);
        k++;
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  }
}
