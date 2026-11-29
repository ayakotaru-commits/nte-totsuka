// スラッシュエフェクト: 体のまわりを回る光の弧 (白い芯 + 赤橙の炎のゆらぎ) と、弧に沿って飛ぶ火花。
// 攻撃の演出 (attack.js の FX の 'slash') から character.js が使う。加算合成の板 1 枚ずつ (弧 2 枚: 本体 + 外側の細い残像) と線の火花。
// play(pos, quat, dir) = 体の位置と向きに合わせて 1 回出す。dir = +1: 右後ろ → 左前へ振る (1 撃目)、-1: 左後ろ → 右前 (2 撃目)。update(dt) を毎コマ呼ぶ。
import * as THREE from 'three';

const VERT = `
attribute vec2 aUv;
uniform float uA0, uA1, uRad, uWid;
varying vec2 vUv;
void main() {
  vUv = aUv;
  float ang = mix(uA0, uA1, aUv.x);
  float w = uWid * (0.35 + 0.65 * sin(3.14159 * aUv.x));   // 弧の両端は細く、真ん中が太い
  float rad = uRad + (aUv.y - 0.85) * w;                    // 芯 (v=0.85) が半径 uRad
  vec3 p = vec3(sin(ang) * rad, (aUv.y - 0.5) * w * 0.12, cos(ang) * rad);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const FRAG = `
