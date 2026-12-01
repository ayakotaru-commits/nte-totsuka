// 小田原城 天守 (神奈川県小田原市城内。地図の外のランドマーク。設定 data/rail_ext_config.json の landmarks → landmark.js の LOOKS)。
// 座標は本体の向き: +z = 正面 (駅の方 = 北東)、+x = 左、原点 = 天守の中心の地面、y = 地面からの高さ。
// 形は資料 (全高 27.2 m = 石垣を含む。昭和 35 年 (1960) の外観復元。三重四階・白漆喰の壁と黒い腰板・灰緑の銅瓦・最上階の廻縁と高欄・金の鯱) から。
// 寸法 (石垣 7.4 m、各層の幅) は写真の比から読んだ推定 (±1 m。#未確認)。写真は貼らず、保存もしない。
// 付属: 天守台 (石垣。反りのある石積み) と付櫓、本丸広場 (砂利)、常盤木門・銅門 (櫓門)、馬出門 (高麗門)、住吉橋 (朱塗り)、松と桜。
//   4 つの門と橋は設定 extras (本体の座標 s, t と地面の差 dy) の位置。位置は地図から読んだ概算 (道筋が通り抜ける所に合わせた。未確認)。
import * as THREE from 'three';
import { canvasTexture } from './util.js';

const C = (h) => new THREE.Color(h);
const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });

const BASE_H = 7.4;   // 天守台の石垣の高さ
const TIERS = [
  { w: 14.4, d: 12.4, y0: BASE_H, y1: 11.6 },
  { w: 11.4, d: 9.6, y0: 13.2, y1: 16.4 },
  { w: 8.6, d: 7.0, y0: 18.0, y1: 21.0 },
];
const RIDGE_Y = 25.4, TOP_Y = 27.2;

// 上下に長方形の断面を持つ四角すい台 (石垣・屋根の斜面)。uvScale > 0 なら側面に石積みの UV (1 周期 = uvScale m)
function frustum(w0, d0, w1, d1, y0, y1, mat, { cx1 = 0, cz1 = 0, uv = 0 } = {}) {
  const a = [[-w0 / 2, y0, -d0 / 2], [w0 / 2, y0, -d0 / 2], [w0 / 2, y0, d0 / 2], [-w0 / 2, y0, d0 / 2]];
  const b = [[cx1 - w1 / 2, y1, cz1 - d1 / 2], [cx1 + w1 / 2, y1, cz1 - d1 / 2], [cx1 + w1 / 2, y1, cz1 + d1 / 2], [cx1 - w1 / 2, y1, cz1 + d1 / 2]];
  const pos = [], uvs = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const q = [a[i], a[j], b[j], b[i]];
    pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    const len = Math.hypot(q[1][0] - q[0][0], q[1][2] - q[0][2]) / (uv || 1), hh = (y1 - y0) / (uv || 1);
    uvs.push(0, 0, len, 0, len, hh, 0, 0, len, hh, 0, hh);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true;
  return m;
}
// 入母屋の屋根 (棟は x 方向。底 W×D、棟の長さ rl、高さ h)
function hip(W, D, rl, y0, h, mat) {
  return frustum(W, D, rl, 0.12, y0, y0 + h, mat);
}
// 前に向く千鳥破風 (三角の妻と 2 枚の斜面)。cx, 軒の高さ yb、前の端 zf、幅 w、高さ h、奥行き dep
function gable(cx, yb, zf, w, h, dep, wallM, roofM) {
  const g = new THREE.Group();
  const front = new THREE.BufferGeometry();
  front.setAttribute('position', new THREE.Float32BufferAttribute([cx - w / 2, yb, zf, cx + w / 2, yb, zf, cx, yb + h, zf], 3));
  front.computeVertexNormals();
  g.add(new THREE.Mesh(front, wallM));
  const sl = new THREE.BufferGeometry();
  const L = [cx - w / 2, yb, zf], R = [cx + w / 2, yb, zf], T = [cx, yb + h, zf], L2 = [cx - w / 2 * 0.2, yb, zf - dep], R2 = [cx + w / 2 * 0.2, yb, zf - dep], T2 = [cx, yb + h * 0.55, zf - dep];
  sl.setAttribute('position', new THREE.Float32BufferAttribute([...L, ...T, ...T2, ...L, ...T2, ...L2, ...R, ...R2, ...T2, ...R, ...T2, ...T], 3));
  sl.computeVertexNormals();
  const m = new THREE.Mesh(sl, roofM); m.castShadow = true; g.add(m);
  return g;
}

