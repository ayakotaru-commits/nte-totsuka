// 日本武道館 (千代田区北の丸公園。地図の外のランドマーク。設定 data/rail_ext_config.json の landmarks → landmark.js の LOOKS)。
// 座標は本体の向き: +z = 正面 (田安門・九段下の側)、+x = 左、原点 = 本体の中心、y = 足元の地面からの高さ。
// 形 (PLATEAU の箱に正八角形を当てはめた寸法 + 公式の説明): 正八角形 (外壁の apothem 52.5 m)・全高 42 m (擬宝珠まで)。
// 下: 白い柱の列とガラスの壁 → 上に向かって外へ開く白い壁 (窓の帯) → 軒 → 銀色の緩い屋根 (富士山の稜線のように、てっぺんほど急) → 金色の擬宝珠。
// 付属: 正面の庇と階段・石畳の広場、本体の周りの石畳、田安門 (extras.gate。高麗門 + 渡櫓門を道筋に沿って簡略に置く)。
// 屋根・壁の色は航空写真と Mapillary の見た目から (銀 #c4cacd・白 #eceae3)。写真は貼らず、保存もしない。
import * as THREE from 'three';
import { canvasTexture } from './util.js';

const A = 52.5;   // 外壁の apothem (中心から面までの距離 m)
const C = (h) => new THREE.Color(h);
const octR = (a) => a / Math.cos(Math.PI / 8);
// 正八角形 (面の向きが +z・±x・-z、頂点は 22.5° + 45° × k)。[x, y, z] の 8 点
function oct(a, y) {
  const R = octR(a);
  return Array.from({ length: 8 }, (_, k) => { const f = Math.PI / 8 + (k * Math.PI) / 4; return [R * Math.sin(f), y, R * Math.cos(f)]; });
}
const octXZ = (a) => oct(a, 0).map(([x, , z]) => [x, z]);

// 三角形を足す (外向き hint の側が表になるように向きをそろえる)。色は頂点ごと
function pushTri(P, K, a, b, c, ca, cb, cc, hint) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { [b, c] = [c, b]; [cb, cc] = [cc, cb]; }
  for (const [p, q] of [[a, ca], [b, cb], [c, cc]]) { P.push(p[0], p[1], p[2]); K.push(q.r, q.g, q.b); }
}
// 輪の列 [{ a, y, c }] → 側面 (面ごとに色の段差が付けられる。同じ位置の輪を重ねると色が段になる)
function shell(P, K, rs, up = 0) {
  for (let j = 0; j < rs.length - 1; j++) {
    const r0 = oct(rs[j].a, rs[j].y), r1 = oct(rs[j + 1].a, rs[j + 1].y);
    const c0 = C(rs[j].c), c1 = C(rs[j + 1].c);
    for (let i = 0; i < 8; i++) {
      const i2 = (i + 1) % 8, a = r0[i], b = r0[i2], c = r1[i2], d = r1[i];
      const hx = (a[0] + b[0]) / 2, hz = (a[2] + b[2]) / 2, h = [hx, up * 30, hz];
      pushTri(P, K, a, b, c, c0, c0, c1, h); pushTri(P, K, a, c, d, c0, c1, c1, h);
    }
  }
}
// 平らな輪 (外 aOut・内 aIn。aIn = 0 なら蓋)。dir = 1 上向き、-1 下向き
function band(P, K, aOut, aIn, y, col, dir = 1) {
  const o = oct(aOut, y), n = oct(Math.max(aIn, 0.01), y), c = C(col), h = [0, dir, 0];
  for (let i = 0; i < 8; i++) {
    const i2 = (i + 1) % 8;
    pushTri(P, K, o[i], o[i2], n[i2], c, c, c, h); pushTri(P, K, o[i], n[i2], n[i], c, c, c, h);
  }
}
function geo(P, K) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3));
  g.computeVertexNormals();
  return g;
}

