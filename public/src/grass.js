// 草地の草: 地面の種類 (cover.json) が「草」「木の下」の所に、近くだけ草の房を生やす (風でゆれる)。
// 地面の色だけだと平らに見えるので、背の低い草を立てて「草が生えている」感じにする。
// キャラの周り R m だけ、1 m の升ごとに決まった位置へ並べる (升の位置は固定。動いても草が踊らない)。
// 8 m 動くたびに並べ直す。縁は shader で背を縮めて消す (ぱっと出ない)。
import * as THREE from 'three';
import { H, coverAt, hasCover } from './terrain.js';
import { LOW_MEM } from './lowmem.js';

const R = LOW_MEM ? 32 : 45;            // 草を生やす範囲 (m)
const PER_M2 = LOW_MEM ? 4 : 5;         // 1 m² あたりの房の数 (草地。近い所の数。遠いほど間引く)
const MAX = LOW_MEM ? 16000 : 30000;
const THIN = 0.6;                       // 遠い草の間引き: 房ごとに「ここまで」の距離が R の (1 - THIN〜1) 倍に散る。近くは間引かない
const REBUILD = 8;                      // 並べ直す距離 (m)

// 房の形: 細長い葉を根元から放射状に何枚も出し、先ほど外へ垂れさせる (柔らかい草の房)。高さ 1。根元は暗く先は明るい
function tuftGeometry() {
  const pos = [], col = [], nor = [], tip = [], idx = [];
  const blades = LOW_MEM ? 8 : 12, segs = 2;
  const rnd = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + rnd(b) * 0.7, dx = Math.cos(a), dz = Math.sin(a), base = pos.length / 3;
    const sc = 0.55 + 0.45 * rnd(b + 20);                 // 葉ごとの高さ
    const lean = 0.12 + 0.4 * rnd(b + 40);                // 先が外へ倒れる量
    const r0 = 0.04 + 0.16 * rnd(b + 60), ra = rnd(b + 80) * Math.PI * 2;   // 根元の位置 (房の中心から離して、葉が根元から別々に出る)
    const rx = Math.cos(ra) * r0, rz = Math.sin(ra) * r0;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, w = 0.032 * (1 - t) + 0.004;    // 葉の半幅 (細く、先は針のように)
      const out = lean * t * t;                      // 外への広がり (先ほど大きく曲がる)
      for (const sg of [-1, 1]) {
        pos.push(rx + dx * out - dz * w * sg, t * sc * (1 - 0.18 * t * lean), rz + dz * out + dx * w * sg);
        const k = 0.45 + 0.6 * t;                         // 根元 0.45 → 先 1.05
        col.push(k, k * (0.97 + 0.08 * t), k * (1 - 0.1 * t));
        nor.push(0, 1, 0);                                // 法線は真上 (地面と同じ明るさになじむ)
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
          attribute float tip, aCut; uniform float uTime; uniform vec2 uCenter;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 ip = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float fd = length(ip.xz - uCenter);
          transformed.y *= 1.0 - smoothstep(aCut - 3.0, aCut, fd);   // 房ごとの「ここまで」の手前で背が低くなって消える (遠くで 1 本ずつ消えるので、境目が見えない)
          // 風: 東寄りの風が波 (突風) になって草原を渡る。倒れる向きは世界の向きで決め、房の向き・大きさを逆に掛けて局所の動きにする
          vec2 wd = normalize(vec2(1.0, 0.45));
          float along = dot(ip.xz, wd);
          float gust = 0.5 + 0.5 * sin(along * 0.11 - uTime * 1.5) * (0.6 + 0.4 * sin(along * 0.037 - uTime * 0.5));
          float ph = ip.x * 1.7 + ip.z * 2.3;
          float flutter = sin(uTime * 4.0 + ph) * 0.03 + sin(uTime * 6.5 + ph * 1.9) * 0.015;
          float bend = (0.07 + 0.3 * gust) * tip * tip;                      // 先端の倒れ (m)
          vec3 wdis = vec3(wd.x * bend + flutter * tip, -0.25 * bend * tip, wd.y * bend + flutter * tip * 0.6);
          transformed += inverse(mat3(instanceMatrix)) * wdis;`);
    };
    const geo = tuftGeometry();
    this.cut = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
    this.cut.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aCut', this.cut);
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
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
    // 近い順に並べる (上限に当たっても、切れるのは遠い所。列の順に並べると片側の草が丸ごと無くなる)
    const cand = [];
    for (let gz = z0; gz < z1; gz++) for (let gx = x0; gx < x1; gx++) {
      for (let m = 0; m < n; m++) {
        const x = gx + hash(gx, gz, 1 + m * 4), z = gz + hash(gx, gz, 2 + m * 4);
        const d = Math.hypot(x - px, z - pz);
        const cut = R * (1 - THIN * hash(gx, gz, 9 + m * 4));      // この房が消える距離
        if (d > cut + REBUILD) continue;
        cand.push({ gx, gz, m, x, z, d, cut });
      }
    }
    cand.sort((a, b) => a.d - b.d);
    let k = 0;
    for (const { gx, gz, m, x, z, cut } of cand) {
      if (k >= MAX) break;
      {
        const cov = coverAt(x, z);
        if (cov !== 'grass' && cov !== 'woodfloor') continue;
        // 木の下は疎に (葉の影で草は薄い)
        if (cov === 'woodfloor' && hash(gx, gz, 3 + m * 4) > 0.45) continue;
        // 草の升の外れ (道・建物との境) に出ないよう、周りの升も草・木の下のときだけ
        let ok = true;
        for (const [dx, dz] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) { const c2 = coverAt(x + dx, z + dz); if (c2 !== 'grass' && c2 !== 'woodfloor') { ok = false; break; } }
        if (!ok || world.insideAny(x, z)) continue;
        const h = 0.5 + hash(gx, gz, 4 + m * 4) * 0.5;            // 高さ 0.5〜1.0 m
        const w = 1.0 + hash(gx, gz, 5 + m * 4) * 0.6;            // 房の広がり
        _q.setFromAxisAngle(_up, hash(gx, gz, 6 + m * 4) * Math.PI * 2);
        _p.set(x, H(x, z) - 0.02, z); _s.set(w, h, w);
        _m.compose(_p, _q, _s); mesh.setMatrixAt(k, _m);
        const v = hash(gx, gz, 7 + m * 4);                         // 色: 地面の草色を中心に黄緑〜濃い緑
        _c.setRGB(0.15 + v * 0.10, 0.30 + v * 0.13, 0.11 + v * 0.05);
        mesh.setColorAt(k, _c);
        this.cut.array[k] = cut;
        k++;
      }
    }
    mesh.count = k;
    this.cut.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  }
}
