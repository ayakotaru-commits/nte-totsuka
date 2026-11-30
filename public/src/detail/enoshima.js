// 江の島シーキャンドル (江の島展望灯台。藤沢市江の島 江の島サムエル・コッキング苑の中。地図の外のランドマーク。
// 設定 data/rail_ext_config.json の landmarks → landmark.js の LOOKS)。
// 座標は本体の向き: +z = 正面 (島の参道から来た人が見る側。道筋の終わりの方位に合わせた)、+x = 左、原点 = 塔の中心の地面、y = 地面からの高さ。
// 形は Wikimedia Commons の写真 3 枚 (正面・斜め。Enoshima Sea Candle.jpg ほか) から読んだ寸法 (写真の縮尺は
// 「避雷針の先 59.8 m」と「展望フロアの床 海抜 101.56 m → 地面から 41.8 m」で合わせた。±1 m):
//   断面は円。白い塗装の鋼の柱 (16 本・ねじれて上へ開く) と 5 枚の輪 (高さ 7・14・21・28・35 m。手すり付きの床) が、
//   地面の半径 3.9 m → 高さ 42 m で半径 9.4 m の「ろうそく (逆円すい)」を作り、芯に階段と昇降機の筒 (灰色)、らせん階段が見える。
//   上は 展望フロア (ガラスの幕壁 高さ 41.8〜45.9 m) → 白い庇 → 屋根の屋外展望台 (47.1 m、手すり) → 八角形のガラスの灯室 (〜50.6 m)
//   → 小さな円すいの屋根 → 避雷針 (59.8 m)。色: 柱・輪・庇 #f1f3f4 (白)、ガラス 青灰、床・芯 灰。写真は貼らず、保存もしない。
// 付属 (サムエル・コッキング苑): 1 階の円い入口の建物 (ガラス) と庇、まわりの木のテラス (半径 11 m)、石畳の前庭 (半径 16 m)、
//   ベンチ・花壇・街灯・門柱、温室遺構 (位置・大きさは推定。#167)。
import * as THREE from 'three';
import { canvasTexture } from './util.js';

const C = (h) => new THREE.Color(h);
const H_FLOOR = 41.8, H_GLASS = 45.9, H_ROOF = 47.1, H_LANT = 50.6, H_TOP = 59.8;
const DECKS = [7, 14, 21, 28, 35];
// 塔の半径 (柱の線の高さ y での半径 m)。写真から読んだ点を Catmull-Rom でつなぐ
const K = 0.95;   // 点群 (DSM) の外形 (展望フロアの半径 8.9〜9.3 m) に合わせて写真から読んだ半径を縮める
const RK = [[0, 3.9], [7, 4.9], [14, 6.5], [21, 7.6], [28, 8.5], [35, 9.0], [41.8, 9.4]].map(([y, r]) => [y, r * K]);
function R(y) {
  y = Math.max(0, Math.min(H_FLOOR, y));
  let j = 0; while (j < RK.length - 2 && y > RK[j + 1][0]) j++;
  const t = (y - RK[j][0]) / (RK[j + 1][0] - RK[j][0]);
  const p = (m) => RK[Math.max(0, Math.min(RK.length - 1, m))][1];
  const p0 = p(j - 1), p1 = p(j), p2 = p(j + 1), p3 = p(j + 2);
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
const TWIST = 0.30;   // 柱が下から上へ回る角度 (rad)。写真の斜めの柱から

// 小さな部材を 1 つの Mesh にまとめる (tube = 折れ線に沿った角柱)
function Acc() {
  const P = [];
  const tube = (pts, r0, r1, sides = 6) => {
    const rings = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const h = Math.abs(d.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      const u = new THREE.Vector3().crossVectors(d, h).normalize(), v = new THREE.Vector3().crossVectors(d, u).normalize();
      const r = r0 + (r1 - r0) * (i / (pts.length - 1));
      return Array.from({ length: sides }, (_, k) => { const t = (k / sides) * Math.PI * 2, c = Math.cos(t) * r, s = Math.sin(t) * r; return [p[0] + u.x * c + v.x * s, p[1] + u.y * c + v.y * s, p[2] + u.z * c + v.z * s]; });
    });
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sides; k++) {
      const a = rings[i][k], b = rings[i][(k + 1) % sides], c = rings[i + 1][k], d = rings[i + 1][(k + 1) % sides];
      P.push(...a, ...c, ...b, ...b, ...c, ...d);
    }
  };
  const quad = (a, b, c, d) => P.push(...a, ...b, ...c, ...a, ...c, ...d);
  const mesh = (mat, shadow = true) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.castShadow = shadow; m.receiveShadow = true;
    return m;
  };
  return { tube, quad, mesh, n: () => P.length / 3 };
}