precision highp float;
uniform float uHead, uFade, uTime, uSeed;
varying vec2 vUv;
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float s = vUv.x, r = vUv.y;
  float behind = uHead - s;                                  // 先頭からどれだけ後ろか
  if (behind < 0.0) discard;
  float tail = smoothstep(0.75, 0.0, behind);                // 後ろへ行くほど薄い
  float headCut = smoothstep(0.0, 0.03, behind);             // 先頭は鋭く
  float core = exp(-pow((r - 0.85) / 0.075, 2.0));           // 白い芯
  float halo = exp(-pow((r - 0.85) / 0.22, 2.0)) * 0.9;    // まわりのぼんやりした光
  // 炎: 芯の内側 (r < 0.85) に、弧に沿って流れる赤橙のゆらぎ
  vec2 q = vec2(s * 7.0 - uTime * 5.0, r * 5.0);
  float fl = vn(q) * 0.6 + vn(q * 2.1 + 3.0) * 0.4;
  fl = smoothstep(0.25, 0.7, fl) * smoothstep(0.0, 0.5, r) * smoothstep(0.92, 0.7, r);
  float body = smoothstep(0.1, 0.55, r) * smoothstep(1.0, 0.86, r); // 帯の内側の厚み
  vec3 white = vec3(1.0, 0.97, 0.9), hot = vec3(1.0, 0.45, 0.12), dark = vec3(0.9, 0.1, 0.03);
  vec3 col = white * core * 4.0 + hot * (halo + fl * 1.8) + dark * fl * body * 1.4;
  float a = (core * 1.8 + halo + fl * 1.5 * body) * tail * headCut * uFade;
  float env = tail * headCut * uFade * smoothstep(0.0, 0.3, r) * smoothstep(1.0, 0.82, r);
  gl_FragColor = vec4(col * a, clamp(env * 0.7, 0.0, 1.0));   // 色は足し、背景は env だけ暗くする (明るい昼の空でも見えるように)
}`;

const ARC_SEG = 72;
function makeArc(parent) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= ARC_SEG; i++) for (let j = 0; j <= 8; j++) {
    pos.push(0, 0, 0); uv.push(i / ARC_SEG, j / 8);
    if (i < ARC_SEG && j < 8) { const a = i * 9 + j, b = a + 9; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, fog: false, toneMapped: false,
    uniforms: { uA0: { value: 0 }, uA1: { value: 1 }, uRad: { value: 1.7 }, uWid: { value: 1 }, uHead: { value: 0 }, uFade: { value: 0 }, uTime: { value: 0 }, uSeed: { value: 0 } },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false; mesh.frustumCulled = false; parent.add(mesh);
  return { mesh, mat, geo, age: 1, delay: 0, dur: 0.3, life: 0.55 };
}

const SPARK_N = 700;
export function createSlashFx(parent) {
  const arcs = [0, 1, 2, 3, 4, 5, 6].map(() => makeArc(parent)); // 0 = 本体、あとは外側・内側の残像 (使わない枚数は隠す)
  const g = new THREE.BufferGeometry();
  const sp = new Float32Array(SPARK_N * 2 * 3), sc = new Float32Array(SPARK_N * 2 * 3);
  g.setAttribute('position', new THREE.BufferAttribute(sp, 3)); g.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  const sparkMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  const sparks = new THREE.LineSegments(g, sparkMat); sparks.frustumCulled = false; sparks.visible = false; parent.add(sparks);
  const P = Array.from({ length: SPARK_N }, () => ({ age: 1, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0 }));
  let next = 0, pending = null;
  const _q = new THREE.Quaternion(), _t = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _o = new THREE.Vector3();

  // 弧の組み立て: kind 'slash' = 斜めの大振り (1・2 撃目)、'spin' = 体のまわりを 1 周する輪 (3 撃目)
  const SPECS = {
    slash: [
      { rad: 3.2, wid: 5.2, tilt: -0.5, a0: -2.4, a1: 2.5, dur: 0.3, delay: 0, seed: 1 },
      { rad: 4.2, wid: 1.6, tilt: -0.3, a0: -2.2, a1: 2.7, dur: 0.34, delay: 0.03, seed: 7 },
      { rad: 2.2, wid: 2.4, tilt: -0.85, a0: -2.1, a1: 2.3, dur: 0.28, delay: 0.05, seed: 3 },
      { rad: 5.2, wid: 0.7, tilt: -0.15, a0: -1.9, a1: 2.9, dur: 0.38, delay: 0.07, seed: 11 },
      { rad: 3.6, wid: 2.0, tilt: 0.25, a0: -2.0, a1: 2.6, dur: 0.32, delay: 0.1, seed: 5 },
      { rad: 2.8, wid: 3.2, tilt: -0.6, a0: -2.3, a1: 2.4, dur: 0.3, delay: 0.14, seed: 17 },
      { rad: 4.6, wid: 1.0, tilt: -0.7, a0: -2.0, a1: 2.6, dur: 0.34, delay: 0.17, seed: 21 },
    ],
    spin: [
      { rad: 3.0, wid: 5.0, tilt: 0.0, a0: -1.0, a1: 5.4, dur: 0.3, delay: 0, seed: 2 },
      { rad: 4.0, wid: 1.8, tilt: 0.35, a0: -0.6, a1: 5.8, dur: 0.33, delay: 0.03, seed: 5 },
      { rad: 4.0, wid: 1.8, tilt: -0.35, a0: -1.4, a1: 5.0, dur: 0.33, delay: 0.05, seed: 9 },
      { rad: 2.0, wid: 2.6, tilt: 0.0, a0: -1.2, a1: 5.2, dur: 0.28, delay: 0.08, seed: 4 },
      { rad: 5.2, wid: 0.8, tilt: 0.12, a0: -0.8, a1: 5.6, dur: 0.38, delay: 0.1, seed: 13 },
      { rad: 3.4, wid: 2.2, tilt: 0.6, a0: -1.0, a1: 5.4, dur: 0.32, delay: 0.14, seed: 19 },
      { rad: 3.4, wid: 2.2, tilt: -0.6, a0: -1.0, a1: 5.4, dur: 0.32, delay: 0.17, seed: 23 },
    ],
  };
  // 光のかたまり (出だしにぱっと光る大きな丸)
  let flashTex = null;
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, opacity: 0, color: '#ffc27a' }));
  flash.visible = false; flash.frustumCulled = false; parent.add(flash);
  let flashAge = 1;
  function makeFlashTex() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g2 = c.getContext('2d'), gr = g2.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = gr; g2.fillRect(0, 0, 128, 128);
    flashTex = new THREE.CanvasTexture(c); flash.material.map = flashTex;
  }

  // pos = 弧の中心 (胸の高さ)、quat = 体の向き
  function play(pos, quat, dir, kind = 'slash') {
    const specs = SPECS[kind] || SPECS.slash;
    arcs.forEach((A, i) => {
      const S = specs[i];
      if (!S) { A.on = false; A.mesh.visible = false; return; }
      A.mesh.position.copy(pos);
      _q.copy(quat); _t.setFromAxisAngle(_v.set(0, 0, 1), S.tilt * dir); _q.multiply(_t);  // 右上がり (2 撃目は左上がり) に傾ける
      A.mesh.quaternion.copy(_q);
      A.mat.uniforms.uA0.value = S.a0 * dir; A.mat.uniforms.uA1.value = S.a1 * dir;
      A.mat.uniforms.uRad.value = S.rad; A.mat.uniforms.uWid.value = S.wid; A.mat.uniforms.uSeed.value = S.seed;
      A.age = -S.delay; A.dur = S.dur; A.life = S.dur + 0.55; A.mesh.visible = false; A.on = true;
    });
    const S0 = specs[0];
    pending = { pos: pos.clone(), q: arcs[0].mesh.quaternion.clone(), a0: S0.a0 * dir, a1: S0.a1 * dir, rad: S0.rad, t: 0, dir, dur: S0.dur };
    if (!flashTex && typeof document !== 'undefined') makeFlashTex();
    flash.position.copy(pos); flashAge = 0; flash.visible = true;
  }

  const ease = (u) => 1 - Math.pow(1 - u, 2.6);
  function spawnSpark(c, s) {
    const d = P[next]; next = (next + 1) % SPARK_N;
    const ang = c.a0 + (c.a1 - c.a0) * s, rad = c.rad + (Math.random() - 0.5) * 2.4;
    _v.set(Math.sin(ang) * rad, (Math.random() - 0.5) * 0.5, Math.cos(ang) * rad).applyQuaternion(c.q).add(c.pos);
    // 速さ: 弧の進む向き (接線) + 外向き + ランダム
    const sgn = Math.sign(c.a1 - c.a0);
    _w.set(Math.cos(ang) * sgn, 0, -Math.sin(ang) * sgn).multiplyScalar(8 + Math.random() * 14)
      .addScaledVector(_o.set(Math.sin(ang), 0, Math.cos(ang)), 3 + Math.random() * 6);
    _w.y += (Math.random() - 0.3) * 6; _w.applyQuaternion(c.q);
    d.age = 0; d.life = 0.5 + Math.random() * 0.9; d.x = _v.x; d.y = _v.y; d.z = _v.z; d.vx = _w.x; d.vy = _w.y; d.vz = _w.z; d.t = Math.random();
  }

  function update(dt) {
    let any = false;
    for (const A of arcs) {
      if (!A.on) continue;
      A.age += dt;
      if (A.age < 0) { any = true; continue; }
      if (A.age >= A.life) { A.on = false; A.mesh.visible = false; continue; }
      any = true; A.mesh.visible = true;
      const u = A.age / A.dur;
      A.mat.uniforms.uHead.value = ease(Math.min(1, u)) * 1.25;     // 1 を超えて、弧の端まで尾を引き切る
      A.mat.uniforms.uFade.value = 1 - Math.pow(Math.max(0, (A.age - A.dur * 0.7) / (A.life - A.dur * 0.7)), 1.5);
      A.mat.uniforms.uTime.value = A.age;
    }
    if (pending) { // 光の先頭が進む間、先頭の位置から火花を出す
      const c = pending; c.t += dt;
      const u = Math.min(1, c.t / c.dur), s0 = ease(Math.min(1, (c.t - dt) / c.dur)), s1 = ease(u);
      const n = Math.round(60 * dt / 0.016 * 6);
      for (let i = 0; i < n && c.t - dt < c.dur; i++) spawnSpark(c, Math.max(0, Math.min(1, s0 + (s1 - s0) * Math.random())));
      if (c.t > c.dur) pending = null;
    }
    if (flash.visible) { // 0.28 秒で大きく広がって消える
      flashAge += dt; const u = flashAge / 0.4;
      if (u >= 1) flash.visible = false; else { flash.scale.setScalar(7 + 12 * Math.sqrt(u)); flash.material.opacity = 0.9 * (1 - u) * (1 - u); any = true; }
    }
    let live = false;
    for (let i = 0; i < SPARK_N; i++) {
      const d = P[i], o = i * 6;
      if (d.age >= d.life) { sp.fill(0, o, o + 6); sc.fill(0, o, o + 6); continue; }
      d.age += dt; live = true;
      const k = Math.exp(-2.2 * dt); d.vx *= k; d.vz *= k; d.vy = d.vy * k - 4 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      const f = Math.max(0, 1 - d.age / d.life), L = 0.06; // 線の長さ = 速度 × L
      sp[o] = d.x; sp[o + 1] = d.y; sp[o + 2] = d.z;
      sp[o + 3] = d.x - d.vx * L; sp[o + 4] = d.y - d.vy * L; sp[o + 5] = d.z - d.vz * L;
      const b = f * (0.6 + 0.4 * Math.sin(d.age * 50 + d.t * 6)) * 2.4; // きらめく
      sc[o] = b; sc[o + 1] = b * 0.72; sc[o + 2] = b * 0.4;       // 先は明るい黄橙
      sc[o + 3] = b * 0.5; sc[o + 4] = b * 0.18; sc[o + 5] = 0;   // 尾は赤く暗く
    }
    sparks.visible = live; if (live) { g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true; }
    return any || live;
  }

  function dispose() {
    for (const A of arcs) { A.geo.dispose(); A.mat.dispose(); A.mesh.removeFromParent(); }
    g.dispose(); sparkMat.dispose(); flash.material.dispose(); if (flashTex) flashTex.dispose(); flash.removeFromParent(); sparks.removeFromParent();
  }
  return { play, update, dispose };
}