export function odawaraCastle(world, lm) {
  const g = new THREE.Group();
  const stoneTex = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#8b8579'; c.fillRect(0, 0, 256, 256);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let row = 0; row < 8; row++) {
      let x = -rnd() * 30; const y = row * 32;
      while (x < 256) {
        const w = 30 + rnd() * 34, sh = 108 + Math.floor(rnd() * 44);
        c.fillStyle = `rgb(${sh},${sh - 4},${sh - 14})`; c.fillRect(x + 1.5, y + 1.5, w - 3, 29);
        x += w;
      }
    }
  });
  stoneTex.wrapS = stoneTex.wrapT = THREE.RepeatWrapping;
  const stone = M('#ffffff', { map: stoneTex, roughness: 0.95 });
  const white = M('#f0ede4', { roughness: 0.9 }), black = M('#2a2522', { roughness: 0.8 });
  const tile = M('#5f6e67', { roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide }), tileD = M('#47524d', { roughness: 0.6, metalness: 0.2 });
  const gold = M('#cfa72b', { roughness: 0.35, metalness: 0.6 }), red = M('#a3322a', { roughness: 0.7 });
  const win = M('#2b2d30', { roughness: 0.4 }), wood = M('#5a3b2a', { roughness: 0.8 });
  const add = (o) => { g.add(o); return o; };
  const box = (w, h, d, x, y0, z, mat, grp = g) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y0 + h / 2, z); m.castShadow = true; m.receiveShadow = true; grp.add(m); return m; };

  // ---------- 天守台 (石垣。上へ反る) ----------
  const bw0 = 23.0, bd0 = 20.0, bw1 = 19.4, bd1 = 16.4;
  const mid = frustum(bw0 - 0.8, bd0 - 0.8, bw1 + 0.8, bd1 + 0.8, -3, 3.2, stone, { uv: 3.2 });
  add(mid);
  add(frustum(bw1 + 0.8, bd1 + 0.8, bw1, bd1, 3.2, BASE_H, stone, { uv: 3.2 }));
  box(bw1 + 0.6, 0.35, bd1 + 0.6, 0, BASE_H - 0.1, 0, M('#9a9487'));   // 笠石 (石垣の上の縁)
  box(bw1 - 0.6, 0.2, bd1 - 0.6, 0, BASE_H + 0.2, 0, M('#7d776b'));

  // ---------- 各層の壁と屋根 ----------
  TIERS.forEach((t, i) => {
    const h = t.y1 - t.y0;
    box(t.w, h, t.d, 0, t.y0, 0, white);
    box(t.w + 0.1, 1.2, t.d + 0.1, 0, t.y0, 0, black);   // 腰板
    // 窓 (前と左右に並べる。花頭窓の代わりの暗い長方形)
    const nf = [5, 4, 3][i], wy = t.y0 + h * 0.52, wh = [1.5, 1.3, 1.3][i];
    for (let k = 0; k < nf; k++) {
      const x = (k - (nf - 1) / 2) * (t.w - 2.0) / Math.max(1, nf - 1);
      for (const sz of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.95, wh), win); m.position.set(x, wy, sz * (t.d / 2 + 0.06)); if (sz < 0) m.rotation.y = Math.PI; g.add(m); }
    }
    const ns = [4, 3, 3][i];
    for (let k = 0; k < ns; k++) {
      const z = (k - (ns - 1) / 2) * (t.d - 2.0) / Math.max(1, ns - 1);
      for (const sx of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.95, wh), win); m.position.set(sx * (t.w / 2 + 0.06), wy, z); m.rotation.y = sx * Math.PI / 2; g.add(m); }
    }
    // 屋根
    const o = [1.9, 1.8, 2.4][i];
    if (i < 2) {
      const nx = TIERS[i + 1];
      box(t.w + 2 * o, 0.3, t.d + 2 * o, 0, t.y1 - 0.3, 0, white);   // 軒裏・鼻隠し
      add(frustum(t.w + 2 * o, t.d + 2 * o, nx.w + 0.2, nx.d + 0.2, t.y1, nx.y0 + 0.35, tile));
    } else {
      box(t.w + 2 * o, 0.3, t.d + 2 * o, 0, t.y1 - 0.3, 0, white);
      add(hip(t.w + 2 * o, t.d + 2 * o, 2.6, t.y1, RIDGE_Y - t.y1, tile));
      box(3.2, 0.34, 0.5, 0, RIDGE_Y - 0.05, 0, tileD);   // 棟
    }
  });
  // 千鳥破風 (1・2 層の屋根の前の中ほど)
  add(gable(0, 12.0, 7.4, 5.4, 2.4, 3.0, white, tile));
  add(gable(0, 16.9, 6.1, 4.2, 2.0, 2.6, white, tile));
  // 最上階の廻縁と高欄 (朱)
  const t3 = TIERS[2], rw = t3.w + 1.7, rd = t3.d + 1.7;
  box(rw, 0.25, rd, 0, t3.y0 - 0.12, 0, wood);
  const post = new THREE.BoxGeometry(0.12, 1.0, 0.12);
  const per = [];
  const side = (n, fn) => { for (let k = 0; k <= n; k++) per.push(fn(k / n)); };
  side(10, (u) => [-rw / 2 + u * rw, rd / 2]); side(10, (u) => [-rw / 2 + u * rw, -rd / 2]);
  side(8, (u) => [rw / 2, -rd / 2 + u * rd]); side(8, (u) => [-rw / 2, -rd / 2 + u * rd]);
  per.forEach(([x, z]) => { const m = new THREE.Mesh(post, red); m.position.set(x, t3.y0 + 0.38, z); g.add(m); });
  for (const y of [t3.y0 + 0.28, t3.y0 + 0.82]) {
    box(rw + 0.1, 0.09, 0.1, 0, y, rd / 2, red); box(rw + 0.1, 0.09, 0.1, 0, y, -rd / 2, red);
    box(0.1, 0.09, rd + 0.1, rw / 2, y, 0, red); box(0.1, 0.09, rd + 0.1, -rw / 2, y, 0, red);
  }
  // 鯱 (棟の両端)
  for (const sx of [-1, 1]) {
    const s = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.55, 10), gold); body.position.y = 0.78; s.add(body);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.9, 8), gold); tail.position.set(0, 1.7, -sx * 0.18); tail.rotation.x = sx * 0.5; s.add(tail);
    s.position.set(sx * 1.55, RIDGE_Y - 0.1, 0); s.traverse((o) => { o.castShadow = true; }); g.add(s);
  }
  // 付櫓 (前の左寄りの低い建物。入口)
  const ax = 4.2, az = 11.5;
  box(7.4, 4.4, 5.0, ax, 0, az, white);
  box(7.5, 1.0, 5.1, ax, 0, az, black);
  const tz = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 2.4), win); tz.position.set(ax, 1.4, az + 2.56); g.add(tz);   // 入口
  add(hip(10.0, 7.6, 3.0, 4.4, 1.9, tile)).position.set(ax, 0, az);
  // ---------- 本丸広場 (砂利。前の側) ----------
  // 広場の地面は天守の足元 (gy = 天守の丘の上) より 5.3 m 低い (国土地理院の標高: 広場 15.7 m・天守の丘 21 m。2026-12 に歩いて確認)。同じ高さに置くと宙に浮き、道筋から上れない
  const PLAZA_DY = -5.3;
  const plazaTex = canvasTexture(128, 128, (c) => {
    c.fillStyle = '#b9ad94'; c.fillRect(0, 0, 128, 128);
    let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 700; i++) { const v = 150 + Math.floor(rnd() * 60); c.fillStyle = `rgb(${v},${v - 8},${v - 24})`; c.fillRect(rnd() * 128, rnd() * 128, 2, 2); }
  });
  plazaTex.wrapS = plazaTex.wrapT = THREE.RepeatWrapping; plazaTex.repeat.set(14, 9);
  const plaza = new THREE.Mesh(new THREE.PlaneGeometry(76, 48), M('#ffffff', { map: plazaTex, roughness: 1 }));
  plaza.rotation.x = -Math.PI / 2; plaza.position.set(5, PLAZA_DY + 0.08, 36); plaza.receiveShadow = true; g.add(plaza);
  // 松と桜
  const trees = [[-22, 24, 'p'], [-16, 52, 's'], [-30, 40, 'p'], [30, 56, 's'], [44, 22, 'p'], [-6, 58, 'p'], [24, 18, 's'], [-26, 12, 's']];
  const trunkM = M('#4a3a2a'), pineM = M('#2f5a34', { roughness: 1 }), sakuraM = M('#e7b7c2', { roughness: 1 });
  for (const [tx, tz, k] of trees) {
    const tg = new THREE.Group();
    const h = k === 'p' ? 6.5 : 5.2;
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.36, h, 8), trunkM); tr.position.y = h / 2; tr.castShadow = true; tg.add(tr);
    const leafM = k === 'p' ? pineM : sakuraM;
    [[0, 1.0, 0, 2.6], [1.3, 0.2, 0.5, 1.9], [-1.2, -0.3, -0.4, 1.8]].forEach(([dx, dy, dz, r]) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(r * (k === 'p' ? 0.8 : 1), 10, 8), leafM); s.scale.y = k === 'p' ? 0.55 : 0.8; s.position.set(dx, h + dy, dz); s.castShadow = true; tg.add(s);
    });
    tg.position.set(tx, 0.08, tz); g.add(tg);
  }

  // ---------- 門と橋 (extras。道が下をくぐる / 渡る) ----------
  const ex = lm.extras || {};
  const parts = [];   // 当たり判定用 (本体の座標)
  const yawv = lm.yaw, sn = Math.sin(yawv), cs = Math.cos(yawv);
  const W = (lx, lz) => [lm.x + cs * lx + sn * lz, lm.z - sn * lx + cs * lz];
  const gateGroup = (e) => { const gg = new THREE.Group(); gg.position.set(e.s, e.dy, e.t); gg.rotation.y = e.yaw || 0; g.add(gg); return gg; };
  // 櫓門: 石垣の袖 2 つの上に白い櫓 (2 階建ての屋根)。通る向きが z
  const yaguraGate = (name, e, doorM) => {
    const gg = gateGroup(e), PW = 2.0, PL = 4.4, PH = 3.6;
    for (const sx of [-1, 1]) {
      const px = sx * (PW + 2.6);
      gg.add(frustum(5.2, PL + 0.6, 4.8, PL, 0, PH, stone, { cx1: 0, uv: 2.6 }).translateX(px));
      parts.push({ pts: [px - 2.6, -PL / 2, px + 2.6, PL / 2], e, y0: -3, y1: PH });
    }
    box(PW * 2 + 10.6, 3.4, PL, 0, PH, 0, white, gg);
    box(PW * 2 + 10.7, 0.9, PL + 0.1, 0, PH, 0, black, gg);
    for (const sz of [-1, 1]) for (let k = -2; k <= 2; k++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.1), win); m.position.set(k * 2.4, PH + 2.2, sz * (PL / 2 + 0.06)); if (sz < 0) m.rotation.y = Math.PI; gg.add(m); }
    const door = new THREE.Mesh(new THREE.PlaneGeometry(PW * 2, 3.2), doorM); door.position.set(0, 1.6, PL / 2 - 0.2); gg.add(door);   // 扉 (開いた枠の奥)
    box(PW * 2 + 1.0, 0.3, PL + 0.4, 0, PH - 0.3, 0, black, gg);
    const rf = hip(PW * 2 + 10.6 + 3.6, PL + 3.4, PW * 2 + 5.0, PH + 3.4, 2.2, tile); gg.add(rf);
    parts.push({ pts: [-PW * 2 - 5.3, -PL / 2, PW * 2 + 5.3, PL / 2], e, y0: PH, y1: PH + 5.6, over: true });
  };
  if (ex.tokiwagi) yaguraGate('常盤木門', ex.tokiwagi, M('#2f3a36'));
  if (ex.akagane) yaguraGate('銅門', ex.akagane, M('#6b8a78', { metalness: 0.4, roughness: 0.5 }));
  // 馬出門: 高麗門 (2 本の太い柱と切妻の屋根 + 控え柱)
  if (ex.umadashi) {
    const gg = gateGroup(ex.umadashi), e = ex.umadashi;
    for (const sx of [-1, 1]) {
      box(0.7, 4.6, 0.7, sx * 2.1, 0, 0, wood, gg); box(0.45, 3.4, 0.45, sx * 2.1, 0, -1.9, wood, gg);
      parts.push({ circle: [sx * 2.1, 0, 0.5], e, y0: -1, y1: 4.6 });
    }
    box(5.6, 0.4, 0.5, 0, 4.0, 0, wood, gg);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.6), M('#3a3330')); door.position.set(0, 1.8, 0.4); gg.add(door);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 1.6, 4), tile); roof.scale.set(1, 1, 0.55); roof.rotation.y = Math.PI / 4; roof.position.y = 5.5; roof.castShadow = true; gg.add(roof);
    for (const sx of [-1, 1]) { const w = frustum(3.4, 0.6, 3.0, 0.5, 0, 2.3, white); w.position.set(sx * 5.0, 0, 0); gg.add(w); }   // 袖の塀
  }
  // 住吉橋: 朱塗りの橋 (幅 4 m、長さ BL m。濠をまたぐ)
  const BL = 24.0;   // 濠の幅 (約 20 m) より長くし、岸の落ち込みの手前から渡れるようにする (2026-12。歩いて濠に落ちたため)
  if (ex.sumiyoshi) {
    const gg = gateGroup(ex.sumiyoshi), e = ex.sumiyoshi;
    // 橋の長さ。濠の幅 (約 20 m) より長くし、岸の落ち込みの手前から渡れるようにする (2026-12。歩いて濠に落ちたため)
    box(4.2, 0.35, BL, 0, -0.35, 0, red, gg);
    for (const sx of [-1, 1]) {
      box(0.18, 0.18, BL, sx * 2.0, 0.85, 0, red, gg);
      for (let k = 0; k <= BL / 1.5; k++) box(0.2, 1.2, 0.2, sx * 2.0, -0.2, -BL / 2 + k * 1.5, red, gg);
      box(0.9, 5.0, 12.4, sx * 3.0, -5, 0, stone, gg);   // 橋台の石垣 (濠の壁)
    }
    parts.push({ rail: true, e });
  }

  // ---------- 当たり判定 ----------
  const gy = lm.gy;
  const rect = (cx, cz, w, d) => [W(cx - w / 2, cz - d / 2), W(cx + w / 2, cz - d / 2), W(cx + w / 2, cz + d / 2), W(cx - w / 2, cz + d / 2)];
  const col = { poly: [], line: [], circle: [] };
  col.poly.push([rect(5, 36, 76, 48), gy + PLAZA_DY - 5, gy + PLAZA_DY + 0.1]);          // 本丸広場 (地形の区間が読み込まれる前にワープしても立てる)
  col.poly.push([rect(0, 0, bw0 - 1.0, bd0 - 1.0), gy - 5, gy + BASE_H + 0.2]);   // 天守台 (石垣。足元の広がりで)
  col.poly.push([rect(0, 0, TIERS[0].w + 0.4, TIERS[0].d + 0.4), gy + BASE_H, gy + TOP_Y]);   // 天守本体
  col.poly.push([rect(ax, az, 7.4, 5.0), gy - 5, gy + 7.4]);   // 付櫓
  for (const [tx, tz] of trees) { const [x, z] = W(tx, tz); col.circle.push([x, z, 0.4, gy, gy + 5]); }
  for (const p of parts) {
    const base = gy + p.e.dy;
    const yr = (ya, yb) => [base + ya, base + yb];
    if (p.pts) {
      const gyaw = p.e.yaw || 0, c2 = Math.cos(gyaw), s2 = Math.sin(gyaw);
      const L = (lx, lz) => W(p.e.s + c2 * lx + s2 * lz, p.e.t - s2 * lx + c2 * lz);
      const [x0, z0, x1, z1] = p.pts;
      col.poly.push([[L(x0, z0), L(x1, z0), L(x1, z1), L(x0, z1)], ...yr(p.y0, p.y1)]);
    } else if (p.circle) {
      const gyaw = p.e.yaw || 0, c2 = Math.cos(gyaw), s2 = Math.sin(gyaw);
      const [x, z] = W(p.e.s + c2 * p.circle[0] + s2 * p.circle[1], p.e.t - s2 * p.circle[0] + c2 * p.circle[1]);
      col.circle.push([x, z, p.circle[2], ...yr(p.y0, p.y1)]);
    } else if (p.rail) {
      const gyaw = p.e.yaw || 0, c2 = Math.cos(gyaw), s2 = Math.sin(gyaw);
      const L = (lx, lz) => W(p.e.s + c2 * lx + s2 * lz, p.e.t - s2 * lx + c2 * lz);
      col.poly.push([[L(-2.3, -BL / 2 - 0.2), L(2.3, -BL / 2 - 0.2), L(2.3, BL / 2 + 0.2), L(-2.3, BL / 2 + 0.2)], ...yr(-1.2, 0)]);   // 橋の床 (濠の上を歩ける)
      for (const sx of [-1, 1]) col.poly.push([[L(sx * 2.0 - 0.1, -BL / 2), L(sx * 2.0 + 0.1, -BL / 2), L(sx * 2.0 + 0.1, BL / 2), L(sx * 2.0 - 0.1, BL / 2)], ...yr(0, 1.3)]);   // 欄干
    }
  }
  world.addColliders(col, true);
  g.userData.counts = { colliders: col.poly.length + col.circle.length };
  return g;
}
