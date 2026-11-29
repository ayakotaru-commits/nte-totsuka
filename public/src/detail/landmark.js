// 地図の外のランドマーク (rail_ext の index.json の landmarks。設定は data/rail_ext_config.json の landmarks)。
// 位置 (x, z)・足元の地面の高さ gy・向き yaw は tools/rail_ext.py の landmark_frames が決めて index.json に入れる。
// 描き方は look の名前ごと (LOOKS)。座標は像の向き: +z = 像が向く向き、+x = 像の左、原点 = 足元の中心、y = 地面からの高さ。
// 当たり判定は world.addColliders (多角形・円。地図の座標に直して渡す)。
import * as THREE from 'three';
import { canvasTexture } from './util.js';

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

// ---------- 大船観音: 白衣観音の上半身像 (写真 2 枚 = Wikimedia Commons の遠景から読み取った形) ----------
// 全長 25.39 m。頭巾をかぶった白い上半身 (肩幅は高さの 0.55 倍ほど)、うつむき気味の穏やかな面、胸から下は台座に埋まる。
// 台座・石の敷地・正面の白い看板、像の右前の低い所に小さな四阿 (屋根は暗い瓦)。細かい衣のひだ・手・光背は無い。
const KANNON_H = 25.39;
function kannon(world, lm) {
  const g = new THREE.Group(), fig = new THREE.Group();   // fig = 像 (台座の上)
  const BASE_H = 1.7;
  fig.position.y = BASE_H; g.add(fig);
  const ring = (cx, cz, hw, hd, n = 28) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + Math.sin(a) * hw, cz + Math.cos(a) * hd]; });
  const WHITE = C('#f7f6f1'), SHADE = C('#e6e5df'), FACE = C('#f2efe8');
  // 像の本体: 肩 (y 0〜9) → 首・頭巾 (13〜17) → 頭 (17〜23) → 頭巾の先 (25.39)
  const body = [
    { y: 0, hw: 7.4, hd: 4.8 }, { y: 3, hw: 7.1, hd: 4.7 }, { y: 6.5, hw: 6.3, hd: 4.3 }, { y: 9.5, hw: 5.6, hd: 3.8 },
    { y: 12.5, hw: 4.2, hd: 3.3 }, { y: 15.5, hw: 3.1, hd: 2.9 }, { y: 18.5, hw: 3.05, hd: 2.9 }, { y: 21.5, hw: 2.8, hd: 2.7 },
    { y: 23.5, hw: 2.0, hd: 2.0 }, { y: 24.8, hw: 0.9, hd: 0.9 }, { y: KANNON_H, hw: 0.15, hd: 0.15 },
  ];
  const bodyG = loft(body, { seg: 40, fold: 0.035, folds: 9, foldTop: 14, color: (y, a) => WHITE.clone().lerp(SHADE, Math.min(1, Math.max(0, 0.5 - Math.cos(a) * 0.5) * 0.7) + y * 0.004 * 0) });
  const bodyM = new THREE.Mesh(bodyG, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, emissive: '#4a4a46' }));
  bodyM.castShadow = true; bodyM.receiveShadow = true; fig.add(bodyM);
  // 面: 頭の前に出る卵形 (中心 y 19.6、幅 2.8、高さ 4.6、前に 2.2)
  const faceM = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), new THREE.MeshStandardMaterial({ color: FACE, roughness: 0.8 }));
  faceM.scale.set(1.45, 2.35, 0.8); faceM.position.set(0, 19.7, 2.35); faceM.rotation.x = 0.1; faceM.castShadow = true; fig.add(faceM);
  // 目 (閉じ気味の線)・眉・鼻・口・白毫 (額の点)
  const dark = new THREE.MeshStandardMaterial({ color: '#4f4a44', roughness: 0.9 });
  for (const sx of [-0.62, 0.62]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 0.06), dark); eye.position.set(sx, 20.0, 3.12); eye.rotation.z = sx * 0.12; fig.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.07, 0.05), dark); brow.position.set(sx * 1.05, 20.45, 3.02); brow.rotation.z = -sx * 0.1; fig.add(brow);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.62, 6), new THREE.MeshStandardMaterial({ color: FACE, roughness: 0.8 }));
  nose.position.set(0, 19.45, 3.22); nose.rotation.x = Math.PI / 2 - 0.25; fig.add(nose);
  const lip = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.06), new THREE.MeshStandardMaterial({ color: '#b6847a', roughness: 0.8 })); lip.position.set(0, 18.7, 3.08); fig.add(lip);
  const urna = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), dark); urna.position.set(0, 20.95, 3.0); fig.add(urna);

  // 台座 (石): 上の段 (像の足元の下)・下の段・前の石畳。地面に斜面があっても浮かないよう、下へ 5 m 伸ばす
  const stone = new THREE.MeshStandardMaterial({ color: '#a29d92', roughness: 0.95 }), stoneD = new THREE.MeshStandardMaterial({ color: '#86827a', roughness: 0.95 });
  const block = (w, d, y0, y1, cx, cz, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, y1 - y0, d), m); b.position.set(cx, (y0 + y1) / 2, cz); b.castShadow = true; b.receiveShadow = true; g.add(b); };
  block(20, 13, -5, 0, 0, 1.5, stoneD);                 // 下の段 (地面の下に隠れる)
  block(19, 12, 0, 0.9, 0, 1.5, stone);                 // 台座の下の段
  block(16.4, 10, 0.9, BASE_H, 0, 0.9, stoneD);         // 台座の上の段 (像はこの上)
  block(34, 22, -5, 0.12, 0, 10, stone);                // 前の石畳 (広場)
  // 正面の白い看板「大船観音」(台座の下の段の前の面)
  const tex = canvasTexture(512, 96, (c) => {
    c.fillStyle = '#f3f1ea'; c.fillRect(0, 0, 512, 96);
    c.strokeStyle = '#5a554d'; c.lineWidth = 4; c.strokeRect(4, 4, 504, 88);
    c.fillStyle = '#2f2c28'; c.font = 'bold 62px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('大船観音', 256, 52);
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.8), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
  sign.position.set(0, 0.45, 7.52); sign.castShadow = false; g.add(sign);
  // 四阿 (像の右前、低い所): 柱 4 本と暗い瓦の寄棟の屋根
  const pav = new THREE.Group(), post = new THREE.MeshStandardMaterial({ color: '#5a3b2a', roughness: 0.8 }), tile = new THREE.MeshStandardMaterial({ color: '#3d4046', roughness: 0.7, metalness: 0.1 });
  for (const [px, pz] of [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.4, 0.28), post); p.position.set(px, 1.7, pz); p.castShadow = true; pav.add(p); }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.6, 2.0, 4), tile); roof.position.y = 4.4; roof.rotation.y = Math.PI / 4; roof.castShadow = true; pav.add(roof);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.3, 4.4), stoneD); floor.position.y = 0.15; pav.add(floor);
  pav.position.set(-17, 0, 11); g.add(pav);

  // 当たり判定 (地図の座標。像の向きの座標 (s = +x 左、t = +z 前) から)
  const sn = Math.sin(lm.yaw), cs = Math.cos(lm.yaw);
  const W = (lx, lz) => [lm.x + cs * lx + sn * lz, lm.z - sn * lx + cs * lz];   // 像の座標 (x 左, z 前) → 地図の x, z。(rotation.y = yaw の向きと同じ)
  const rect = (cx, cz, w, d) => [W(cx - w / 2, cz - d / 2), W(cx + w / 2, cz - d / 2), W(cx + w / 2, cz + d / 2), W(cx - w / 2, cz + d / 2)];
  const gy = lm.gy;
  const col = { poly: [], line: [], circle: [] };
  col.poly.push([rect(0, 10, 34, 22), gy - 5, gy + 0.12]);   // 前の石畳 (広場。見た目の石畳と同じ大きさ。地形の区間が読み込まれる前にワープしても、ここに立てる)
  col.poly.push([rect(0, 1.5, 19, 12), gy - 5, gy + 0.9]);
  col.poly.push([rect(0, 0.9, 16.4, 10), gy - 5, gy + BASE_H]);
  col.poly.push([ring(0, 0, 7.2, 4.7).map(([a, b]) => W(a, b)), gy + BASE_H, gy + BASE_H + KANNON_H]);   // 像の本体 (肩の幅で。頭の上は届かないので同じ輪)
  for (const [px, pz] of [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]]) { const [x, z] = W(-17 + px, 11 + pz); col.circle.push([x, z, 0.2, gy, gy + 3.5]); }
  world.addColliders(col, true);
  g.userData.counts = { colliders: col.poly.length + col.circle.length };
  return g;
}

const LOOKS = { ofuna_kannon: kannon };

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
  return group;
}
