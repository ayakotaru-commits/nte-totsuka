// 地図の外のランドマーク (rail_ext の index.json の landmarks。設定は data/rail_ext_config.json の landmarks)。
// 位置 (x, z)・足元の地面の高さ gy・向き yaw は tools/rail_ext.py の landmark_frames が決めて index.json に入れる。
// 描き方は look の名前ごと (LOOKS)。座標は像の向き: +z = 像が向く向き、+x = 像の左、原点 = 足元の中心、y = 地面からの高さ。
// 当たり判定は world.addColliders (多角形・円。地図の座標に直して渡す)。
import * as THREE from 'three';
import { canvasTexture } from './util.js';
import { budokan } from './budokan.js';
import { enoshimaSeaCandle } from './enoshima.js';
import { odawaraCastle } from './odawara.js';
import { CLAY } from '../city.js';
import { clayify } from './clay.js';

// ---------- 輪郭の積み重ねで作る曲面 (楕円の輪を重ねる。折り目は半径の波) ----------
// rings: [{ y, hw (左右の半径), hd (前後の半径), cz (中心の前後のずれ) }]、fold: 折り目の強さ・数、color: 色 (関数 (y, 向き) → THREE.Color も可)
function loft(rings, { seg = 36, fold = 0, folds = 7, foldTop = 1e9, color, cap = true }) {
  const pos = [], col = [], idx = [];
  const c0 = new THREE.Color();
  rings.forEach((r, j) => {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const k = 1 + (r.y < foldTop ? fold * Math.cos(folds * a) * (1 - r.y / foldTop) : 0);
      pos.push(Math.sin(a) * r.hw * k, r.y, (r.cz || 0) + Math.cos(a) * r.hd * k);   // a = 0 が前 (+z)
      const c = typeof color === 'function' ? color(r.y, a) : color;
      c0.copy(c); col.push(c0.r, c0.g, c0.b);
    }
    if (j > 0) for (let i = 0; i < seg; i++) {
      const a = (j - 1) * seg + i, b = (j - 1) * seg + (i + 1) % seg, c = j * seg + i, d = j * seg + (i + 1) % seg;
      idx.push(a, c, b, b, c, d);
    }
  });
  if (cap) {   // 上の蓋
    const top = rings[rings.length - 1], ci = pos.length / 3;
    pos.push(0, top.y + 0.001, top.cz || 0); col.push(1, 1, 1);
    const j = rings.length - 1;
    for (let i = 0; i < seg; i++) idx.push(ci, j * seg + (i + 1) % seg, j * seg + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const C = (h) => new THREE.Color(h);

// ---------- 大船観音: 白衣観音の上半身像 (Mapillary 写真 5 枚・Wikimedia Commons の遠景 2 枚から読み取った形) ----------
// 全長 25.39 m。頭巾をかぶった白い上半身 (肩幅は高さの 0.6 倍ほど)、うつむき気味の穏やかな面、胸の前で合わせた両手、胸から下は台座に埋まる。光背は写真に無い。
// 台座 (石 2 段)・前の石畳・正面の白い看板・像の裏の胎内の入口・右手の山門と石段・石灯籠・石垣・植え込み・像の右前の四阿。
const KANNON_H = 25.39;
// 折れ線の輪の列を滑らかにつなぐ (Catmull-Rom)。keys = [{ y, hw, hd, cz }] → n 個の輪
function smoothRings(keys, n) {
  const k = ['y', 'hw', 'hd', 'cz'], out = [];
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * (keys.length - 1), j = Math.min(keys.length - 2, Math.floor(u)), t = u - j, r = { };
    for (const f of k) {
      const p = (m) => (keys[Math.max(0, Math.min(keys.length - 1, m))][f] || 0);
      const p0 = p(j - 1), p1 = p(j), p2 = p(j + 1), p3 = p(j + 2);
      r[f] = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
    }
    r.y = keys[j].y + (keys[j + 1].y - keys[j].y) * t;   // 高さは直線 (行き過ぎを防ぐ)
    out.push(r);
  }
  return out;
}
// 2 点の間に円柱 (袖・柱など)
function limb(a, b, r0, r1, mat) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 14), mat);
  m.position.copy(A).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  m.castShadow = true;
  return m;
}
function kannon(world, lm) {
  const g = new THREE.Group(), fig = new THREE.Group();   // fig = 像 (台座の上)
  const BASE_H = 1.7;
  fig.position.y = BASE_H; g.add(fig);
  const ring = (cx, cz, hw, hd, n = 28) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + Math.sin(a) * hw, cz + Math.cos(a) * hd]; });
  const WHITE = C('#f7f6f1'), SHADE = C('#dedcd4'), FACE = C('#f2efe8');
  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o });
  const whiteM = new THREE.MeshStandardMaterial({ color: WHITE, roughness: 0.85, emissive: '#4a4a46' });
  // 像の本体: 肩 (y 0〜10) → 首・頭巾の肩かけ (12〜15) → 頭 (16〜23) → 頭巾の先 (25.39)。輪は滑らかにつなぐ
  const keys = [
    { y: 0, hw: 7.6, hd: 5.0 }, { y: 2, hw: 7.55, hd: 4.95 }, { y: 5, hw: 7.3, hd: 4.7 }, { y: 8, hw: 6.8, hd: 4.3 }, { y: 10.2, hw: 5.9, hd: 3.8 },
    { y: 12, hw: 4.5, hd: 3.4 }, { y: 13.6, hw: 3.3, hd: 3.0 }, { y: 15, hw: 2.8, hd: 2.7 }, { y: 17, hw: 2.8, hd: 2.7 }, { y: 19.5, hw: 2.95, hd: 2.85 },
    { y: 21.5, hw: 2.8, hd: 2.7 }, { y: 23, hw: 2.2, hd: 2.2 }, { y: 24.3, hw: 1.2, hd: 1.2 }, { y: KANNON_H, hw: 0.2, hd: 0.2 },
  ];
  const rings = smoothRings(keys, 44);
  // 色: 前は白、横から後ろへ向かって少し影、衣の折り目 (縦の筋) で濃淡
  const bodyG = loft(rings, { seg: 56, fold: 0.03, folds: 11, foldTop: 13, color: (y, a) => WHITE.clone().lerp(SHADE, Math.min(1, Math.max(0, 0.5 - Math.cos(a) * 0.5) * 0.75 + (y < 13 ? (Math.cos(11 * a) * 0.5 + 0.5) * 0.18 : 0))) });
  const bodyM = new THREE.Mesh(bodyG, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, emissive: '#4a4a46' }));
  bodyM.castShadow = true; bodyM.receiveShadow = true; fig.add(bodyM);
  // 面: 頭の前に出る卵形 (中心 y 19.7、幅 2.8、高さ 4.6、前に 2.2) と、それを囲む頭巾の縁 (輪)
  const faceM = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), M(FACE, { roughness: 0.8 }));
  faceM.scale.set(1.45, 2.35, 0.8); faceM.position.set(0, 19.7, 2.35); faceM.rotation.x = 0.1; faceM.castShadow = true; fig.add(faceM);
  const hem = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 8, 40), M('#e3e1d9'));
  hem.scale.set(1.62, 2.55, 1); hem.position.set(0, 19.7, 2.62); hem.rotation.x = 0.1; fig.add(hem);
  // 目 (閉じ気味の線)・眉・鼻・口・白毫 (額の点)
  const dark = M('#4f4a44');
  for (const sx of [-0.62, 0.62]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 0.06), dark); eye.position.set(sx, 20.0, 3.12); eye.rotation.z = sx * 0.12; fig.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.07, 0.05), dark); brow.position.set(sx * 1.05, 20.45, 3.02); brow.rotation.z = -sx * 0.1; fig.add(brow);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.62, 6), M(FACE, { roughness: 0.8 })); nose.position.set(0, 19.45, 3.22); nose.rotation.x = Math.PI / 2 - 0.25; fig.add(nose);
  const lip = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.06), M('#b6847a', { roughness: 0.8 })); lip.position.set(0, 18.7, 3.08); fig.add(lip);
  const urna = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), dark); urna.position.set(0, 20.95, 3.0); fig.add(urna);
  // 両手: 袖 (肩から胸の前へ下りる円柱) と、胸の前で合わせた手、その上の蓮のつぼみ
  for (const sx of [-1, 1]) {
    fig.add(limb([sx * 4.3, 10.4, 2.5], [sx * 0.9, 8.4, 4.6], 1.15, 0.85, whiteM));
    const cuff = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), whiteM); cuff.scale.set(0.95, 0.9, 0.95); cuff.position.set(sx * 0.75, 8.3, 4.6); fig.add(cuff);
  }
  const hands = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), M(FACE, { roughness: 0.8 }));
  hands.scale.set(0.8, 1.5, 0.7); hands.position.set(0, 9.0, 5.0); hands.rotation.x = -0.35; hands.castShadow = true; fig.add(hands);
  const bud = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.5, 10), M('#f3e3e0', { roughness: 0.8 })); bud.position.set(0, 10.4, 5.2); bud.rotation.x = -0.35; fig.add(bud);

  // 台座 (石): 上の段 (像の足元の下)・下の段・前の石畳。地面に斜面があっても浮かないよう、下へ 5 m 伸ばす
  const stone = M('#a29d92', { roughness: 0.95 }), stoneD = M('#86827a', { roughness: 0.95 });
  const block = (w, d, y0, y1, cx, cz, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, y1 - y0, d), m); b.position.set(cx, (y0 + y1) / 2, cz); b.castShadow = true; b.receiveShadow = true; g.add(b); return b; };
  block(20, 13, -5, 0, 0, 1.5, stoneD);                 // 下の段 (地面の下に隠れる)
  block(19, 12, 0, 0.9, 0, 1.5, stone);                 // 台座の下の段
  block(16.4, 10, 0.9, BASE_H, 0, 0.9, stoneD);         // 台座の上の段 (像はこの上)
  block(34, 22, -5, 0.1, 0, 10, stone);                 // 前の石畳 (広場)
  // 石畳の目地 (石を敷いた模様)
  const slab = canvasTexture(256, 256, (c, w, h) => {
    c.fillStyle = '#b3aea2'; c.fillRect(0, 0, w, h);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { c.fillStyle = (i + j) % 2 ? '#aaa59a' : '#bbb6aa'; c.fillRect(i * 64 + 2, j * 64 + 2, 60, 60); }
  });
  slab.wrapS = slab.wrapT = THREE.RepeatWrapping; slab.repeat.set(34 / 2, 22 / 2);
  const pave = new THREE.Mesh(new THREE.PlaneGeometry(34, 22), new THREE.MeshStandardMaterial({ map: slab, roughness: 0.95 }));
  pave.rotation.x = -Math.PI / 2; pave.position.set(0, 0.115, 10); pave.receiveShadow = true; g.add(pave);
  // 正面の白い看板「大船観音」(台座の下の段の前の面)
  const tex = canvasTexture(512, 96, (c) => {
    c.fillStyle = '#f3f1ea'; c.fillRect(0, 0, 512, 96);
    c.strokeStyle = '#5a554d'; c.lineWidth = 4; c.strokeRect(4, 4, 504, 88);
    c.fillStyle = '#2f2c28'; c.font = 'bold 62px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('大船観音', 256, 52);
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.8), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
  sign.position.set(0, 0.45, 7.52); sign.castShadow = false; g.add(sign);
  // 胎内の入口 (像の裏: 台座の下の段の後ろの面に、暗い扉・庇・小さな看板)
  const doorM = M('#3b2f26'), eaveM = M('#3d4046', { roughness: 0.7, metalness: 0.1 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.4, 0.2), doorM); door.position.set(0, 1.2, -4.55); g.add(door);
  const eave = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 1.4), eaveM); eave.position.set(0, 2.7, -5.1); eave.rotation.x = 0.12; eave.castShadow = true; g.add(eave);
  const tex2 = canvasTexture(256, 64, (c) => { c.fillStyle = '#f3f1ea'; c.fillRect(0, 0, 256, 64); c.fillStyle = '#2f2c28'; c.font = 'bold 40px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('胎内入口', 128, 34); });
  const sign2 = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.45), new THREE.MeshStandardMaterial({ map: tex2, roughness: 0.8 }));
  sign2.position.set(0, 2.95, -4.43); sign2.rotation.y = Math.PI; sign2.position.z = -4.62; g.add(sign2);

  // 石垣 (広場の前と左右の縁。低い石の壁と笠石)
  const wallBox = (w, d, cx, cz) => { block(w, d, -5, 0.9, cx, cz, stoneD); block(w + 0.3, d + 0.3, 0.9, 1.05, cx, cz, stone); };
  wallBox(34, 0.6, 0, 20.7); wallBox(0.6, 22, 17, 10);
  // 植え込み (広場の前の隅と後ろの隅。濃い緑の丸い茂み)
  const bushM = M('#3f5f35', { roughness: 1 }), bushL = M('#557a43', { roughness: 1 });
  for (const [bx, bz, br] of [[14, 18.5, 1.3], [11.5, 18.8, 1.0], [-10, 18.7, 1.1], [-13, 18.5, 1.4], [15.5, 3, 1.5], [15.8, 6.5, 1.2], [-14, -0.5, 1.4], [-12, -1, 1.0], [8.5, -5.5, 1.3], [-8.5, -5.5, 1.3]]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(br, 10, 8), br > 1.2 ? bushM : bushL);
    b.scale.y = 0.75; b.position.set(bx, br * 0.6, bz); b.castShadow = true; g.add(b);
  }
  // 石灯籠 (石段の上の左右と、広場の前)
  const lantern = (lx, lz) => {
    const L = new THREE.Group();
    const sm = M('#8c877d');
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.3, 0.8), sm); base.position.y = 0.15; L.add(base);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 1.2, 8), sm); post.position.y = 0.9; L.add(post);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 0.7), sm); box.position.y = 1.7; L.add(box);
    const lit = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.74), new THREE.MeshStandardMaterial({ color: '#d6c28a', emissive: '#6d5a2a', roughness: 0.6 })); lit.position.y = 1.7; L.add(lit);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.45, 4), sm); cap.position.y = 2.2; cap.rotation.y = Math.PI / 4; L.add(cap);
    L.position.set(lx, 0, lz); L.traverse((o) => { o.castShadow = true; }); g.add(L);
  };
  const LAN = [[-18.2, -2.6], [-18.2, 3.2], [14, 19.6], [-14, 19.6]];
  for (const [lx, lz] of LAN) lantern(lx, lz);

  // 石段 (右手の道の端 → 広場。8 段、1 段 0.17 m。下の段は道の高さ gy - 1.2 から) と山門
  const STEP_N = 8, STEP_X0 = -31, STEP_X1 = -18, STEP_Z = 0.3, STEP_W = 5.2, STEP_DY = 0.17;
  const dx = (STEP_X1 - STEP_X0) / STEP_N;
  for (let i = 0; i < STEP_N; i++) {
    const top = 0.1 - (STEP_N - 1 - i) * STEP_DY;   // 最後の段が広場の高さ
    block(dx, STEP_W, -5, top, STEP_X0 + dx * (i + 0.5), STEP_Z, i % 2 ? stone : stoneD);
  }
  // 石段の左右の石の壁 (低い袖壁)
  for (const sz of [-1, 1]) block(STEP_X1 - STEP_X0, 0.5, -5, 0.5, (STEP_X0 + STEP_X1) / 2, STEP_Z + sz * (STEP_W / 2 + 0.3), stoneD);
  // 山門: 石段の下の端に建つ、柱 4 本・暗い瓦の切妻の屋根・額
  const gate = new THREE.Group(), pillar = M('#6b3b28', { roughness: 0.75 }), wallW = M('#e8e2d4');
  const GW = 5.8, GD = 4.2, GH = 4.6;
  for (const [px, pz] of [[-GD / 2, -GW / 2], [GD / 2, -GW / 2], [GD / 2, GW / 2], [-GD / 2, GW / 2]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, GH, 0.5), pillar); p.position.set(px, GH / 2, pz); p.castShadow = true; gate.add(p); }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(GD + 0.6, 0.45, GW + 0.6), pillar); beam.position.y = GH + 0.2; gate.add(beam);
  const gableG = new THREE.BufferGeometry(), GR = 2.0, RW = GW + 2.6, RD = GD + 3.0;   // 屋根: 棟は z 方向 (幅) に通る切妻
  const rp = [[-RD / 2, 0, -RW / 2], [RD / 2, 0, -RW / 2], [RD / 2, 0, RW / 2], [-RD / 2, 0, RW / 2], [0, GR, -RW / 2], [0, GR, RW / 2]];
  gableG.setAttribute('position', new THREE.Float32BufferAttribute(rp.flat(), 3));
  gableG.setIndex([0, 4, 1, 3, 2, 5, 0, 3, 5, 0, 5, 4, 1, 4, 5, 1, 5, 2]);   // 前後 (±x) 2 枚の斜面と切妻の端 2 面 (底は見えない)
  gableG.computeVertexNormals();
  const roofG = new THREE.Mesh(gableG, new THREE.MeshStandardMaterial({ color: '#3d4046', roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide }));
  roofG.position.y = GH + 0.45; roofG.castShadow = true; gate.add(roofG);
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, RW + 0.3), M('#2c2e33')); ridge.position.y = GH + 0.45 + GR + 0.1; gate.add(ridge);
  const ptex = canvasTexture(256, 64, (c) => { c.fillStyle = '#2b2622'; c.fillRect(0, 0, 256, 64); c.strokeStyle = '#c9b27a'; c.lineWidth = 3; c.strokeRect(3, 3, 250, 58); c.fillStyle = '#e8d9a8'; c.font = 'bold 36px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('大船観音寺', 128, 34); });
  for (const sx of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshStandardMaterial({ map: ptex, roughness: 0.8 })); pl.position.set(sx * (GD / 2 + 0.28), GH - 0.4, 0); pl.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2; gate.add(pl); }
  gate.position.set(STEP_X0 - 2.0, 0.1 - (STEP_N - 1) * STEP_DY, STEP_Z); g.add(gate);

  // 四阿 (像の右前、低い所): 柱 4 本と暗い瓦の寄棟の屋根
  const pav = new THREE.Group(), post = M('#5a3b2a', { roughness: 0.8 }), tile = M('#3d4046', { roughness: 0.7, metalness: 0.1 });
  for (const [px, pz] of [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.4, 0.28), post); p.position.set(px, 1.7, pz); p.castShadow = true; pav.add(p); }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.6, 2.0, 4), tile); roof.position.y = 4.4; roof.rotation.y = Math.PI / 4; roof.castShadow = true; pav.add(roof);
  const bench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 0.6), post); bench.position.set(0, 0.55, 1.2); pav.add(bench);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.3, 4.4), stoneD); floor.position.y = 0.15; pav.add(floor);
  pav.position.set(-17, 0, 11); g.add(pav);

  // 当たり判定 (地図の座標。像の向きの座標 (s = +x 左、t = +z 前) から)
  const sn = Math.sin(lm.yaw), cs = Math.cos(lm.yaw);
  const W = (lx, lz) => [lm.x + cs * lx + sn * lz, lm.z - sn * lx + cs * lz];   // 像の座標 (x 左, z 前) → 地図の x, z。(rotation.y = yaw の向きと同じ)
  const rect = (cx, cz, w, d) => [W(cx - w / 2, cz - d / 2), W(cx + w / 2, cz - d / 2), W(cx + w / 2, cz + d / 2), W(cx - w / 2, cz + d / 2)];
  const gy = lm.gy;
  const col = { poly: [], line: [], circle: [] };
  col.poly.push([rect(0, 10, 34, 22), gy - 5, gy + 0.1]);   // 前の石畳 (広場。見た目の石畳と同じ大きさ。地形の区間が読み込まれる前にワープしても、ここに立てる)
  col.poly.push([rect(0, 1.5, 19, 12), gy - 5, gy + 0.9]);
  col.poly.push([rect(0, 0.9, 16.4, 10), gy - 5, gy + BASE_H]);
  col.poly.push([ring(0, 0, 7.4, 4.9).map(([a, b]) => W(a, b)), gy + BASE_H, gy + BASE_H + KANNON_H]);   // 像の本体 (肩の幅で。頭の上は届かないので同じ輪)
  for (let i = 0; i < STEP_N; i++) col.poly.push([rect(STEP_X0 + dx * (i + 0.5), STEP_Z, dx, STEP_W), gy - 5, gy + 0.1 - (STEP_N - 1 - i) * STEP_DY]);   // 石段 (1 段ずつ上れる)
  col.poly.push([rect(0, 20.7, 34.3, 0.9), gy - 5, gy + 1.05]);   // 前の石垣
  col.poly.push([rect(17, 10, 0.9, 22), gy - 5, gy + 1.05]);       // 左の石垣
  for (const sz of [-1, 1]) col.poly.push([rect((STEP_X0 + STEP_X1) / 2, STEP_Z + sz * (STEP_W / 2 + 0.3), STEP_X1 - STEP_X0, 0.5), gy - 5, gy + 0.5]);
  for (const [px, pz] of [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]]) { const [x, z] = W(-17 + px, 11 + pz); col.circle.push([x, z, 0.2, gy, gy + 3.5]); }
  const gx = STEP_X0 - 2.0, gyy = 0.1 - (STEP_N - 1) * STEP_DY;
  for (const [px, pz] of [[-GD / 2, -GW / 2], [GD / 2, -GW / 2], [GD / 2, GW / 2], [-GD / 2, GW / 2]]) { const [x, z] = W(gx + px, STEP_Z + pz); col.circle.push([x, z, 0.3, gy + gyy, gy + gyy + GH]); }
  for (const [lx, lz] of LAN) { const [x, z] = W(lx, lz); col.circle.push([x, z, 0.4, gy, gy + 2.3]); }
  world.addColliders(col, true);
  g.userData.counts = { colliders: col.poly.length + col.circle.length };
  return g;
}

const LOOKS = { ofuna_kannon: kannon, budokan, enoshima_sea_candle: enoshimaSeaCandle, odawara_castle: odawaraCastle };

// index.json の landmarks → 描いて world に当たり判定を入れる。戻り値は THREE.Group
export function buildLandmarks(list, world) {
  const group = new THREE.Group();
  group.name = 'ext_landmarks';
  for (const lm of list || []) {
    const f = LOOKS[lm.look];
    if (!f) continue;
    const g = f(world, lm);
    g.name = 'ext_landmark_' + lm.name;
    g.position.set(lm.x, lm.gy, lm.z);
    g.rotation.y = lm.yaw;
    group.add(g);
  }
  if (CLAY) clayify(group); // 粘土風 (?clay): 材質をほかの建物に寄せる (detail/clay.js)
  return group;
}