export function enoshimaSeaCandle(world, lm) {
  const g = new THREE.Group();
  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
  const white = M('#f1f3f4', { roughness: 0.5, emissive: '#3c3f41' });
  const greyM = M('#8a9096', { roughness: 0.8, side: THREE.DoubleSide, emissive: '#1e2022' });
  const floorM = M('#9ca2a7', { roughness: 0.8, side: THREE.DoubleSide, emissive: '#222' });
  const glass = M('#7ea4b0', { roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.55, side: THREE.DoubleSide, emissive: '#16262c' });
  const glassLamp = M('#ffe2a8', { roughness: 0.2, transparent: true, opacity: 0.75, side: THREE.DoubleSide, emissive: '#ffb860', emissiveIntensity: 0.55 });
  const railM = M('#e6e9ea', { transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  const add = (mesh, shadow = true) => { mesh.castShadow = shadow; mesh.receiveShadow = true; g.add(mesh); return mesh; };
  const lathe = (pts, mat, seg = 56) => add(new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), mat));
  const disc = (r, y, mat, seg = 56) => { const m = new THREE.Mesh(new THREE.CircleGeometry(r, seg), mat); m.rotation.x = -Math.PI / 2; m.position.y = y; return add(m); };
  const box = (w, h, d, x, y, z, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return add(m); };

  // ---------- 柱 (16 本・ねじれて上へ開く) ----------
  const N = 16, cols = Acc();
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, pts = [];
    for (let k = 0; k <= 12; k++) {
      const y = (k / 12) * H_FLOOR, r = R(y), a = a0 + TWIST * (y / H_FLOOR);
      pts.push([Math.sin(a) * r, y, Math.cos(a) * r]);
    }
    cols.tube(pts, 0.30, 0.22, 6);
  }
  g.add(cols.mesh(white));

  // ---------- 輪 (5 枚。床と手すり)、芯、らせん階段 ----------
  const rails = Acc();
  for (const y of DECKS) {
    const r = R(y);
    lathe([[r - 0.3, y - 0.3], [r + 0.55, y - 0.3], [r + 0.55, y + 0.22], [r - 0.3, y + 0.22]], white);
    disc(r - 0.25, y + 0.05, floorM);
    lathe([[r + 0.5, y + 0.22], [r + 0.5, y + 1.15]], railM, 48);
    const ring = []; for (let k = 0; k <= 48; k++) { const a = (k / 48) * Math.PI * 2; ring.push([Math.sin(a) * (r + 0.5), y + 1.15, Math.cos(a) * (r + 0.5)]); }
    rails.tube(ring, 0.04, 0.04, 4);
  }
  g.add(rails.mesh(white, false));
  const core = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, H_GLASS, 24, 1, true), greyM); core.position.y = H_GLASS / 2; add(core);
  {
    const st = Acc(), TURNS = 4.5, Y0 = 3.6, Y1 = H_FLOOR - 0.5, SEG = 150;
    for (let k = 0; k < SEG; k++) {
      const t0 = k / SEG, t1 = (k + 1) / SEG, a0 = t0 * TURNS * Math.PI * 2, a1 = t1 * TURNS * Math.PI * 2;
      const y0 = Y0 + (Y1 - Y0) * t0, y1 = Y0 + (Y1 - Y0) * t1, ri = 2.3, ro = 3.9;
      const p = (a, y, r) => [Math.sin(a) * r, y, Math.cos(a) * r];
      st.quad(p(a0, y0, ri), p(a0, y0, ro), p(a1, y1, ro), p(a1, y1, ri));
    }
    g.add(st.mesh(floorM, false));
  }

  // ---------- 展望フロア (ガラスの幕壁)・庇・屋外展望台 ----------
  lathe([[9.2 * K, 41.2], [9.95 * K, 41.2], [9.95 * K, H_FLOOR + 0.1], [9.5 * K, H_FLOOR + 0.1]], white);          // 床の縁
  disc(9.5 * K, H_FLOOR + 0.1, M('#4e5459', { side: THREE.DoubleSide }));
  lathe([[9.5 * K, H_FLOOR + 0.1], [9.8 * K, H_GLASS]], glass);                                            // ガラスの幕壁
  const mull = Acc();
  for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; mull.tube([[Math.sin(a) * 9.52 * K, H_FLOOR + 0.1, Math.cos(a) * 9.52 * K], [Math.sin(a) * 9.82 * K, H_GLASS, Math.cos(a) * 9.82 * K]], 0.07, 0.07, 4); }
  g.add(mull.mesh(white, false));
  lathe([[9.8 * K, H_GLASS], [10.35 * K, H_GLASS + 0.25], [10.35 * K, H_ROOF], [9.9 * K, H_ROOF]], white);         // 庇
  disc(9.9 * K, H_ROOF, M('#aab1b6', { roughness: 0.6, side: THREE.DoubleSide }));                      // 屋外展望台の床
  lathe([[9.9 * K, H_ROOF], [9.9 * K, H_ROOF + 1.1]], railM, 48);                                          // 手すり
  { const ring = []; for (let k = 0; k <= 56; k++) { const a = (k / 56) * Math.PI * 2; ring.push([Math.sin(a) * 9.9 * K, H_ROOF + 1.1, Math.cos(a) * 9.9 * K]); }
    const ra = Acc(); ra.tube(ring, 0.05, 0.05, 4); g.add(ra.mesh(white, false)); }

  // ---------- 灯室 (八角形のガラス)・屋根・避雷針 ----------
  { const l = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, H_LANT - H_ROOF, 8, 1, true), glassLamp); l.position.y = (H_ROOF + H_LANT) / 2; l.rotation.y = Math.PI / 8; add(l, false); }
  const lp = Acc();
  for (let i = 0; i < 8; i++) { const a = ((i + 0.5) / 8) * Math.PI * 2, r = 3.4 / Math.cos(Math.PI / 8); lp.tube([[Math.sin(a) * r, H_ROOF, Math.cos(a) * r], [Math.sin(a) * r, H_LANT, Math.cos(a) * r]], 0.1, 0.1, 4); }
  g.add(lp.mesh(white, false));
  { const roof = new THREE.Mesh(new THREE.ConeGeometry(3.9, 1.3, 8), white); roof.position.y = H_LANT + 0.65; roof.rotation.y = Math.PI / 8; add(roof); }
  { const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.1, H_TOP - H_LANT - 1.2, 6), M('#cfd3d6', { roughness: 0.4, metalness: 0.5 })); sp.position.y = (H_LANT + 1.2 + H_TOP) / 2; add(sp, false); }

  // ---------- 1 階: 円い入口の建物・庇・木のテラス・石畳の前庭 ----------
  lathe([[3.9, 0.1], [3.9, 3.4]], glass);
  lathe([[3.0, 3.4], [4.7, 3.4], [4.7, 3.85], [3.0, 3.85]], white);
  box(4.4, 0.3, 3.6, 0, 3.35, 5.7, white);                    // 入口の庇
  for (const sx of [-1.9, 1.9]) box(0.25, 3.2, 0.25, sx, 1.7, 7.3, white);
  box(3.2, 2.6, 0.12, 0, 1.4, 3.95, M('#2c4048', { roughness: 0.2, emissive: '#0c161a' }));   // 扉
  const wood = canvasTexture(256, 256, (c, w, h) => {
    for (let i = 0; i < 8; i++) { c.fillStyle = ['#a97c50', '#b4875a', '#9d7249', '#ad8156'][i % 4]; c.fillRect(0, i * h / 8, w, h / 8 - 2); c.fillStyle = '#6d4c30'; c.fillRect(0, (i + 1) * h / 8 - 2, w, 2); }
  });
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(5, 5);
  const TERR = 11;
  { const m = new THREE.Mesh(new THREE.RingGeometry(3.9, TERR, 56), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.85 })); m.rotation.x = -Math.PI / 2; m.position.y = 0.28; add(m, false); }
  lathe([[TERR, 0.0], [TERR, 0.28]], M('#7a5a3a'), 56);
  const brick = canvasTexture(128, 128, (c, w, h) => {
    c.fillStyle = '#8b8174'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) { c.fillStyle = ['#b5a999', '#a89c8c', '#bcb09f', '#9f9484'][(x * 3 + y * 5) % 4]; c.fillRect(x * 32 + (y % 2 ? 16 : 0) + 1, y * 16 + 1, 30, 14); }
  });
  brick.wrapS = brick.wrapT = THREE.RepeatWrapping; brick.repeat.set(16, 16);
  { const m = new THREE.Mesh(new THREE.CircleGeometry(16, 56), new THREE.MeshStandardMaterial({ map: brick, roughness: 0.95 })); m.rotation.x = -Math.PI / 2; m.position.y = 0.1; add(m, false); }

  lathe([[16, 0.1], [16, -2.5]], M('#8a8175', { roughness: 0.95 }), 56);   // 前庭の縁の壁 (斜面で浮いた所を隠す)

  // ---------- 前庭の小物: ベンチ (黄色い木)・花壇・街灯・門柱 ----------
  const bench = M('#d4b040', { roughness: 0.8 }), dark = M('#2f3236', { roughness: 0.6 });
  const polar = (r, a) => [Math.sin(a) * r, Math.cos(a) * r];   // a = 0 が正面 (+z)
  const colliders = [];   // [種類, 局所の座標 …]
  for (const a of [0.9, 2.0, -0.9, -2.0]) {
    const [x, z] = polar(13.2, a), b = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.55), bench); seat.position.y = 0.5; b.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.4, 0.08), bench); back.position.set(0, 0.85, -0.25); b.add(back);
    for (const sx of [-0.9, 0.9]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.45, 0.5), dark); l.position.set(sx, 0.25, 0); b.add(l); }
    b.position.set(x, 0.1, z); b.rotation.y = a + Math.PI;   // 塔の方を向く
    b.traverse((o) => { if (o.isMesh) { o.castShadow = true; } }); g.add(b);
    colliders.push(['c', x, z, 0.9, 0.9]);
  }
  const soil = M('#5b4636'), leaf = M('#4f8a3c'), bloom = M('#e8688a');
  for (const a of [0.35, -0.35, 2.7, -2.7, 1.5, -1.5]) {
    const [x, z] = polar(15.0, a);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.5, 20), M('#a09484', { roughness: 0.95 })); rim.position.set(x, 0.35, z); add(rim);
    const dirt = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.1, 20), soil); dirt.position.set(x, 0.62, z); add(dirt, false);
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 6), leaf); bush.scale.y = 0.55; bush.position.set(x, 0.85, z); add(bush, false);
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 5), bloom); fl.scale.y = 0.5; fl.position.set(x + 0.2, 1.05, z - 0.1); add(fl, false);
    colliders.push(['c', x, z, 1.35, 0.6]);
  }
  for (const a of [Math.PI * 0.25, -Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.75]) {
    const [x, z] = polar(12.2, a);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 3.6, 8), dark); pole.position.set(x, 1.9, z); add(pole);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), M('#fff2cf', { emissive: '#ffd9a0', emissiveIntensity: 0.7 })); lamp.position.set(x, 3.8, z); add(lamp, false);
    colliders.push(['c', x, z, 0.15, 3.6]);
  }
  const stone = M('#a9a396', { roughness: 0.95 });
  for (const sx of [-4.2, 4.2]) { const [x, z] = [sx, 15.2]; box(0.7, 1.9, 0.7, x, 1.0, z, stone); colliders.push(['c', x, z, 0.4, 1.9]); }   // 門柱 (正面の端)

  // ---------- 温室遺構 (サムエル・コッキング苑の旧温室。位置・大きさは推定: 塔の左後ろ) ----------
  const ruin = new THREE.Group(); ruin.position.set(-24, 0, -8); g.add(ruin);
  const brickM = M('#9a6a52', { roughness: 0.95 });
  const rw = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.0, d), brickM); m.position.set(x, 0.5, z); m.castShadow = true; ruin.add(m); };
  rw(12, 0.6, 0, -3.5); rw(12, 0.6, 0, 3.5); rw(0.6, 7, -6, 0); rw(0.6, 7, 6, 0);
  { const f = new THREE.Mesh(new THREE.PlaneGeometry(11.4, 6.4), M('#7c746a', { roughness: 0.95 })); f.rotation.x = -Math.PI / 2; f.position.y = 0.12; ruin.add(f); }
  { const ra = Acc();
    for (let i = -2; i <= 2; i++) { const pts = []; for (let k = 0; k <= 10; k++) { const t = (k / 10) * Math.PI; pts.push([i * 2.4, 1.0 + Math.sin(t) * 2.6, Math.cos(t) * 3.2]); } ra.tube(pts, 0.06, 0.06, 4); }
    ruin.add(ra.mesh(M('#6d6f6c', { roughness: 0.6 }))); }

  // ---------- 当たり判定 (地図の座標。本体の座標 (x 左、z 前) から) ----------
  const sn = Math.sin(lm.yaw), cs = Math.cos(lm.yaw);
  const W = (lx, lz) => [lm.x + cs * lx + sn * lz, lm.z - sn * lx + cs * lz];
  const ring = (cx, cz, r, n = 28) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return W(cx + Math.sin(a) * r, cz + Math.cos(a) * r); });
  const rect = (cx, cz, w, d) => [W(cx - w / 2, cz - d / 2), W(cx + w / 2, cz - d / 2), W(cx + w / 2, cz + d / 2), W(cx - w / 2, cz + d / 2)];
  const gy = lm.gy, col = { poly: [], line: [], circle: [] };
  col.poly.push([ring(0, 0, 16, 40), gy - 5, gy + 0.1]);          // 石畳の前庭 (地形の区間が読み込まれる前にワープしても立てる)
  col.poly.push([ring(0, 0, TERR, 40), gy - 5, gy + 0.28]);       // 木のテラス
  col.circle.push([...W(0, 0), 4.5, gy, gy + H_TOP]);             // 塔の本体 (柱と入口の建物。中には入れない)
  for (const [k, x, z, r, h] of colliders) col.circle.push([...W(x, z), r, gy, gy + h]);
  for (const [w, d, x, z] of [[12, 0.6, 0, -3.5], [12, 0.6, 0, 3.5], [0.6, 7, -6, 0], [0.6, 7, 6, 0]]) col.poly.push([rect(-24 + x, -8 + z, w, d), gy - 5, gy + 1.0]);   // 温室遺構の壁
  world.addColliders(col, true);
  g.userData.counts = { colliders: col.poly.length + col.circle.length, tris: (cols.n() + rails.n()) / 3 };
  return g;
}