export function budokan(world, lm) {
  const g = new THREE.Group();
  const mat = (o = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, emissive: '#3a3a37', ...o });
  const solid = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
  const add = (geom, m, shadow = true) => { const mm = new THREE.Mesh(geom, m); mm.castShadow = shadow; mm.receiveShadow = true; g.add(mm); return mm; };
  const box = (w, h, d, x, y, z, m, parent = g, ry = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.rotation.y = ry; b.castShadow = true; b.receiveShadow = true; parent.add(b); return b;
  };

  // ---------- 本体 (正八角形の殻) ----------
  const WHITE = '#ece9e1', SHADE = '#d9d6cc', GLASS = '#3f545f', STONE = '#a9a498', WIN = '#38464e';
  {
    const P = [], K = [];
    // 台座 (石。apothem 53.6、高さ 1.2) と、その上の面
    shell(P, K, [{ a: 53.6, y: -1.5, c: STONE }, { a: 53.6, y: 1.2, c: STONE }]);
    band(P, K, 53.6, 49.5, 1.2, '#bdb8ab');
    // 下の階: ガラスの壁 (柱の奥)
    shell(P, K, [{ a: 49.5, y: 1.2, c: GLASS }, { a: 49.5, y: 9.5, c: '#4b606b' }]);
    // 柱の上の梁 (白い帯) と、その上面
    shell(P, K, [{ a: 52.4, y: 9.5, c: SHADE }, { a: 52.4, y: 10.7, c: WHITE }]);
    band(P, K, 52.4, 47.2, 10.7, '#e2dfd6');
    band(P, K, 52.4, 49.5, 9.5, '#c9c6bc', -1);
    // 上に向かって外へ開く白い壁 (窓の帯 y 16.6〜18.4)
    shell(P, K, [
      { a: 47.2, y: 10.7, c: SHADE }, { a: 49.5, y: 16.6, c: WHITE }, { a: 49.5, y: 16.6, c: WIN }, { a: 50.0, y: 18.4, c: WIN },
      { a: 50.0, y: 18.4, c: WHITE }, { a: 53.0, y: 25.2, c: WHITE },
    ]);
    // 軒 (白い鼻先)・下面
    band(P, K, 55.6, 53.0, 25.2, '#bdbab0', -1);
    shell(P, K, [{ a: 55.6, y: 25.2, c: SHADE }, { a: 55.8, y: 27.0, c: WHITE }]);
    add(geo(P, K), mat());
  }
  // 屋根: 銀色。軒 (apothem 56、y 27) からてっぺん (apothem 5、y 37.4) まで、ゆるやかでてっぺんほど急
  {
    const P = [], K = [], rs = [];
    const N = 12, lo = C('#b7bdc1'), hi = C('#d9dddf');
    for (let i = 0; i <= N; i++) {
      const u = i / N, a = 56 - 51 * u, y = 27.0 + 10.4 * (0.32 * u + 0.68 * Math.pow(u, 2.3));
      rs.push({ a, y, c: '#' + lo.clone().lerp(hi, u).getHexString() });
    }
    shell(P, K, rs, 1);
    band(P, K, 5, 0.01, 37.4, '#dfe2e3', 1);
    add(geo(P, K), mat({ roughness: 0.45, emissive: '#43484c' }));
  }
  // 擬宝珠 (金色)。首 (y 37.4〜38.4) の上に玉ねぎ形 (全体で y 42.0)
  {
    const gold = solid('#d8aa3c', { roughness: 0.35, metalness: 0.2, emissive: '#6b4d10' });
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.5, 1.0, 16), gold); neck.position.y = 37.9; neck.castShadow = true; g.add(neck);
    const prof = [[0, 0], [1.8, 0], [2.2, 0.5], [2.45, 1.3], [2.05, 2.1], [1.2, 2.8], [0.5, 3.2], [0.2, 3.45], [0, 3.6]].map(([r, h]) => new THREE.Vector2(r, h));
    const gb = new THREE.Mesh(new THREE.LatheGeometry(prof, 20), gold); gb.position.y = 38.4; gb.castShadow = true; g.add(gb);
  }
  // 柱の列 (白い角柱。各面に 11 本)
  {
    const cm = solid('#f1efe8', { emissive: '#3e3e3a' });
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 8.3, 1.2), cm, 88);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1);
    let n = 0;
    for (let k = 0; k < 8; k++) {
      const f = (k * Math.PI) / 4, nx = Math.sin(f), nz = Math.cos(f), tx = Math.cos(f), tz = -Math.sin(f);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), f);
      for (let j = 0; j < 11; j++) {
        const o = (j - 5) * 3.6, r = 51.0;
        m4.compose(new THREE.Vector3(nx * r + tx * o, 5.35, nz * r + tz * o), q, s1);
        inst.setMatrixAt(n++, m4);
      }
    }
    inst.castShadow = true; inst.receiveShadow = true; g.add(inst);
  }

  // ---------- 正面 (+z): 庇・階段・看板 ----------
  const white = solid('#f1efe8', { emissive: '#3e3e3a' }), stoneM = solid('#b6b1a4', { roughness: 0.95 }), stoneD = solid('#8f8b80', { roughness: 0.95 });
  box(36, 1.0, 11, 0, 8.0, 54.2, white);                       // 庇 (t 48.7〜59.7)
  for (let i = -2; i <= 2; i++) box(1.1, 6.7, 1.1, i * 7.5, 4.55, 58.4, white);   // 庇の柱
  for (let i = 0; i < 4; i++) { const top = 0.9 - 0.3 * i; box(34, top + 1.5, 1.6, 0, (top - 1.5) / 2, 55.2 + 1.6 * i, stoneM); }   // 階段 (上面 y 0.9, 0.6, 0.3, 0)
  const doors = solid('#2e3d45', { roughness: 0.25, emissive: '#101a20' });
  box(30, 5.2, 0.4, 0, 3.8, 49.6, doors);                      // 入口のガラスの扉 (壁の前)
  {
    const tex = canvasTexture(1024, 128, (c, w, h) => {
      c.fillStyle = '#efece4'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#2a2d30'; c.font = 'bold 84px "Hiragino Sans","Yu Gothic","Noto Sans CJK JP",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('日本武道館', w / 2, h / 2 + 4);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(24, 3), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, emissive: '#303030' }));
    sign.position.set(0, 13.4, 47.2 + ((13.4 - 10.7) / (16.6 - 10.7)) * 2.3 + 0.3); g.add(sign);   // 白い壁の傾き (apothem 47.2 → 49.5) に沿って壁の前に
    sign.rotation.x = Math.atan2(2.3, 5.9);   // 壁は上ほど外へ開くので、面は少し下を向く
  }
  // ---------- 石畳 (本体の周りと正面の広場) ----------
  {
    const shape = new THREE.Shape(octXZ(63).map(([x, z]) => new THREE.Vector2(x, -z)));
    shape.holes.push(new THREE.Path(octXZ(53.5).map(([x, z]) => new THREE.Vector2(x, -z))));
    const ring = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 2.0, bevelEnabled: false }), stoneM);
    ring.rotation.x = -Math.PI / 2; ring.position.y = -1.9; ring.receiveShadow = true; g.add(ring);
    box(112, 2.0, 46, -6, -0.9, 77.5, stoneM);                   // 正面の広場 (s -62〜50、t 54.5〜100.5)
    for (const sx of [-1, 1]) {                                  // 植え込み (広場の両脇、階段の左右)
      box(14, 1.1, 2.4, sx * 29, 0.5, 58.0, solid('#3f5b34', { roughness: 1 }));
      box(14, 0.3, 2.8, sx * 29, 0.1, 58.0, stoneD);
    }
  }

  // ---------- 田安門 (extras.gate: 道筋に沿って、高麗門 → 渡櫓門。実際は枡形で曲がるが、道筋の上に簡略に置く) ----------
  const ex = lm.extras && lm.extras.gate;
  const gcol = [];   // [局所の長方形 {s, t, w, d}, 高さ] (ゲートの座標。後で地図の座標に直す)
  if (ex) {
    const gg = new THREE.Group();
    gg.position.set(ex.s, ex.dy, ex.t); gg.rotation.y = ex.yaw; g.add(gg);
    const wall = solid('#9d988b', { roughness: 1 }), plaster = solid('#eeeae1', { emissive: '#3a3a36' }), wood = solid('#4a3a2e'), tile = solid('#575a5d', { roughness: 0.6 });
    const hip = (w, d, h, y, z) => {   // 寄棟 (四角錐を平たく)
      const r = new THREE.Mesh(new THREE.ConeGeometry(1, h, 4), tile); r.rotation.y = Math.PI / 4; r.scale.set(w / 1.4142, 1, d / 1.4142);
      r.position.set(0, y + h / 2, z); r.castShadow = true; gg.add(r);
    };
    // 渡櫓門 (t = 0): 石の橋台 2 つ (通路の幅 4 m) と、その上の白壁の櫓・瓦屋根。石垣 (左右へ 12 m)
    for (const sx of [-1, 1]) box(7, 8.0, 8.2, sx * 5.5, 1.2, 0, wall, gg);        // y -2.8〜5.2 → 通路の高さ 5.2 m
    for (const sx of [-1, 1]) box(12, 6.5, 3.2, sx * 15, -0.35, 0.2, wall, gg);     // 左右の石垣
    box(18, 3.8, 8, 0, 7.1, 0, plaster, gg);                                        // 櫓の白壁 (y 5.2〜9.0)
    box(4.4, 0.4, 8.2, 0, 5.2, 0, wood, gg);                                        // 通路の天井・梁
    hip(21, 11, 3.2, 9.0, 0);
    // 高麗門 (t = -15): 本柱 2 本 (幅 4 m) と控え柱・屋根。両脇の石垣 (8 m)
    for (const sx of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 5.6, 10), wood); p.position.set(sx * 2.2, 2.8, -15); p.castShadow = true; gg.add(p); }
    box(5.8, 0.5, 2.6, 0, 5.6, -15, wood, gg);
    hip(7.4, 3.8, 1.6, 5.85, -15);
    for (const sx of [-1, 1]) { box(8, 4.6, 2.4, sx * 7, -0.3, -15, wall, gg); }
    for (const sx of [-1, 1]) { box(3.4, 0.4, 1.8, sx * 3.7, 3.6, -15, wood, gg); }
    for (const sx of [-1, 1]) gcol.push({ s: sx * 5.5, t: 0, w: 7, d: 8.2, h: 5.2 });
    for (const sx of [-1, 1]) gcol.push({ s: sx * 15, t: 0.2, w: 12, d: 3.2, h: 2.8 });
    for (const sx of [-1, 1]) gcol.push({ s: sx * 7, t: -15, w: 8, d: 2.4, h: 2.0 });
    for (const sx of [-1, 1]) gcol.push({ s: sx * 2.2, t: -15, circle: 0.35, h: 5.6 });
  }

  // ---------- 当たり判定 (地図の座標。本体の座標 (s = +x 左、t = +z 前) から) ----------
  const sn = Math.sin(lm.yaw), cs = Math.cos(lm.yaw);
  const W = (lx, lz) => [lm.x + cs * lx + sn * lz, lm.z - sn * lx + cs * lz];
  const rect = (cx, cz, w, d, ry = 0) => {
    const c2 = Math.cos(ry), s2 = Math.sin(ry);
    return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([a, b]) => W(cx + c2 * a + s2 * b, cz - s2 * a + c2 * b));
  };
  const gy = lm.gy;
  const col = { poly: [], line: [], circle: [] };
  col.poly.push([octXZ(63).map(([x, z]) => W(x, z)), gy - 5, gy + 0.1]);                     // 本体の周りの石畳 (地形の区間より先に立てる)
  col.poly.push([[[-62, 54.5], [50, 54.5], [50, 100.5], [-62, 100.5]].map(([a, b]) => W(a, b)), gy - 5, gy + 0.1]);   // 正面の広場
  col.poly.push([octXZ(53.6).map(([x, z]) => W(x, z)), gy - 5, gy + 1.2]);                   // 台座
  col.poly.push([octXZ(49.5).map(([x, z]) => W(x, z)), gy - 5, gy + 44]);                    // 本体 (ガラスの壁より内側。庇の下は通れる)
  for (let i = 0; i < 4; i++) col.poly.push([rect(0, 55.2 + 1.6 * i, 34, 1.6), gy - 5, gy + 0.9 - 0.3 * i]);   // 階段 (1 段ずつ上れる)
  for (const sx of [-1, 1]) col.poly.push([rect(sx * 29, 58.0, 14, 2.4), gy - 5, gy + 1.6]);  // 植え込み
  if (ex) {
    const gs = Math.sin(ex.yaw), gc = Math.cos(ex.yaw), gb = gy + ex.dy;
    const G = (ls, lt) => W(ex.s + gc * ls + gs * lt, ex.t - gs * ls + gc * lt);
    for (const q of gcol) {
      if (q.circle) { const [x, z] = G(q.s, q.t); col.circle.push([x, z, q.circle, gb - 3, gb + q.h]); continue; }
      const pts = [[-q.w / 2, -q.d / 2], [q.w / 2, -q.d / 2], [q.w / 2, q.d / 2], [-q.w / 2, q.d / 2]].map(([a, b]) => G(q.s + a, q.t + b));
      col.poly.push([pts, gb - 5, gb + q.h]);
    }
  }
  world.addColliders(col, true);
  g.userData.counts = { colliders: col.poly.length + col.circle.length };
  return g;
}
