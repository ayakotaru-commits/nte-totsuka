// 延ばした先の駅の駅舎と駅前 (rail_ext の stations[].site。舞浜駅の、高架の下の改札と北口)。
// 配置は data/rail_ext_config.json の site (tools/rail_ext.py が駅の向きの座標 frame と地面の高さを足して index.json に入れる)。
// 座標は駅の向き: s = ホームの中心線の向き (m)、t = 進む向きの左 (m)、原点はホームの中央。高さ: G = 地面、F = 改札の階、PY = ホームの上面。
// 作るもの: 高架の下の改札の中 (床・壁・天井・照明・柱)、ホームへの階段 (歩いて上り下りできる) とエスカレーター (見た目だけ)、
// 北口の建物 (改札機・窓口・券売機・案内・駅名の白い帯)、屋根付きのデッキと丸いバルコニー、地上への階段、
// 地上の広場 (車の回る島・タクシーとバスの乗り場・時計塔・街灯・木)、東の低い建物 (1 階に店)。
// 当たり判定は world.addColliders (床は上に乗れる多角形、壁・手すりは線、柱は円)。ホームの床の穴 (階段の口) は railext.js が siteCut で抜く。
import { TreeLayer } from '../trees.js';
import * as THREE from 'three';
import { canvasTexture } from './util.js';

const RUN = 0.3, LANDING = 1.7;   // 階段の踏み面の奥行きと踊り場
const STAIR_W = [-2.3, 0.6], ESC_W = [0.8, 2.25], HOLE_T = 2.45;   // 階段・エスカレーターの幅 (t)、ホームの穴の半幅
const RAIL_H = 1.05;

// 駅の向きの座標 (frame は rail_ext.py の site_frames)
export function siteFrame(st) {
  const f = st.site && st.site.frame;
  if (!f) return null;
  return {
    ...f,
    xz: (s, t) => [f.cx + f.sx * s + f.nx * t, f.cz + f.sz * s + f.nz * t],
    st: (x, z) => [(x - f.cx) * f.sx + (z - f.cz) * f.sz, (x - f.cx) * f.nx + (z - f.cz) * f.nz],
  };
}

// ホームへの階段の段の数と長さ (ホームの上面 PY から改札の階 F まで)
function stairPlan(PY, F) {
  const n = Math.max(8, Math.round((PY - F) / 0.17)), h = (PY - F) / n, half = n >> 1;
  const D = (k) => (k <= half ? (k - 1) * RUN : (half - 1) * RUN + LANDING + (k - half - 1) * RUN);   // 踏み面 k (1..n) の始まり
  const len = (k) => (k === half ? LANDING : RUN);
  return { n, h, D, len, L: D(n) + RUN };
}

// 地図のワープ先 (北口の広場。車の輪の西、デッキからの階段の下の先): { x, y, z, face }
export function siteSpot(st) {
  const fr = siteFrame(st);
  if (!fr) return null;
  if (st.site.kind === 'bridge') {   // 橋上駅舎 (大船): 西口の階段の下の舗装。階段 (北) の方を向く
    const [a0, a1, b0, b1] = st.site.apron, [x, z] = fr.xz((a0 + a1) / 2 + 2, (b0 + b1) / 2);
    return { x, y: fr.gw + 0.12, z, face: Math.atan2(-fr.sx, -fr.sz) };
  }
  if (st.site.kind === 'ground') {   // 地上の頭端式の駅 (片瀬江ノ島): 駅前の広場の、出口の前。駅舎 (北西) の方を向く
    const [p0, p1, q0, q1] = st.site.plaza, [x, z] = fr.xz(p0 + (p1 - p0) * 0.3, (q0 + q1) / 2);
    return { x, y: fr.gy + 0.12, z, face: Math.atan2(-fr.sx, -fr.sz) };
  }
  const [ps0, , , pt1] = st.site.plaza, [ls, , lr] = st.site.loop;
  const [x, z] = fr.xz((ps0 + ls - lr - 6) / 2 + 2, pt1 - 3);
  return { x, y: fr.gy + 0.12, z, face: Math.atan2(-fr.sx, -fr.sz) };
}

// 地図のワープ先 (南口のロータリー。デッキからの階段の下): { x, y, z, face }
export function siteSpotSouth(st) {
  const fr = siteFrame(st), so = st.site && st.site.south;
  if (!fr || !so) return null;
  const q = so.gstairs[so.gstairs.length - 1], [x, z] = fr.xz(q[0] + q[1] * 12, (q[2] + q[3]) / 2);
  return { x, y: fr.gy + 0.12, z, face: Math.atan2(fr.nx, fr.nz) };
}

// ホームの床の穴 (階段の口): [{ s0, s1, t0, t1, a, d }]
export function siteHoles(st) {
  const f = st.site && st.site.frame;
  if (!f) return [];
  const F = f.gy + st.site.floor, { L } = stairPlan(f.py, F);
  return (st.site.stairs || []).map(([a, d]) => ({ s0: Math.min(a, a + d * L), s1: Math.max(a, a + d * L), t0: -HOLE_T, t1: HOLE_T, a, d }));
}

// ホームの床の四角 (縁の点 l0, r0 → l1, r1) から穴を抜いた残り: 四角の一覧 [[x, z, u] × 4] (u = l0→l1 の割合。高さの補間用)。穴にかからなければ null
export function siteCut(st) {
  return cutter(siteFrame(st), siteHoles(st));
}

// 地下駅 (kind: underground) の箱の天井の穴 (ホームからの階段が天井を抜ける所): [{ s0, s1, t0, t1 }]
// ホームの上面の高さ (駅の向きの s で。ホームは坂になっている: 九段下は東の端と西の端で 6 m 違う)
function platY(st, f, s) {
  const pf = st.platforms[0], pts = pf.left.map((l, k) => [((l[0] + pf.right[k][0]) / 2 - f.cx) * f.sx + ((l[1] + pf.right[k][1]) / 2 - f.cz) * f.sz, pf.y[k]]);
  if (pts[0][0] > pts[pts.length - 1][0]) pts.reverse();
  if (s <= pts[0][0]) return pts[0][1];
  for (let k = 0; k + 1 < pts.length; k++) if (s <= pts[k + 1][0]) return pts[k][1] + (pts[k + 1][1] - pts[k][1]) * (s - pts[k][0]) / (pts[k + 1][0] - pts[k][0]);
  return pts[pts.length - 1][1];
}
// ホームからの階段 (上 = 改札階 F、下 = ホーム yB。長さ L)
function pstairPlan(st, f) {
  const F = f.gy - st.site.cdepth, sTop = st.site.pstair[0];
  let L = stairPlan(F, f.py).L, yB = f.py;
  for (let i = 0; i < 4; i++) { yB = platY(st, f, sTop - L); L = stairPlan(F, yB).L; }
  return { F, yB, L };
}
export function siteCeilHoles(st) {
  const f = st.site && st.site.frame;
  if (!f || st.site.kind !== 'underground') return [];
  const [sTop, tc, w] = st.site.pstair, pl = pstairPlan(st, f);
  return [{ s0: sTop - pl.L, s1: sTop + 0.2, t0: tc - w / 2 - 0.3, t1: tc + w / 2 + 0.3 }];
}
export function siteCeilCut(st) {
  return cutter(siteFrame(st), siteCeilHoles(st));
}

function cutter(fr, holes) {
  if (!fr || !holes.length) return null;
  return (l0, r0, l1, r1) => {
    const m0 = fr.st((l0[0] + r0[0]) / 2, (l0[1] + r0[1]) / 2)[0], m1 = fr.st((l1[0] + r1[0]) / 2, (l1[1] + r1[1]) / 2)[0];
    const lo = Math.min(m0, m1), hi = Math.max(m0, m1);
    const hit = holes.filter((h) => h.s1 > lo && h.s0 < hi);
    if (!hit.length) return null;
    const uOf = (s) => Math.max(0, Math.min(1, (s - m0) / (m1 - m0)));
    const cuts = [0, 1];
    for (const h of hit) cuts.push(uOf(h.s0), uOf(h.s1));
    cuts.sort((a, b) => a - b);
    const L = (u) => [l0[0] + (l1[0] - l0[0]) * u, l0[1] + (l1[1] - l0[1]) * u], R = (u) => [r0[0] + (r1[0] - r0[0]) * u, r0[1] + (r1[1] - r0[1]) * u];
    const at = (u, t) => {   // 左の縁 → 右の縁の線の上で、t の所
      const a = L(u), b = R(u), ta = fr.st(...a)[1], tb = fr.st(...b)[1], w = Math.max(0, Math.min(1, (ta - t) / (ta - tb)));
      return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, u];
    };
    const out = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const ua = cuts[i], ub = cuts[i + 1];
      if (ub - ua < 1e-4) continue;
      const sm = fr.st(...L((ua + ub) / 2).map((v, j) => (v + R((ua + ub) / 2)[j]) / 2))[0];
      const h = hit.find((q) => sm > q.s0 && sm < q.s1);
      if (!h) { out.push([[...L(ua), ua], [...R(ua), ua], [...R(ub), ub], [...L(ub), ub]]); continue; }
      const A = fr.st(...L(ua))[1] >= fr.st(...R(ua))[1] ? L : R, B = A === L ? R : L;   // t の大きい縁 A (北)・小さい縁 B (縁の左右はホームごとに違う)
      out.push([[...A(ua), ua], at(ua, h.t1), at(ub, h.t1), [...A(ub), ub]]);   // 穴の t の大きい側の帯
      out.push([at(ua, h.t0), [...B(ua), ua], [...B(ub), ub], at(ub, h.t0)]);   // 穴の t の小さい側の帯
    }
    return out;
  };
}

// 地下の駅の出入口の範囲 (site.clear = [s0, s1, t0, t1]) の中か。地下駅でなければ null
export function siteClearTest(st) {
  const fr = st.site && st.site.kind === 'underground' && st.site.clear && siteFrame(st);
  if (!fr) return null;
  const [s0, s1, t0, t1] = st.site.clear;
  return (x, z) => { const [s, t] = fr.st(x, z); return s > s0 - 1 && s < s1 + 1 && t > t0 - 1 && t < t1 + 1; };
}

// (x, z) がホームの穴 (と縁から pad m) にかかるか (屋根の柱・ベンチ・駅名標を置かない)
export function siteBlocked(st, pad = 1.0) {
  const fr = siteFrame(st), holes = siteHoles(st), bl = (st.site && st.site.blocked) || [];   // blocked: 橋上駅舎のホームの階段の範囲 [s0, s1, t0, t1]
  if (!fr || (!holes.length && !bl.length)) return () => false;
  return (x, z) => {
    const [s, t] = fr.st(x, z);
    return holes.some((h) => s > h.s0 - pad && s < h.s1 + pad && t > h.t0 - pad && t < h.t1 + pad)
      || bl.some(([s0, s1, t0, t1]) => s > s0 - pad && s < s1 + pad && t > t0 - pad && t < t1 + pad);
  };
}

// 頂点の色つきの形を組み立てる (面は両面。法線は向きの目安 hint で決める)
class CB {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, col, hint) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1; n = n.map((v) => v / l);
    if (hint && n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) { n = n.map((v) => -v); [b, c] = [c, b]; }
    this.p.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) { this.n.push(...n); this.c.push(col.r, col.g, col.b); }
  }
  quad(a, b, c, d, col, hint) { this.tri(a, b, c, col, hint); this.tri(a, c, d, col, hint); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

const C = (h) => new THREE.Color(h);
const COL = {
  tile: C('#ece5d6'), tileD: C('#d9cfbd'), band: C('#2f9a5c'), stone: C('#a79f93'), white: C('#f3f2ee'), ceil: C('#eeece6'),
  floor: C('#d6c7ad'), floorD: C('#bfae92'), tactile: C('#e2b733'), salmon: C('#d6ab92'), glass: C('#9fb8bf'), dark: C('#4a4640'),
  steel: C('#b7bbbf'), black: C('#26282b'), green: C('#2f9a5c'), step: C('#8f8b84'), nose: C('#d4b34a'), asphalt: C('#5b5d60'),
  pave: C('#b8a58c'), conc: C('#b9b6ae'), granite: C('#c3c1bb'), graniteD: C('#a9a7a1'), tact: C('#e2b733'), paveD: C('#a38f76'), curb: C('#c9c5bc'), grass: C('#6f8a4e'), wing: C('#e6dfd0'), awning: C('#2e5a45'),
  shop: C('#6f8790'), lamp: C('#fff6dc'), post: C('#8e8a82'), lattice: C('#4b463f'), taxi: C('#1d2023'), roofL: C('#f2f2ea'),
};

// 地面の穴 (地下の駅の出入口の階段の口。地形・道路は地下からは裏が見えないだけで、上からは階段を覆ってしまう)。
// 回転した長方形 (中心 cx,cz・s の向き sx,sz・t の向き nx,nz・半分の長さ hs,ht) を最大 4 つ。材質に patchHoles をかけると、その中の面を描かない。
const HOLE_A = [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 1, 0)), HOLE_B = [0, 1, 2, 3].map(() => new THREE.Vector4(0, 1, 0, 0));
let holeN = 0;
function addSurfaceHole(cx, cz, fr, hs, ht) {
  if (holeN >= HOLE_A.length) return;
  HOLE_A[holeN].set(cx, cz, fr.sx, fr.sz); HOLE_B[holeN].set(fr.nx, fr.nz, hs, ht); holeN++;
}
export function patchHoles(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uHoleA = { value: HOLE_A }; sh.uniforms.uHoleB = { value: HOLE_B };
    sh.vertexShader = 'varying vec3 vHolePos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vHolePos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vHolePos;\nuniform vec4 uHoleA[4];\nuniform vec4 uHoleB[4];\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      for (int i = 0; i < 4; i++) {
        vec2 d = vHolePos.xz - uHoleA[i].xy;
        float u = dot(d, uHoleA[i].zw), v = dot(d, uHoleB[i].xy);
        if (uHoleB[i].z > 0.0 && abs(u) < uHoleB[i].z && abs(v) < uHoleB[i].w) discard;
      }`);
  };
  mat.customProgramCacheKey = () => 'surfaceHoles';
  return mat;
}

export function buildStationSite(st, world) {
  const site = st.site, fr = siteFrame(st);
  const g = new THREE.Group();
  g.name = 'ext_station_site_' + st.name;
  if (!fr) return g;
  if (site.kind === 'bridge') return buildBridgeSite(st, world);
  if (site.kind === 'underground') return buildUndergroundSite(st, world);
  if (site.kind === 'ground') return buildGroundSite(st, world);
  const G = fr.gy, F = G + site.floor, PY = fr.py, CEIL = PY - 2.8, HALL_C = F + 3.6;
  const S = new CB(), IN = new CB(), GL = new CB();   // 外 (日の光)・中 (照明)・ガラス
  const col = { poly: [], line: [], circle: [] };
  const P = (s, t, y) => { const [x, z] = fr.xz(s, t); return [x, y, z]; };
  const SD = [fr.sx, 0, fr.sz], TD = [fr.nx, 0, fr.nz], UP = [0, 1, 0], DN = [0, -1, 0], neg = (v) => v.map((q) => -q);
  const ring = (s0, s1, t0, t1) => [fr.xz(s0, t0), fr.xz(s1, t0), fr.xz(s1, t1), fr.xz(s0, t1)];
  // 箱 (s, t の向きにそろった直方体)。faces: 省く面の名前 (例 'b' = 底)
  const box = (B, s0, s1, t0, t1, y0, y1, c, skip = '', cTop = c) => {
    if (!skip.includes('u')) B.quad(P(s0, t0, y1), P(s1, t0, y1), P(s1, t1, y1), P(s0, t1, y1), cTop, UP);
    if (!skip.includes('b')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t1, y0), P(s0, t1, y0), c, DN);
    if (!skip.includes('s')) B.quad(P(s0, t0, y0), P(s0, t1, y0), P(s0, t1, y1), P(s0, t0, y1), c, neg(SD));
    if (!skip.includes('S')) B.quad(P(s1, t0, y0), P(s1, t1, y0), P(s1, t1, y1), P(s1, t0, y1), c, SD);
    if (!skip.includes('t')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t0, y1), P(s0, t0, y1), c, neg(TD));
    if (!skip.includes('T')) B.quad(P(s0, t1, y0), P(s1, t1, y0), P(s1, t1, y1), P(s0, t1, y1), c, TD);
  };
  const hq = (B, s0, s1, t0, t1, y, c, down = false) => B.quad(P(s0, t0, y), P(s1, t0, y), P(s1, t1, y), P(s0, t1, y), c, down ? DN : UP);
  // 縦の壁 (線 (s0, t0)-(s1, t1)、厚さなし)。内側用の色の帯 (腰の石・緑の線・タイル)
  const wallBands = (B, s0, t0, s1, t1, y0, y1, hint) => {
    const q = (a, b, c) => { if (b > a) B.quad(P(s0, t0, a), P(s1, t1, a), P(s1, t1, b), P(s0, t0, b), c, hint); };
    const m = Math.min(y1, y0 + 0.9);
    q(y0, m, COL.stone); q(m, Math.min(y1, m + 0.12), COL.band); q(Math.min(y1, m + 0.12), y1, COL.tile);
  };
  const cyl = (B, s, t, r, y0, y1, c, seg = 10) => {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      const p0 = [s + Math.cos(a0) * r, t + Math.sin(a0) * r], p1 = [s + Math.cos(a1) * r, t + Math.sin(a1) * r], am = (a0 + a1) / 2;
      const hint = [fr.sx * Math.cos(am) + fr.nx * Math.sin(am), 0, fr.sz * Math.cos(am) + fr.nz * Math.sin(am)];
      B.quad(P(...p0, y0), P(...p1, y0), P(...p1, y1), P(...p0, y1), c, hint);
    }
  };
  const disk = (B, s, t, r, y, c, a0 = 0, a1 = Math.PI * 2, seg = 24) => {
    for (let i = 0; i < seg; i++) {
      const u0 = a0 + (a1 - a0) * i / seg, u1 = a0 + (a1 - a0) * (i + 1) / seg;
      B.tri(P(s, t, y), P(s + Math.cos(u0) * r, t + Math.sin(u0) * r, y), P(s + Math.cos(u1) * r, t + Math.sin(u1) * r, y), c, UP);
    }
  };
  // 当たり判定
  const solid = (s0, s1, t0, t1, y0, y1) => col.poly.push([ring(s0, s1, t0, t1), y0, y1]);
  const wallC = (s0, t0, s1, t1, y0, h, hw = 0.12) => { const [x0, z0] = fr.xz(s0, t0), [x1, z1] = fr.xz(s1, t1); col.line.push([hw, h, x0, z0, y0, x1, z1, y0]); };
  const postC = (s, t, r, y0, y1) => { const [x, z] = fr.xz(s, t); col.circle.push([x, z, r, y0, y1]); };
  // 文字の板 (t の向き +1 / -1 の面に向けて)。中心 (s, t, y)、幅 w、高さ h
  const signs = [];
  const sign = (draw, cw, ch, s, t, y, w, h, face = 1, along = false, lit = false) => {
    const tex = canvasTexture(cw, ch, draw);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lit ? new THREE.MeshBasicMaterial({ map: tex }) : new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }));
    const [x, z] = fr.xz(s, t);
    m.position.set(x, y, z);
    const dir = along ? [fr.sx * face, fr.sz * face] : [fr.nx * face, fr.nz * face];
    m.rotation.y = Math.atan2(dir[0], dir[1]);
    m.name = 'ext_site_sign';
    signs.push(m);
    return m;
  };
  const text = (lines, bg, fg, cw = 512, ch = 128) => (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
    lines.forEach(([str, size, y, color, x = w / 2, align = 'center']) => { c.font = `bold ${size}px sans-serif`; c.fillStyle = color || fg; c.textAlign = align; c.fillText(str, x, y); });
  };

  // ================= 高架の下の改札の中 (concourse) =================
  const [cs0, cs1, ct0, ct1] = site.concourse, [hs0, hs1, ht0, ht1] = site.hall;
  const holes = siteHoles(st);
  // 1 階の部分 (地面 → 改札の階の床): 外から見ると壁。当たり判定も中身の詰まった箱
  box(S, cs0, cs1, ct0, ct1, G - 0.5, F, COL.tileD, 'u');
  box(S, hs0, hs1, ht0, ht1, G - 0.5, F, COL.tileD, 'u');
  solid(cs0, cs1, ct0, ct1, G - 1, F); solid(hs0, hs1, ht0, ht1, G - 1, F);
  // 1 階の外壁の目地 (柱の割り付け) と腰の石
  for (const [t, hint] of [[ct0, neg(TD)], [ct1, TD]]) {
    for (let s = cs0; s < cs1; s += 8) {
      const e = Math.min(cs1, s + 8), tt = t + (t < 0 ? -0.02 : 0.02);
      if (t > 0 && s >= hs0 - 8 && e > hs0) continue;
      S.quad(P(s, tt, G), P(s + 0.6, tt, G), P(s + 0.6, tt, F - 0.4), P(s, tt, F - 0.4), COL.stone, hint);
      S.quad(P(s + 0.6, tt, G), P(e, tt, G), P(e, tt, G + 0.6), P(s + 0.6, tt, G + 0.6), COL.stone, hint);
    }
  }
  // 床 (タイル。点字ブロックの線)
  const floorRects = [[cs0, cs1, ct0, ct1], [hs0, hs1, ht0, ht1]];
  for (const [s0, s1, t0, t1] of floorRects) hq(IN, s0, s1, t0, t1, F + 0.005, COL.floor);
  hq(IN, cs0 + 2, cs1 - 2, 3.0, 3.3, F + 0.015, COL.tactile);
  hq(IN, cs0 + 2, cs1 - 2, -3.3, -3.0, F + 0.015, COL.tactile);
  // 壁: 南 (t0) の全体、西・東の端、北 (t1) の北口の建物より西
  const SO = site.south;   // 南口 (あれば南の壁に開きを作る)
  const southWall = SO ? [[cs0, ct0, SO.open[0], ct0, TD], [SO.open[1], ct0, cs1, ct0, TD]] : [[cs0, ct0, cs1, ct0, TD]];
  const walls = [...southWall, [cs0, ct0, cs0, ct1, SD], [cs1, ct0, cs1, ht0, neg(SD)], [cs0, ct1, hs0, ct1, neg(TD)]];
  for (const [s0, t0, s1, t1, hint] of walls) {
    wallBands(IN, s0, t0, s1, t1, F, CEIL, hint);
    S.quad(P(s0, t0, F), P(s1, t1, F), P(s1, t1, PY - 2.75), P(s0, t0, PY - 2.75), COL.tile, neg(hint));   // 外の面
    wallC(s0, t0, s1, t1, F, CEIL - F + 0.5, 0.15);
  }
  // 天井 (階段の口を抜く) と照明
  const ceilRects = [];
  {
    const cuts = [cs0, cs1, ...holes.flatMap((h) => [h.s0, h.s1])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i], b = cuts[i + 1];
      if (b - a < 0.01) continue;
      const h = holes.find((q) => (a + b) / 2 > q.s0 && (a + b) / 2 < q.s1);
      if (h) { ceilRects.push([a, b, ct0, h.t0], [a, b, h.t1, ct1]); } else ceilRects.push([a, b, ct0, ct1]);
    }
  }
  const CEILM = new CB();
  for (const r of ceilRects) { hq(CEILM, ...r, CEIL, COL.ceil, true); hq(S, ...r, CEIL + 0.02, COL.tileD); }
  const lamps = [];
  for (let s = cs0 + 3; s < cs1 - 2; s += 6) for (const t of [-7.5, 7.5, -4.2, 4.2]) {
    if (holes.some((h) => s > h.s0 - 1 && s < h.s1 + 1 && Math.abs(t) < 5)) continue;
    lamps.push([s, t, CEIL - 0.03, 2.2, 0.35]);
  }
  // 柱 (高架を支える。丸い柱、薄いサーモン色)
  for (let s = cs0 + 6; s < cs1 - 3; s += 12) for (const t of [-7.6, 7.6]) {
    cyl(IN, s, t, 0.45, F, CEIL, COL.salmon, 14);
    postC(s, t, 0.45, F, CEIL);
  }
  // 案内の板 (階段の下ごとに「ホーム」)
  for (const h of holes) {
    const sb = h.a + h.d * (h.s1 - h.s0);   // 階段の下の端
    sign(text([['京葉線 ホーム', 44, 46, '#fff'], ['東京・蘇我 方面 ↑', 34, 98, '#ffd84a']], '#1d2a3a', '#fff'), 512, 128, sb + h.d * 1.2, -0.85, F + 2.6, 2.4, 0.6, 1, true, true).rotation.y += h.d < 0 ? 0 : Math.PI;
  }

  // ================= ホームへの階段 (4 か所) =================
  const plan = stairPlan(PY, F);
  for (const h of holes) {
    const { a, d } = h;
    const sAt = (D) => a + d * D;
    for (let k = 1; k <= plan.n; k++) {
      const y = PY - k * plan.h, A = sAt(plan.D(k)), B = sAt(plan.D(k) + plan.len(k)), s0 = Math.min(A, B), s1 = Math.max(A, B);
      box(IN, s0, s1, STAIR_W[0], STAIR_W[1], F, y, COL.step, 'b', COL.tileD);
      hq(IN, d > 0 ? s0 : s1 - 0.06, d > 0 ? s0 + 0.06 : s1, STAIR_W[0], STAIR_W[1], y + 0.004, COL.nose);
      solid(s0, s1, STAIR_W[0], STAIR_W[1], y - 0.3, y);
    }
    // エスカレーター (見た目だけ): 斜めの面と、両側のガラスの手すり
    const e0 = sAt(0), e1 = sAt(plan.L);
    IN.quad(P(e0, ESC_W[0], PY), P(e0, ESC_W[1], PY), P(e1, ESC_W[1], F), P(e1, ESC_W[0], F), COL.dark, UP);
    for (const t of ESC_W) {
      GL.quad(P(e0, t, PY), P(e1, t, F), P(e1, t, F + 1.0), P(e0, t, PY + 1.0), COL.glass, TD);
      IN.quad(P(e0, t, PY + 0.95), P(e1, t, F + 0.95), P(e1, t, F + 1.05), P(e0, t, PY + 1.05), COL.black, UP);
    }
    // 囲いの壁: 両側 (改札の階 → ホームの上の手すりの高さ)、上の端の下 (改札の階)、ホームの上の下の端 (手すり)
    const sMin = Math.min(e0, e1), sMax = Math.max(e0, e1);
    for (const [t, hint] of [[-HOLE_T + 0.1, neg(TD)], [HOLE_T - 0.1, TD]]) {
      wallBands(IN, sMin, t, sMax, t, F, PY - 0.3, hint);
      wallBands(IN, sMin, t, sMax, t, F, PY - 0.3, neg(hint));
      GL.quad(P(sMin, t, PY), P(sMax, t, PY), P(sMax, t, PY + RAIL_H), P(sMin, t, PY + RAIL_H), COL.glass, hint);
      IN.quad(P(sMin, t, PY + RAIL_H - 0.06), P(sMax, t, PY + RAIL_H - 0.06), P(sMax, t, PY + RAIL_H), P(sMin, t, PY + RAIL_H), COL.steel, UP);
      wallC(sMin, t, sMax, t, F, PY - F + RAIL_H, 0.1);
    }
    wallBands(IN, e0, -HOLE_T, e0, HOLE_T, F, PY - 0.3, d > 0 ? neg(SD) : SD);
    wallC(e0, -HOLE_T, e0, HOLE_T, F, PY - 0.4 - F, 0.1);
    GL.quad(P(e1, -HOLE_T, PY), P(e1, HOLE_T, PY), P(e1, HOLE_T, PY + RAIL_H), P(e1, -HOLE_T, PY + RAIL_H), COL.glass, d > 0 ? SD : neg(SD));
    wallC(e1, -HOLE_T, e1, HOLE_T, PY, RAIL_H, 0.1);
    // 階段とエスカレーターの仕切り (通れない)、エスカレーターの上下の口
    wallC(e0, STAIR_W[1] + 0.1, e1, STAIR_W[1] + 0.1, F, PY - F + RAIL_H, 0.08);
    wallC(e0, ESC_W[0], e0, ESC_W[1], PY, RAIL_H, 0.15);
    wallC(e1, ESC_W[0], e1, ESC_W[1], F, RAIL_H, 0.15);
    // 階段の真ん中の手すり
    IN.quad(P(e0, -0.85, PY + 0.85), P(e1, -0.85, F + 0.85), P(e1, -0.85, F + 0.9), P(e0, -0.85, PY + 0.9), COL.steel, TD);
  }

  // ================= 北口の建物 (hall) =================
  const [gs0, gs1, gt] = site.gates, [os0, os1, ot0, ot1] = site.office;
  // 2 階の上の部分 (改札の階の天井 → ホームの 1 m 下。北の面は白い帯に駅名)。屋上は灰色で、縁に低い立ち上がり
  const HTOP = PY - 1.0;
  box(S, hs0, hs1, ht0 + 1.5, ht1, HALL_C, HTOP, COL.white, '', COL.tileD);
  box(S, hs0, hs1, ht1 - 0.3, ht1, HTOP, HTOP + 0.6, COL.white, 'b');
  hq(IN, hs0, hs1, ht0, ht1, HALL_C - 0.01, COL.ceil, true);
  for (let s = hs0 + 3; s < hs1 - 2; s += 5) for (const t of [ht0 + 3, (ht0 + ht1) / 2 + 1, ht1 - 2.5]) lamps.push([s, t, HALL_C - 0.04, 1.8, 0.5]);
  sign(text([['JR', 70, 64, '#2f9a5c', 70], ['舞浜駅', 76, 64, '#3a3a3a', 300], ['Maihama Station', 40, 66, '#3a3a3a', 640, 'left']], '#f6f6f2', '#333', 1024, 128),
    1024, 128, hs0 + 17, ht1 + 0.03, (HALL_C + HTOP) / 2 + 0.3, 16, 2.0, 1, false, true);
  // 壁 (北口の建物の改札の階): 西 (バルコニーへの口を残す)、東、北 (デッキへの口)
  const [bs, bt, br] = site.balcony;
  const hallWalls = [[hs0, ht0, hs0, bt - br * 0.85, SD], [hs1, ht0, hs1, ht1, neg(SD)], [hs0, ht1, gs0 - 6, ht1, neg(TD)], [os1 - 10, ht1, hs1, ht1, neg(TD)]];
  for (const [s0, t0, s1, t1, hint] of hallWalls) {
    wallBands(IN, s0, t0, s1, t1, F, HALL_C, hint);
    S.quad(P(s0, t0, F), P(s1, t1, F), P(s1, t1, HALL_C), P(s0, t0, HALL_C), COL.tile, neg(hint));
    wallC(s0, t0, s1, t1, F, HALL_C - F, 0.15);
  }
  // 北の口の上のはり (白)
  box(S, gs0 - 6, os1 - 10, ht1 - 0.3, ht1, HALL_C - 0.6, HALL_C, COL.white);
  // 改札の中と外の仕切り (ガラス)、改札機
  for (const [s0, s1] of [[hs0, gs0], [gs1, os0]]) {
    GL.quad(P(s0, gt, F), P(s1, gt, F), P(s1, gt, F + 2.1), P(s0, gt, F + 2.1), COL.glass, TD);
    box(IN, s0, s1, gt - 0.05, gt + 0.05, F, F + 0.25, COL.steel);
    wallC(s0, gt, s1, gt, F, 2.1, 0.08);
  }
  const NG = Math.round((gs1 - gs0) / 0.95);
  for (let i = 0; i <= NG; i++) {
    const s = gs0 + (gs1 - gs0) * i / NG, w = 0.16;
    box(IN, s - w, s + w, gt - 0.9, gt + 0.9, F, F + 1.0, COL.steel, 'b', COL.black);
    box(IN, s - w - 0.01, s + w + 0.01, gt - 0.2, gt + 0.2, F + 0.55, F + 0.8, COL.green, 'b');
    col.poly.push([ring(s - w, s + w, gt - 0.9, gt + 0.9), F, F + 1.0]);
  }
  // 改札の上の案内 (緑の「北口」) と発車案内
  sign(text([['JR', 54, 64, '#fff', 60], ['舞浜駅  北口', 58, 50, '#fff', 300], ['Maihama Station  North Exit', 26, 100, '#fff', 300]], '#2f9a5c', '#fff', 640, 128),
    640, 128, (gs0 + gs1) / 2, gt + 0.3, F + 2.75, 3.4, 0.68, 1, false, true);
  sign(text([['京葉線 発車案内', 30, 26, '#fff'], ['普通 蘇我      ', 30, 70, '#ffa040'], ['快速 東京      ', 30, 108, '#ffa040']], '#111', '#fff', 512, 128),
    512, 128, (gs0 + gs1) / 2, gt - 0.3, F + 2.75, 2.4, 0.6, -1, false, true);
  // 窓口と券売機
  box(IN, os0, os1, ot0, ot1, F, HALL_C, COL.tile, 'b');
  solid(os0, os1, ot0, ot1, F - 0.5, HALL_C);
  GL.quad(P(os0 - 0.01, ot0 + 1, F + 1.0), P(os0 - 0.01, ot1 - 1, F + 1.0), P(os0 - 0.01, ot1 - 1, F + 2.2), P(os0 - 0.01, ot0 + 1, F + 2.2), COL.glass, neg(SD));
  box(IN, os0 - 0.4, os0, ot0 + 1, ot1 - 1, F, F + 1.0, COL.tileD);
  for (let i = 0; i < 4; i++) {
    const s = os0 + 1.2 + i * 1.1;
    box(IN, s, s + 0.9, ot1, ot1 + 0.6, F, F + 1.75, COL.steel, 'b', COL.dark);
    hq(IN, s + 0.1, s + 0.8, ot1 + 0.6, ot1 + 0.61, F + 1.2, COL.dark);
  }
  solid(os0 + 1.2, os0 + 5.6, ot1, ot1 + 0.6, F - 0.5, F + 1.75);
  sign(text([['きっぷうりば', 54, 50, '#fff'], ['Tickets', 30, 100, '#fff']], '#1f5fae', '#fff', 512, 128), 512, 128, os0 + 3.4, ot1 + 0.02, F + 2.5, 2.4, 0.6, 1, false, true);
  // 掲示 (色の板)
  for (let i = 0; i < 4; i++) {
    const c = ['#d9665b', '#5a8fd8', '#f1c84b', '#7ec49a'][i];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.25), new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
    const [x, z] = fr.xz(hs0 + 0.03, ht0 + 2 + i * 1.4); m.position.set(x, F + 1.6, z); m.rotation.y = Math.atan2(fr.sx, fr.sz); signs.push(m);
  }

  // ================= デッキ (屋根付き) と丸いバルコニー =================
  const [ts0, ts1, tt0, tt1] = site.terrace;
  box(S, ts0 + 7, ts1, tt0, tt1, F - 0.5, F, COL.tileD, '', COL.pave);
  disk(S, bs, bt, br, F, COL.pave, Math.PI / 2, Math.PI * 1.5, 20);
  disk(S, bs, bt, br, F - 0.5, COL.tileD, Math.PI / 2, Math.PI * 1.5, 20);
  hq(S, ts0 + 7, ts1, tt1 - 1.0, tt1 - 0.7, F + 0.01, COL.tactile);
  col.poly.push([ring(ts0 + 7, ts1, tt0, tt1), F - 0.5, F]);
  {
    const arc = [];
    for (let i = 0; i <= 16; i++) { const a = Math.PI / 2 + Math.PI * i / 16; arc.push([bs + Math.cos(a) * br, bt + Math.sin(a) * br]); }
    col.poly.push([arc.map(([s, t]) => fr.xz(s, t)), F - 0.5, F]);
    // 曲面のガラスの手すり
    for (let i = 0; i + 1 < arc.length; i++) {
      const [s0, t0] = arc[i], [s1, t1] = arc[i + 1], hint = [fr.sx * (s0 - bs) + fr.nx * (t0 - bt), 0, fr.sz * (s0 - bs) + fr.nz * (t0 - bt)];
      GL.quad(P(s0, t0, F), P(s1, t1, F), P(s1, t1, F + RAIL_H), P(s0, t0, F + RAIL_H), COL.glass, hint);
      S.quad(P(s0, t0, F + RAIL_H - 0.07), P(s1, t1, F + RAIL_H - 0.07), P(s1, t1, F + RAIL_H), P(s0, t0, F + RAIL_H), COL.salmon, UP);
      S.quad(P(s0, t0, F - 0.5), P(s1, t1, F - 0.5), P(s1, t1, F), P(s0, t0, F), COL.tileD, hint);
      wallC(s0, t0, s1, t1, F, RAIL_H, 0.06);
    }
  }
  // デッキの縁の手すり: 石の柱と格子 (北の縁。東の端は地上への階段の口を残す)
  const [gst, gt0, gt1] = site.gstairs;
  const railSegs = [[bs, tt1, ts1, tt1], [ts1, tt0, ts1, gt0], [ts1, gt1, ts1, tt1]];
  for (const [s0, t0, s1, t1] of railSegs) {
    const L = Math.hypot(s1 - s0, t1 - t0), n = Math.max(1, Math.round(L / 1.8));
    for (let i = 0; i <= n; i++) {
      const s = s0 + (s1 - s0) * i / n, t = t0 + (t1 - t0) * i / n;
      box(S, s - 0.17, s + 0.17, t - 0.17, t + 0.17, F, F + 1.25, COL.post, 'b');
      box(S, s - 0.21, s + 0.21, t - 0.21, t + 0.21, F + 1.25, F + 1.4, COL.post, 'b');
    }
    const hint = s0 === s1 ? SD : TD;
    S.quad(P(s0, t0, F + 0.25), P(s1, t1, F + 0.25), P(s1, t1, F + 1.12), P(s0, t0, F + 1.12), COL.lattice, hint);
    box(S, Math.min(s0, s1) - 0.05, Math.max(s0, s1) + 0.05, Math.min(t0, t1) - 0.05, Math.max(t0, t1) + 0.05, F, F + 0.25, COL.post, 'b');
    wallC(s0, t0, s1, t1, F, 1.3, 0.15);
  }
  // 屋根 (ガラス) と柱 (サーモン色)
  const RY = F + 4.3;
  for (let s = ts0 + 9; s <= ts1 + 0.1; s += 6) {
    cyl(S, s, tt1 - 0.5, 0.2, G, RY, COL.salmon, 10);
    postC(s, tt1 - 0.5, 0.22, G, RY);
    box(S, s - 0.1, s + 0.1, ht1, tt1, RY - 0.25, RY, COL.salmon);
  }
  box(S, ts0 + 9, ts1, tt1 - 0.65, tt1 - 0.35, RY - 0.35, RY, COL.salmon);
  GL.quad(P(ts0 + 9, ht1, RY + 0.02), P(ts1, ht1, RY + 0.02), P(ts1, tt1 + 0.3, RY + 0.25), P(ts0 + 9, tt1 + 0.3, RY + 0.25), COL.glass, UP);
  // デッキの下の 1 階 (北口の建物の北の面): 自販機と扉
  for (let i = 0; i < 3; i++) {
    const s = gs0 + i * 1.15;
    box(S, s, s + 1.0, ht1, ht1 + 0.75, G, G + 1.85, i === 1 ? C('#c5352f') : C('#eeeeec'), 'b', COL.dark);
  }
  solid(gs0, gs0 + 3.3, ht1, ht1 + 0.75, G - 0.5, G + 1.85);
  GL.quad(P(gs1 + 4, ht1 + 0.02, G), P(gs1 + 8, ht1 + 0.02, G), P(gs1 + 8, ht1 + 0.02, G + 2.4), P(gs1 + 4, ht1 + 0.02, G + 2.4), COL.shop, TD);

  // ================= デッキから地上への階段 =================
  {
    const n = Math.max(8, Math.round((F - G) / 0.17)), h = (F - G) / n, half = n >> 1;
    let s = gst;
    for (let k = 1; k <= n; k++) {
      const len = k === half ? 1.5 : RUN, y = F - k * h;
      box(S, s, s + len, gt0, gt1, G - 0.3, y, COL.tileD, 'b', COL.pave);
      hq(S, s, s + 0.05, gt0, gt1, y + 0.004, COL.tactile);
      solid(s, s + len, gt0, gt1, y - 0.4, y);
      s += len;
    }
    // 両側の手すり (金属) と、側面の壁
    for (const t of [gt0, gt1]) {
      S.quad(P(gst, t, F + 0.9), P(s, t, G + 0.9), P(s, t, G + 0.96), P(gst, t, F + 0.96), COL.steel, UP);
      for (let q = gst + 0.5; q < s; q += 1.6) { const y = F - (q - gst) / (s - gst) * (F - G); box(S, q - 0.03, q + 0.03, t - 0.03, t + 0.03, y, y + 0.93, COL.steel, 'b'); }
      wallC(gst, t, s, t, G, F - G + 1.0, 0.08);
    }
  }

  // ================= 東の低い建物 (1 階に店) =================
  const [ws0, ws1, wt0, wt1] = site.wing, WY = G + 7.5;
  box(S, ws0, ws1, wt0, wt1, G - 0.5, WY, COL.wing, 'b', C('#9b978d'));
  solid(ws0, ws1, wt0, wt1, G - 1, WY);
  box(S, ws0 - 0.1, ws1 + 0.1, wt0 - 0.1, wt1 + 0.1, WY, WY + 0.5, COL.white, 'b');
  GL.quad(P(ws0 + 2, wt1 + 0.02, G + 0.1), P(ws1 - 2, wt1 + 0.02, G + 0.1), P(ws1 - 2, wt1 + 0.02, G + 3.0), P(ws0 + 2, wt1 + 0.02, G + 3.0), COL.shop, TD);
  for (let s = ws0 + 2; s <= ws1 - 2; s += 4) box(S, s - 0.08, s + 0.08, wt1, wt1 + 0.08, G, G + 3.0, COL.steel, 'b');
  S.quad(P(ws0 + 1.5, wt1, G + 3.3), P(ws1 - 1.5, wt1, G + 3.3), P(ws1 - 1.5, wt1 + 1.4, G + 2.95), P(ws0 + 1.5, wt1 + 1.4, G + 2.95), COL.awning, TD);
  for (let s = ws0 + 1.5; s < ws1 - 2; s += 3) GL.quad(P(s, wt1 + 0.02, G + 4.4), P(s + 2, wt1 + 0.02, G + 4.4), P(s + 2, wt1 + 0.02, G + 6.3), P(s, wt1 + 0.02, G + 6.3), COL.shop, TD);
  sign(text([['CAFE', 60, 64, '#f4efe2', 140], ['・', 60, 64, '#f4efe2', 256], ['SHOP', 60, 64, '#f4efe2', 372]], '#2e5a45', '#fff', 512, 128), 512, 128, (ws0 + ws1) / 2, wt1 + 0.04, G + 3.75, 4.8, 1.0, 1);

  // ================= 地上の広場 =================
  const [ps0, ps1, pt0, pt1] = site.plaza, PV = G + 0.12;
  const paveRects = [[ws1, ps1, pt0, pt1], [ps0, ws1, wt1, pt1]];
  for (const r of paveRects) {
    hq(S, ...r, PV, COL.pave);
    col.poly.push([ring(...r), G - 1, PV]);
  }
  for (let s = ps0 + 3; s < ps1; s += 3) S.quad(P(s, pt0, PV + 0.004), P(s + 0.08, pt0, PV + 0.004), P(s + 0.08, pt1, PV + 0.004), P(s, pt1, PV + 0.004), COL.paveD, UP);
  // 車の回る輪と島 (植え込みと木)、北の道路へつなぐ道
  const [ls, lt, lr] = site.loop, RO = lr + 6;
  disk(S, ls, lt, RO, PV + 0.02, COL.asphalt, 0, Math.PI * 2, 36);
  hq(S, ls - 5, ls + 5, lt, pt1 + 6, PV + 0.021, COL.asphalt);
  for (let i = 0; i < 36; i += 2) {   // 輪の外の白線 (破線)
    const a0 = i / 36 * Math.PI * 2, a1 = (i + 1) / 36 * Math.PI * 2, r0 = RO - 0.4, r1 = RO - 0.25;
    S.quad(P(ls + Math.cos(a0) * r0, lt + Math.sin(a0) * r0, PV + 0.03), P(ls + Math.cos(a1) * r0, lt + Math.sin(a1) * r0, PV + 0.03),
      P(ls + Math.cos(a1) * r1, lt + Math.sin(a1) * r1, PV + 0.03), P(ls + Math.cos(a0) * r1, lt + Math.sin(a0) * r1, PV + 0.03), COL.white, UP);
  }
  cyl(S, ls, lt, lr, PV, PV + 0.25, COL.curb, 24);
  disk(S, ls, lt, lr, PV + 0.25, COL.grass, 0, Math.PI * 2, 24);
  postC(ls, lt, lr, G - 0.5, PV + 0.25);
  const trees = [[ls, lt, 1.25], [ps1 - 3, pt0 + 3, 1], [ps1 - 3, pt1 - 3, 0.9], [ws0 + 3, pt1 - 1.5, 0.8]];
  // タクシー (輪の西側に 3 台) と乗り場の標識、バスの乗り場の標識
  const taxis = [];
  for (let i = 0; i < 3; i++) {
    const a = Math.PI * (0.62 + i * 0.2), r = lr + 3;
    taxis.push([ls + Math.cos(a) * r, lt + Math.sin(a) * r, a + Math.PI / 2]);
  }
  const [txs, txt] = site.taxi, [bus_s, bus_t] = site.bus;
  const pole = (s, t, hgt, draw, label) => {
    cyl(S, s, t, 0.05, PV, PV + hgt, COL.steel, 8);
    postC(s, t, 0.08, PV, PV + hgt);
    for (const face of [1, -1]) sign(draw, 256, 256, s, t + face * 0.03, PV + hgt - 0.35, 0.6, 0.6, face, false).name = label;
  };
  pole(txs, txt, 2.8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = '#1f3f8a'; c.fillRect(8, 8, w - 16, h - 16); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = 'bold 60px sans-serif'; c.fillText('タクシー', w / 2, 110); c.font = 'bold 46px sans-serif'; c.fillText('のりば', w / 2, 175); c.font = 'bold 30px sans-serif'; c.fillText('TAXI', w / 2, 225); }, 'taxi_sign');
  pole(bus_s, bus_t, 2.8, (c, w, h) => { c.fillStyle = '#fff'; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2); c.fill(); c.fillStyle = '#d33a2c'; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 14, 0, Math.PI * 2); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = 'bold 54px sans-serif'; c.fillText('バス', w / 2, 112); c.font = 'bold 44px sans-serif'; c.fillText('のりば', w / 2, 166); c.font = 'bold 24px sans-serif'; c.fillText('舞浜駅北口', w / 2, 204); }, 'bus_sign');
  // バス停の屋根とベンチ
  box(S, bus_s + 0.8, bus_s + 4.8, bus_t - 0.3, bus_t + 1.4, PV + 2.4, PV + 2.55, COL.white, '');
  for (const s of [bus_s + 1, bus_s + 4.6]) { cyl(S, s, bus_t - 0.1, 0.05, PV, PV + 2.4, COL.steel, 6); postC(s, bus_t - 0.1, 0.08, PV, PV + 2.4); }
  box(S, bus_s + 1.5, bus_s + 4.1, bus_t - 0.15, bus_t + 0.35, PV + 0.42, PV + 0.48, C('#8a6a4a'), '');
  // 時計塔 (鉄の格子の塔。上に時計)
  const [cks, ckt] = site.tower, TH = 8.2;
  for (const [ds, dt] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const b0 = [cks + ds * 0.85, ckt + dt * 0.85], b1 = [cks + ds * 0.42, ckt + dt * 0.42];
    S.quad(P(b0[0] - 0.06, b0[1], PV), P(b0[0] + 0.06, b0[1], PV), P(b1[0] + 0.06, b1[1], PV + TH), P(b1[0] - 0.06, b1[1], PV + TH), COL.lattice, SD);
    S.quad(P(b0[0], b0[1] - 0.06, PV), P(b0[0], b0[1] + 0.06, PV), P(b1[0], b1[1] + 0.06, PV + TH), P(b1[0], b1[1] - 0.06, PV + TH), COL.lattice, TD);
    postC(b0[0], b0[1], 0.1, PV, PV + 2);
  }
  for (let y = 1.2; y < TH; y += 1.4) {   // 横の材と筋交い
    const w = 0.85 - (0.43 * y / TH), w2 = 0.85 - (0.43 * (y + 1.4) / TH);
    for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) {
      S.quad(P(cks + a[0] * w, ckt + a[1] * w, PV + y), P(cks + b[0] * w, ckt + b[1] * w, PV + y), P(cks + b[0] * w, ckt + b[1] * w, PV + y + 0.07), P(cks + a[0] * w, ckt + a[1] * w, PV + y + 0.07), COL.lattice, UP);
      if (y + 1.4 < TH) S.quad(P(cks + a[0] * w, ckt + a[1] * w, PV + y), P(cks + a[0] * w, ckt + a[1] * w, PV + y + 0.08), P(cks + b[0] * w2, ckt + b[1] * w2, PV + y + 1.48), P(cks + b[0] * w2, ckt + b[1] * w2, PV + y + 1.4), COL.lattice, UP);
    }
  }
  box(S, cks - 0.65, cks + 0.65, ckt - 0.65, ckt + 0.65, PV + TH, PV + TH + 1.3, COL.white, '', COL.lattice);
  box(S, cks - 0.75, cks + 0.75, ckt - 0.75, ckt + 0.75, PV + TH + 1.3, PV + TH + 1.42, COL.lattice);
  const clockTex = (c, w, h) => {
    c.fillStyle = '#f7f7f2'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#333'; c.lineWidth = 8; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 14, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#333';
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.fillRect(w / 2 + Math.sin(a) * (w / 2 - 34) - 4, h / 2 - Math.cos(a) * (h / 2 - 34) - 4, 8, 8); }
    c.lineWidth = 10; c.beginPath(); c.moveTo(w / 2, h / 2); c.lineTo(w / 2 + 40, h / 2 - 30); c.stroke();
    c.lineWidth = 6; c.beginPath(); c.moveTo(w / 2, h / 2); c.lineTo(w / 2 - 20, h / 2 - 80); c.stroke();
  };
  for (const [face, along] of [[1, false], [-1, false], [1, true], [-1, true]]) {
    const ds = along ? face * 0.66 : 0, dt = along ? 0 : face * 0.66;
    sign(clockTex, 256, 256, cks + ds, ckt + dt, PV + TH + 0.65, 1.05, 1.05, face, along);
  }
  // 街灯
  const lights = [[ps0 + 8, pt1 - 0.8], [ls - 8, pt1 - 0.8], [ps1 - 2, (pt0 + pt1) / 2], [ws1 + 2, pt0 + 1.5], [ls + 9, pt0 + 1]];
  for (const [s, t] of lights) {
    cyl(S, s, t, 0.08, PV, PV + 5.5, COL.lattice, 8);
    postC(s, t, 0.12, PV, PV + 5.5);
    box(S, s - 0.3, s + 0.3, t - 0.3, t + 0.3, PV + 5.5, PV + 5.75, COL.lattice);
    lamps.push([s, t, PV + 5.48, 0.5, 0.5]);
  }
  // 車止め (広場と道の境目)
  for (let s = ps0 + 2; s < ls - RO - 1; s += 1.6) { cyl(S, s, pt1 - 0.3, 0.1, PV, PV + 0.8, COL.steel, 8); postC(s, pt1 - 0.3, 0.12, PV, PV + 0.8); }

  // ================= 南口 (south) =================
  // 駅の南の面: 改札 (南の壁の開き) → 屋根付きのデッキ (改札の階) → 地上への階段 → ロータリー (バス・タクシーの乗り場)。
  // 位置は航空写真と国土地理院の道路から。形・色は一般的なもの (写真のあるのは広場の屋根の青緑の柱と、暗い灰色と桃色のタイルの敷石だけ)。
  if (SO) {
    const TEAL = C('#3f9c97'), TEALD = C('#2c746f'), PINK = C('#d9a89c'), SLATE = C('#5d6068'), TILEP = C('#b9a3a1');
    const [ds0, ds1, dt0, dt1] = SO.deck, [go0, go1] = SO.open, [gx0, gx1, gz] = SO.gates;
    const [as0, as1, at0, at1] = SO.apron, [rs0, rs1, rt0, rt1] = SO.rotary;
    // 改札 (南): 壁の開きの内側にガラスの仕切りと改札機。改札の中は北口と同じ作り
    for (const [a, b] of [[go0, gx0], [gx1, go1]]) {
      GL.quad(P(a, gz, F), P(b, gz, F), P(b, gz, F + 2.1), P(a, gz, F + 2.1), COL.glass, TD);
      box(IN, a, b, gz - 0.05, gz + 0.05, F, F + 0.25, COL.steel);
      wallC(a, gz, b, gz, F, 2.1, 0.08);
    }
    const NGS = Math.round((gx1 - gx0) / 0.95);
    for (let i = 0; i <= NGS; i++) {
      const sg = gx0 + (gx1 - gx0) * i / NGS, w = 0.16;
      box(IN, sg - w, sg + w, gz - 0.9, gz + 0.9, F, F + 1.0, COL.steel, 'b', COL.black);
      box(IN, sg - w - 0.01, sg + w + 0.01, gz - 0.2, gz + 0.2, F + 0.55, F + 0.8, COL.green, 'b');
      col.poly.push([ring(sg - w, sg + w, gz - 0.9, gz + 0.9), F, F + 1.0]);
    }
    sign(text([['JR', 54, 64, '#fff', 60], ['舞浜駅  南口', 58, 50, '#fff', 300], ['Maihama Station  South Exit', 26, 100, '#fff', 300]], '#2f9a5c', '#fff', 640, 128),
      640, 128, (gx0 + gx1) / 2, gz - 0.3, F + 2.75, 3.4, 0.68, -1, false, true);
    sign(text([['ディズニーリゾート方面', 34, 40, '#fff'], ['リゾートライン ⇒', 34, 92, '#ffd84a']], '#1d2a3a', '#fff', 512, 128),
      512, 128, (gx0 + gx1) / 2, gz + 0.3, F + 2.75, 2.8, 0.7, 1, false, true);
    for (let sg = go0 + 1; sg < go1 - 0.5; sg += 6) lamps.push([sg, (gz + dt1 / 2) / 2 - 2, CEIL - 0.03, 2.2, 0.35]);
    // デッキ (改札の階): 敷石 (暗い灰色と桃色のタイル)、点字ブロック、青緑の屋根と柱、手すり
    box(S, ds0, ds1, dt0, dt1, F - 0.5, F, COL.tileD, '', SLATE);
    for (let sg = ds0 + 2; sg < ds1; sg += 6) hq(S, sg, sg + 3, dt0 + 1, dt1 - 1, F + 0.006, TILEP);
    hq(S, ds0, ds1, dt0 + 0.4, dt0 + 0.7, F + 0.012, COL.tactile);
    col.poly.push([ring(ds0, ds1, dt0, dt1), F - 0.5, F]);
    const RYS = F + 4.4;
    for (let sg = ds0 + 3; sg <= ds1 - 2; sg += 6) {
      cyl(S, sg, dt0 + 0.6, 0.22, F - 0.5, RYS, TEAL, 10);
      cyl(S, sg, dt0 + 0.6, 0.36, F - 0.5, F + 0.25, PINK, 10);
      postC(sg, dt0 + 0.6, 0.38, F - 0.5, RYS);
      cyl(S, sg, dt1 - 0.6, 0.22, F, RYS, TEAL, 10);
      postC(sg, dt1 - 0.6, 0.24, F, RYS);
      box(S, sg - 0.12, sg + 0.12, dt0 + 0.6, dt1 - 0.6, RYS - 0.3, RYS, TEALD);
    }
    box(S, ds0, ds1, dt0 + 0.4, dt0 + 0.8, RYS - 0.4, RYS, TEAL);
    GL.quad(P(ds0, dt1 + 0.3, RYS + 0.02), P(ds1, dt1 + 0.3, RYS + 0.02), P(ds1, dt0 - 0.3, RYS + 0.3), P(ds0, dt0 - 0.3, RYS + 0.3), COL.glass, UP);
    // 南の縁・端の手すり (地上への階段の口を残す)
    const stairsS = SO.gstairs;   // [上の端の s, 下りる向き (±1), t0, t1]
    const gapAt = (sEdge) => stairsS.find((q) => q[0] === sEdge);
    const post2 = (sx, tx) => { box(S, sx - 0.15, sx + 0.15, tx - 0.15, tx + 0.15, F, F + 1.2, COL.post, 'b'); };
    const edgeSegs = [[ds0, dt0, ds1, dt0]];
    for (const [sEdge] of [[ds0], [ds1]]) {
      const q = gapAt(sEdge);
      if (q) { edgeSegs.push([sEdge, dt0, sEdge, q[2]], [sEdge, q[3], sEdge, dt1]); } else edgeSegs.push([sEdge, dt0, sEdge, dt1]);
    }
    for (const [s0, t0, s1, t1] of edgeSegs) {
      const L = Math.hypot(s1 - s0, t1 - t0), n = Math.max(1, Math.round(L / 2));
      for (let i = 0; i <= n; i++) post2(s0 + (s1 - s0) * i / n, t0 + (t1 - t0) * i / n);
      const hint = s0 === s1 ? SD : neg(TD);
      S.quad(P(s0, t0, F + 0.25), P(s1, t1, F + 0.25), P(s1, t1, F + 1.1), P(s0, t0, F + 1.1), COL.lattice, hint);
      S.quad(P(s0, t0, F + 1.1), P(s1, t1, F + 1.1), P(s1, t1, F + 1.16), P(s0, t0, F + 1.16), COL.steel, UP);
      wallC(s0, t0, s1, t1, F, 1.2, 0.12);
    }
    // 地上への階段 (東の端は +s へ、西の端は -s へ下りる)
    for (const [sTop, dir, t0, t1] of stairsS) {
      const n = Math.max(8, Math.round((F - G) / 0.17)), h = (F - G) / n, half = n >> 1;
      let sc = sTop;
      for (let k = 1; k <= n; k++) {
        const len = k === half ? 1.5 : RUN, y = F - k * h, a = Math.min(sc, sc + dir * len), b = Math.max(sc, sc + dir * len);
        box(S, a, b, t0, t1, G - 0.3, y, COL.tileD, 'b', SLATE);
        hq(S, dir > 0 ? a : b - 0.05, dir > 0 ? a + 0.05 : b, t0, t1, y + 0.004, COL.tactile);
        solid(a, b, t0, t1, y - 0.4, y);
        sc += dir * len;
      }
      for (const t of [t0, t1]) {
        const sa = Math.min(sTop, sc), sb = Math.max(sTop, sc);
        S.quad(P(sTop, t, F + 0.9), P(sc, t, G + 0.9), P(sc, t, G + 0.96), P(sTop, t, F + 0.96), COL.steel, UP);
        for (let q = 0.5; q < Math.abs(sc - sTop); q += 1.6) { const sx = sTop + dir * q, y = F - q / Math.abs(sc - sTop) * (F - G); box(S, sx - 0.03, sx + 0.03, t - 0.03, t + 0.03, y, y + 0.93, COL.steel, 'b'); }
        wallC(sTop, t, sc, t, G, F - G + 1.0, 0.08);
        void sa; void sb;
      }
    }
    // 地上: 駅前の舗装 (西へのびる広い歩道を含む)、ロータリー (アスファルト)、島 (植え込みと木)、西の円形の乗降所
    hq(S, as0, as1, at0, at1, PV, TILEP);
    for (let sg = as0 + 3; sg < as1; sg += 3) S.quad(P(sg, at0, PV + 0.004), P(sg + 0.08, at0, PV + 0.004), P(sg + 0.08, at1, PV + 0.004), P(sg, at1, PV + 0.004), COL.paveD, UP);
    col.poly.push([ring(as0, as1, at0, at1), G - 1, PV]);
    hq(S, rs0, rs1, rt0, rt1, PV + 0.02, COL.asphalt);
    col.poly.push([ring(rs0, rs1, rt0, rt1), G - 1, PV + 0.02]);
    const blob = (cs, ct, rx, ry, y0, y1, side, top, seg = 24) => {
      const pts = [];
      for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2; pts.push([cs + Math.cos(a) * rx, ct + Math.sin(a) * ry]); }
      for (let i = 0; i < seg; i++) {
        const [a0, b0] = pts[i], [a1, b1] = pts[(i + 1) % seg];
        S.quad(P(a0, b0, y0), P(a1, b1, y0), P(a1, b1, y1), P(a0, b0, y1), side, [fr.sx * (a0 - cs) + fr.nx * (b0 - ct), 0, fr.sz * (a0 - cs) + fr.nz * (b0 - ct)]);
        S.tri(P(cs, ct, y1), P(a0, b0, y1), P(a1, b1, y1), top, UP);
      }
      col.poly.push([pts.map(([a, b]) => fr.xz(a, b)), G - 1, y1]);
    };
    for (const [is, it, irx, iry] of SO.islands) {
      blob(is, it, irx, iry, PV + 0.02, PV + 0.27, COL.curb, COL.grass);
      for (const [ds, dtt, k] of [[0, 0, 1.2], [irx * 0.5, iry * 0.2, 0.9], [-irx * 0.5, -iry * 0.2, 1.0], [0, iry * 0.55, 0.8], [0, -iry * 0.55, 0.85]]) trees.push([is + ds, it + dtt, k]);
    }
    const [wcs, wct, wcr] = SO.west;
    blob(wcs, wct, wcr, wcr, PV + 0.02, PV + 0.03, COL.asphalt, COL.asphalt, 28);
    blob(wcs, wct, wcr * 0.42, wcr * 0.42, PV + 0.03, PV + 0.28, COL.curb, SLATE, 20);
    // バス・タクシーの乗り場の標識と屋根、街灯、車止め
    const drawBusS = (c, w, h) => { c.fillStyle = '#fff'; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2); c.fill(); c.fillStyle = '#d33a2c'; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 14, 0, Math.PI * 2); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = 'bold 54px sans-serif'; c.fillText('バス', w / 2, 112); c.font = 'bold 44px sans-serif'; c.fillText('のりば', w / 2, 166); c.font = 'bold 24px sans-serif'; c.fillText('舞浜駅南口', w / 2, 204); };
    for (const [bs0, bt0] of SO.bus) {
      pole(bs0, bt0, 2.8, drawBusS, 'bus_sign_s');
      box(S, bs0 - 2, bs0 + 2, bt0 - 1.4, bt0 + 0.3, PV + 2.4, PV + 2.55, COL.white, '');
      for (const sx of [bs0 - 1.8, bs0 + 1.8]) { cyl(S, sx, bt0 - 1.2, 0.05, PV, PV + 2.4, COL.steel, 6); postC(sx, bt0 - 1.2, 0.08, PV, PV + 2.4); }
      box(S, bs0 - 1.4, bs0 + 1.4, bt0 - 1.25, bt0 - 0.75, PV + 0.42, PV + 0.48, C('#8a6a4a'), '');
    }
    pole(SO.taxi[0], SO.taxi[1], 2.8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = '#1f3f8a'; c.fillRect(8, 8, w - 16, h - 16); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = 'bold 60px sans-serif'; c.fillText('タクシー', w / 2, 110); c.font = 'bold 46px sans-serif'; c.fillText('のりば', w / 2, 175); c.font = 'bold 30px sans-serif'; c.fillText('TAXI', w / 2, 225); }, 'taxi_sign_s');
    for (const [ls_, lt_] of SO.lights) {
      cyl(S, ls_, lt_, 0.08, PV, PV + 5.5, COL.lattice, 8);
      postC(ls_, lt_, 0.12, PV, PV + 5.5);
      box(S, ls_ - 0.3, ls_ + 0.3, lt_ - 0.3, lt_ + 0.3, PV + 5.5, PV + 5.75, COL.lattice);
      lamps.push([ls_, lt_, PV + 5.48, 0.5, 0.5]);
    }
    // 横断歩道 (ロータリーの南の道。白い縞)
    if (SO.crossing) {
      const [cx0, cx1, ctz0, ctz1] = SO.crossing;
      for (let sg = cx0; sg < cx1 - 0.2; sg += 1.0) S.quad(P(sg, ctz0, PV + 0.045), P(sg + 0.5, ctz0, PV + 0.045), P(sg + 0.5, ctz1, PV + 0.045), P(sg, ctz1, PV + 0.045), COL.white, UP);
    }
  }

  // ================= 形をまとめる =================
  const outMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  // 中 (改札の階): 照明で明るい所。光る分を面の色に掛ける (日陰でも灰色にくすまない)
  const inMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.42 });
  inMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;'); };
  const add = (B, mat, name, cast = true) => { if (!B.p.length) return; const m = new THREE.Mesh(B.geometry(), mat); m.name = name; m.castShadow = cast; m.receiveShadow = true; g.add(m); };
  add(S, outMat, 'ext_site_out');
  add(IN, inMat, 'ext_site_in', false);
  add(CEILM, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'ext_site_ceil', false);
  add(GL, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }), 'ext_site_glass', false);
  // 天井の照明 (光る板)
  const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.05, 1), new THREE.MeshBasicMaterial({ color: COL.lamp }), lamps.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(fr.sx, fr.sz)), V = new THREE.Vector3(), Sc = new THREE.Vector3();
  lamps.forEach(([s, t, y, ls_, lt_], i) => { const [x, z] = fr.xz(s, t); lm.setMatrixAt(i, M.compose(V.set(x, y, z), Q, Sc.set(lt_, 1, ls_))); });
  lm.name = 'ext_site_lamps'; lm.computeBoundingSphere(); g.add(lm);
  // 木 (幹と葉) とタクシー
  const treeSpots = [];
  trees.forEach(([s, t, k], i) => { const [x, z] = fr.xz(s, t); treeSpots.push([x, z, PV + (i === 0 ? 0.25 : 0), k * 1.3, (i * 0.37) % 1, 0x58783e, 0, 1]); postC(s, t, 0.25, G, PV + 2.5); });
  { const layer = new TreeLayer(treeSpots, 'trees_station'); g.add(layer.group); }   // 葉の板の木 (trees.js。倍率は基準の木 = 半径 1.7 m に対する比)
  const taxiG = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: COL.taxi, roughness: 0.35, metalness: 0.4 }), win = new THREE.MeshStandardMaterial({ color: '#2b3a44', roughness: 0.15, metalness: 0.5 });
  const lampTop = new THREE.MeshStandardMaterial({ color: '#f2c94c', emissive: '#6b5410', roughness: 0.5 });
  for (const [s, t, a] of taxis) {
    const car = new THREE.Group();
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.75, 4.6), body); lower.position.y = 0.55; car.add(lower);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.6, 2.4), win); upper.position.set(0, 1.2, -0.2); car.add(upper);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.06, 2.2), body); roof.position.set(0, 1.52, -0.2); car.add(roof);
    const sg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.18), lampTop); sg.position.set(0, 1.66, -0.1); car.add(sg);
    for (const [wx, wz] of [[-0.8, 1.45], [0.8, 1.45], [-0.8, -1.45], [0.8, -1.45]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#1a1a1a' })); w.position.set(wx, 0.32, wz); car.add(w); }
    const [x, z] = fr.xz(s, t);
    car.position.set(x, PV + 0.02, z);
    const dirS = Math.cos(a), dirT = Math.sin(a);   // 向き (s, t の向き) → x, z の向き
    car.rotation.y = Math.atan2(fr.sx * dirS + fr.nx * dirT, fr.sz * dirS + fr.nz * dirT);
    car.traverse((o) => { o.castShadow = true; });
    taxiG.add(car);
    col.box = col.box || [];
    col.box.push([x, z, car.rotation.y, 0.85, 2.3, PV, PV + 1.6]);
  }
  taxiG.name = 'ext_site_taxis'; g.add(taxiG);
  for (const m of signs) g.add(m);
  world.addColliders(col, true);
  g.userData.counts = { lamps: lamps.length, holes: holes.length, colliders: col.poly.length + col.line.length + col.circle.length };
  return g;
}

// ================= 橋上駅舎 (site.kind = 'bridge'。大船駅) =================
// 作るもの: ホームの南端から南へ上る階段 4 本 (ホームごと。歩いて上り下りできる)、線路の上の改札の階の広間 (床・壁・ガラスの帯・天井・照明・柱)、
// 改札 (改札機の列とガラスの仕切り)、西口への東西自由通路、地上への階段 (屋根なし)、階段の下の舗装、案内の板。
// 床は線路の上の橋桁 (箱。橋脚は通路の下だけ)。広間の下は空き (電車が通る)。東口・北改札・笠間口は作らない。配置は設定の site (kind: bridge)。
function buildBridgeSite(st, world) {
  const site = st.site, fr = siteFrame(st);
  const g = new THREE.Group();
  g.name = 'ext_station_site_' + st.name;
  const PY = fr.py, F = PY + site.deck, GW = fr.gw;
  const SLAB = F - 1.4, CEILH = F + 3.6, ROOF = F + 3.95;
  const [hs0, hs1, ht0, ht1] = site.hall, [ps0, ps1, pt0] = site.passage, [wsTop, wt, ww] = site.wstairs, [as0, as1, at0, at1] = site.apron, [gs, gt0, gt1] = site.gate;
  const S = new CB(), IN = new CB(), GL = new CB(), CEILM = new CB();
  const col = { poly: [], line: [], circle: [] };
  const P = (s, t, y) => { const [x, z] = fr.xz(s, t); return [x, y, z]; };
  const SD = [fr.sx, 0, fr.sz], TD = [fr.nx, 0, fr.nz], UP = [0, 1, 0], DN = [0, -1, 0], neg = (v) => v.map((q) => -q);
  const CONC = C('#b9b5ad'), WALL = C('#ece7da');
  const ring = (s0, s1, t0, t1) => [fr.xz(s0, t0), fr.xz(s1, t0), fr.xz(s1, t1), fr.xz(s0, t1)];
  const box = (B, s0, s1, t0, t1, y0, y1, c, skip = '', cTop = c) => {
    if (!skip.includes('u')) B.quad(P(s0, t0, y1), P(s1, t0, y1), P(s1, t1, y1), P(s0, t1, y1), cTop, UP);
    if (!skip.includes('b')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t1, y0), P(s0, t1, y0), c, DN);
    if (!skip.includes('s')) B.quad(P(s0, t0, y0), P(s0, t1, y0), P(s0, t1, y1), P(s0, t0, y1), c, neg(SD));
    if (!skip.includes('S')) B.quad(P(s1, t0, y0), P(s1, t1, y0), P(s1, t1, y1), P(s1, t0, y1), c, SD);
    if (!skip.includes('t')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t0, y1), P(s0, t0, y1), c, neg(TD));
    if (!skip.includes('T')) B.quad(P(s0, t1, y0), P(s1, t1, y0), P(s1, t1, y1), P(s0, t1, y1), c, TD);
  };
  const hq = (B, s0, s1, t0, t1, y, c, down = false) => B.quad(P(s0, t0, y), P(s1, t0, y), P(s1, t1, y), P(s0, t1, y), c, down ? DN : UP);
  const cyl = (B, s, t, r, y0, y1, c, seg = 12) => {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
      const p0 = [s + Math.cos(a0) * r, t + Math.sin(a0) * r], p1 = [s + Math.cos(a1) * r, t + Math.sin(a1) * r];
      B.quad(P(...p0, y0), P(...p1, y0), P(...p1, y1), P(...p0, y1), c, [fr.sx * Math.cos(am) + fr.nx * Math.sin(am), 0, fr.sz * Math.cos(am) + fr.nz * Math.sin(am)]);
    }
  };
  const solid = (s0, s1, t0, t1, y0, y1) => col.poly.push([ring(s0, s1, t0, t1), y0, y1]);
  const wallC = (s0, t0, s1, t1, y0, h, hw = 0.12) => { const [x0, z0] = fr.xz(s0, t0), [x1, z1] = fr.xz(s1, t1); col.line.push([hw, h, x0, z0, y0, x1, z1, y0]); };
  const postC = (s, t, r, y0, y1) => { const [x, z] = fr.xz(s, t); col.circle.push([x, z, r, y0, y1]); };
  const signs = [];
  const sign = (draw, cw, ch, s, t, y, w, h, face = 1, along = false) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTexture(cw, ch, draw) }));
    const [x, z] = fr.xz(s, t);
    m.position.set(x, y, z);
    const dir = along ? [fr.sx * face, fr.sz * face] : [fr.nx * face, fr.nz * face];
    m.rotation.y = Math.atan2(dir[0], dir[1]);
    m.name = 'ext_site_sign';
    signs.push(m);
  };
  const text = (lines, bg, fg) => (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.textBaseline = 'middle';
    lines.forEach(([str, size, y, color, x = w / 2, align = 'center']) => { c.font = `bold ${size}px sans-serif`; c.fillStyle = color || fg; c.textAlign = align; c.fillText(str, x, y); });
  };

  // ---- 壁 (s か t のどちらかに沿う線)。中 = 腰の石・緑の線・タイル、ガラスの帯 (F+1 〜 F+3)、上のタイル。外 = 白い壁、ガラスの帯、立ち上がり ----
  const wall = (s0, t0, s1, t1, hintIn) => {
    const hintOut = neg(hintIn), alongS = Math.abs(t1 - t0) < 1e-6;
    const q = (B, a, b, c, hint) => B.quad(P(s0, t0, a), P(s1, t1, a), P(s1, t1, b), P(s0, t0, b), c, hint);
    q(IN, F, F + 0.9, COL.stone, hintIn); q(IN, F + 0.9, F + 0.95, COL.band, hintIn); q(IN, F + 0.95, F + 1.0, COL.tile, hintIn);
    q(GL, F + 1.0, F + 3.0, COL.glass, hintIn);
    q(IN, F + 3.0, CEILH, COL.tile, hintIn);
    q(S, SLAB, F + 1.0, WALL, hintOut); q(S, F + 3.0, ROOF + 0.35, WALL, hintOut);
    const len = Math.hypot(s1 - s0, t1 - t0);
    for (let u = 0; u <= len + 0.01; u += 3) {
      const k = Math.min(u, len) / len, s = s0 + (s1 - s0) * k, t = t0 + (t1 - t0) * k;
      if (alongS) box(S, s - 0.06, s + 0.06, t - 0.08, t + 0.08, F + 1.0, F + 3.0, COL.steel, 'bu');
      else box(S, s - 0.08, s + 0.08, t - 0.06, t + 0.06, F + 1.0, F + 3.0, COL.steel, 'bu');
    }
    wallC(s0, t0, s1, t1, F, CEILH - F + 0.5, 0.15);
  };

  // ---- 階段 (上の端の s・向き d (+1 = +s へ下りる)・中心 t・幅 w、上 yT、下 yB)。踏み面ごとの中身の詰まった箱 + 手すり ----
  const RUN = 0.3, LAND = 1.7;
  const flight = (sTop, d, tc, w, yT, yB, B, topC) => {
    const n = Math.max(8, Math.round((yT - yB) / 0.17)), h = (yT - yB) / n, half = n >> 1;
    const D = (k) => (k <= half ? (k - 1) * RUN : (half - 1) * RUN + LAND + (k - half - 1) * RUN), len = (k) => (k === half ? LAND : RUN);
    const t0 = tc - w / 2, t1 = tc + w / 2;
    for (let k = 1; k <= n; k++) {
      const y = yT - k * h, a = sTop + d * D(k), b = sTop + d * (D(k) + len(k)), s0 = Math.min(a, b), s1 = Math.max(a, b);
      box(B, s0, s1, t0, t1, yB - 0.3, y, CONC, 'b', topC);
      hq(B, d > 0 ? s1 - 0.07 : s0, d > 0 ? s1 : s0 + 0.07, t0, t1, y + 0.004, COL.nose);
      solid(s0, s1, t0, t1, y - 0.3, y);
      for (const [t, hint] of [[t0, neg(TD)], [t1, TD]]) {
        GL.quad(P(s0, t, y), P(s1, t, y), P(s1, t, y + RAIL_H), P(s0, t, y + RAIL_H), COL.glass, hint);
        B.quad(P(s0, t, y + RAIL_H - 0.06), P(s1, t, y + RAIL_H - 0.06), P(s1, t, y + RAIL_H), P(s0, t, y + RAIL_H), COL.steel, UP);
      }
    }
    const L = D(n) + RUN, e = sTop + d * L;
    for (const t of [t0, t1]) wallC(sTop, t, e, t, yB, yT - yB + RAIL_H, 0.1);
    return { L, e, n };
  };

  // ---- 床 (橋桁の箱の上)・広間・東西自由通路 ----
  box(S, hs0, hs1, ht0, ht1, SLAB, F, CONC, 'u'); solid(hs0, hs1, ht0, ht1, SLAB, F);
  box(S, ps0, ps1, pt0, ht0, SLAB, F, CONC, 'u'); solid(ps0, ps1, pt0, ht0, SLAB, F);
  hq(IN, hs0, hs1, ht0, ht1, F + 0.005, COL.floor); hq(IN, ps0, ps1, pt0, ht0, F + 0.005, COL.floor);
  for (let t = pt0 + 6; t < ht1 - 4; t += 6) hq(IN, ps0 + 0.2, ps1 - 0.2, t - 0.02, t + 0.02, F + 0.012, COL.floorD);   // 床の目地
  for (const [s0, s1, t0, t1] of [[hs0, hs1, ht0, ht1], [ps0, ps1, pt0, ht0]]) {
    box(S, s0, s1, t0, t1, CEILH, ROOF, WALL, 'b', C('#9a9a96'));
    hq(CEILM, s0, s1, t0, t1, CEILH, COL.ceil, true);
  }
  // 壁: 北 (ホームの階段の口を残す)、東、南、西 (西口への口を残す)。通路の北・南 (階段の口を残す)・西の端
  const ts = [...site.pstairs].sort((a, b) => a - b), OPN = 1.6;
  const north = []; let prev = ht0;
  for (const t of ts) { north.push([prev, t - OPN]); prev = t + OPN; }
  north.push([prev, ht1]);
  for (const [a, b] of north) if (b - a > 0.05) wall(hs0, a, hs0, b, SD);
  wall(hs0, ht1, hs1, ht1, neg(TD));
  wall(hs1, ht0, hs1, ht1, neg(SD));
  wall(hs0, ht0, ps0, ht0, TD);
  wall(ps0, pt0, ps0, ht0, SD);
  wall(ps1, pt0, ps1, wt - ww / 2 - 0.1, neg(SD)); wall(ps1, wt + ww / 2 + 0.1, ps1, ht0, neg(SD));
  wall(ps0, pt0, ps1, pt0, TD);
  box(IN, ps0, ps1, ht0 - 0.15, ht0 + 0.15, F + 2.4, CEILH, COL.white);   // 西口への口の上のはり

  // ---- 改札 (広間の北の、ホームの階段が着く所と南の広間の間)。ガラスの仕切りと改札機の列 ----
  for (const [t0, t1] of [[ht0, gt0 - 0.4], [gt1 + 0.4, ht1]]) {
    GL.quad(P(gs, t0, F), P(gs, t1, F), P(gs, t1, F + 2.1), P(gs, t0, F + 2.1), COL.glass, SD);
    box(IN, gs - 0.05, gs + 0.05, t0, t1, F, F + 0.25, COL.steel);
    wallC(gs, t0, gs, t1, F, 2.1, 0.08);
  }
  const NG = Math.round((gt1 - gt0) / 1.0);
  for (let i = 0; i <= NG; i++) {
    const t = gt0 + (gt1 - gt0) * i / NG, w = 0.16;
    box(IN, gs - 0.9, gs + 0.9, t - w, t + w, F, F + 1.0, COL.steel, 'b', COL.black);
    box(IN, gs - 0.2, gs + 0.2, t - w - 0.01, t + w + 0.01, F + 0.55, F + 0.8, COL.green, 'b');
    col.poly.push([ring(gs - 0.9, gs + 0.9, t - w, t + w), F, F + 1.0]);
  }
  for (const x of [-1, 1]) hq(IN, gs - 3, gs + 3, (x < 0 ? gt0 - 3.6 : gt1 + 0.6), (x < 0 ? gt0 - 0.6 : gt1 + 3.6), F + 0.015, COL.tactile);   // (改札の前後の点字ブロックの代わりの帯)
  // 柱 (広間。薄いサーモン色の丸い柱)
  for (const s of (site.columns ? site.columns.s : [174, 188])) for (const t of (site.columns ? site.columns.t : [-12, 2, 16, 30])) { cyl(IN, s, t, 0.42, F, CEILH, COL.salmon, 14); postC(s, t, 0.42, F, CEILH); }
  // 橋桁の柱 (通路の下。地面から)
  for (const t of (site.piers || [-31, -43])) for (const s of [ps0 + 1, ps1 - 1]) { cyl(S, s, t, 0.5, GW - 2, SLAB, CONC); postC(s, t, 0.5, GW - 1, SLAB); }
  // 照明
  const lamps = [];
  for (let s = hs0 + 3; s < hs1 - 1; s += 6) for (let t = ht0 + 4; t < ht1 - 2; t += 7) lamps.push([s, t, CEILH - 0.03, 2.2, 0.4]);
  for (let t = pt0 + 3; t < ht0 - 1; t += 6) lamps.push([(ps0 + ps1) / 2, t, CEILH - 0.03, 0.4, 2.2]);

  // ---- ホームへの階段 (4 本): 広間の北の端から北 (-s) へ下りて、ホームの南の端の手前に着く ----
  const pl = { L: 0 };
  for (const tc of site.pstairs) { const r = flight(hs0, -1, tc, 2.6, F, PY, S, COL.tileD); pl.L = r.L; }
  // 案内 (階段の口の上、広間の側。ホームの番線)
  const GUIDE = site.guide || [['1・2番線', '東海道線'], ['3・4番線', '東海道線'], ['5・6番線', '横須賀線'], ['7・8番線', '横須賀線']];
  const EXIT = site.exit || ['西口', 'West Exit'];   // 地上への出口の名前 (大船は西口、小田原は東口)
  site.pstairs.forEach((t, i) => sign(text([[GUIDE[i][0], 46, 44, '#fff'], [GUIDE[i][1] + ' ↑', 32, 92, '#ffd84a']], '#1d2a3a', '#fff'), 512, 128, hs0 + 0.35, t, F + 2.7, 2.8, 0.7, 1, true));

  // ---- 西口: 通路の南の壁の口から、地上 (GW) への階段 (屋根なし) と、下の舗装 ----
  const west = flight(wsTop, 1, wt, ww, F, GW, S, COL.pave);
  box(S, as0, as1, at0, at1, GW - 0.6, GW + 0.06, COL.pave, 'b', COL.pave);
  for (const t of [at0 + 0.1, at1 - 0.1]) wallC(as0, t, as1, t, GW, 1.0, 0.08);   // 舗装の端の柵
  // 案内: 西口 (通路の入口の上と、通路の端)、駅名 (広間の南の壁の外)、改札
  sign(text([[EXIT[0], 66, 50, '#fff', 90, 'left'], [EXIT[1] + '  ←', 34, 100, '#fff', 90, 'left']], '#2f9a5c', '#fff'), 512, 128, (ps0 + ps1) / 2, ht0 + 0.2, F + 3.0, 3.4, 0.85, 1);
  sign(text([[EXIT[0], 66, 50, '#fff', 90, 'left'], [EXIT[1] + '  ↓', 34, 100, '#fff', 90, 'left']], '#2f9a5c', '#fff'), 512, 128, (ps0 + ps1) / 2, pt0 + 0.06, F + 2.6, 3.4, 0.85, 1);
  sign(text([['JR', 70, 64, '#2f9a5c', 60], [st.name + '駅', 76, 64, '#3a3a3a', 300], [st.roman + ' Station', 40, 66, '#3a3a3a', 640, 'left']], '#f6f6f2', '#333'), 1024, 128, (hs0 + hs1) / 2 + 2, hs1 + 0.06, F + 3.5, 14, 0.8, 1, true);
  sign(text([['改札', 60, 56, '#fff', 40, 'left'], ['Ticket Gates', 28, 98, '#fff', 40, 'left']], '#2f9a5c', '#fff'), 384, 128, gs, (gt0 + gt1) / 2, F + 2.75, 2.8, 0.7, 1, true);

  // ---- 形をまとめる ----
  const outMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  const inMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.42 });
  inMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;'); };
  const add = (B, mat, name, cast = true) => { if (!B.p.length) return; const m = new THREE.Mesh(B.geometry(), mat); m.name = name; m.castShadow = cast; m.receiveShadow = true; g.add(m); };
  add(S, outMat, 'ext_site_out');
  add(IN, inMat, 'ext_site_in', false);
  add(CEILM, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'ext_site_ceil', false);
  add(GL, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }), 'ext_site_glass', false);
  const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.05, 1), new THREE.MeshBasicMaterial({ color: COL.lamp }), lamps.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(fr.sx, fr.sz)), V = new THREE.Vector3(), Sc = new THREE.Vector3();
  lamps.forEach(([s, t, y, ls_, lt_], i) => { const [x, z] = fr.xz(s, t); lm.setMatrixAt(i, M.compose(V.set(x, y, z), Q, Sc.set(lt_, 1, ls_))); });
  lm.name = 'ext_site_lamps'; lm.computeBoundingSphere(); g.add(lm);
  for (const m of signs) g.add(m);
  world.addColliders(col, true);
  g.userData.counts = { lamps: lamps.length, pstairL: pl.L, westL: west.L, steps: west.n, colliders: col.poly.length + col.line.length + col.circle.length };
  return g;
}

// 地上の頭端式の駅 (site.kind = 'ground'。片瀬江ノ島): ホームの先 (行き止まりの方) の床の延長 → 屋根 → 改札 → 竜宮城風の駅舎の中 → 出口 → 数段の階段 → 駅前の広場。
// 座標は駅の向き (s = ホームの中心線の向き、南東が +。t = 左、北東が +。原点 = ホームの中央)。ホームの上面 PY・地面 G。
// 設定 site: ext = [s0, s1, t0, t1] ホームの床の延長 (線路の間・外側。行き止まりの手前まで)、hall = 駅舎 [s0, s1, t0, t1]、gate = [改札の s, t0, t1]、door = [t0, t1] 出口の口 (駅舎の南東の壁)、
// plaza = 駅前の舗装 [s0, s1, t0, t1]、clear = 建物・木を除く範囲。
function buildGroundSite(st, world) {
  const site = st.site, fr = siteFrame(st);
  const g = new THREE.Group();
  g.name = 'ext_station_site_' + st.name;
  const PY = fr.py, G = fr.gy, CEIL = PY + 4.6, ROOF = CEIL + 0.5;
  const [es0, es1, et0, et1] = site.ext, [xs0, xs1, xt0, xt1] = site.ext2, [op0, op1] = site.open, [hs0, hs1, ht0, ht1] = site.hall, [gs, gt0, gt1] = site.gate, [dt0, dt1] = site.door, [ps0, ps1, pt0, pt1] = site.plaza;
  const S = new CB(), IN = new CB(), GL = new CB(), RF = new CB();
  const col = { poly: [], line: [], circle: [] };
  const P = (s, t, y) => { const [x, z] = fr.xz(s, t); return [x, y, z]; };
  const SD = [fr.sx, 0, fr.sz], TD = [fr.nx, 0, fr.nz], UP = [0, 1, 0], DN = [0, -1, 0], neg = (v) => v.map((q) => -q);
  const WALL = C('#f1eee6'), RED = C('#b8322b'), TILE = C('#3d8a68'), TILED = C('#2f6e52'), GOLD = C('#d9b44a'), PAVE = C('#c9bba3'), PAVE2 = C('#b3a28a'), CAN = C('#dfe9ee'), FLOOR = C('#d9ccb4'), BLUE = C('#2c8fc4');
  const ring = (s0, s1, t0, t1) => [fr.xz(s0, t0), fr.xz(s1, t0), fr.xz(s1, t1), fr.xz(s0, t1)];
  const box = (B, s0, s1, t0, t1, y0, y1, c, skip = '', cTop = c) => {
    if (!skip.includes('u')) B.quad(P(s0, t0, y1), P(s1, t0, y1), P(s1, t1, y1), P(s0, t1, y1), cTop, UP);
    if (!skip.includes('b')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t1, y0), P(s0, t1, y0), c, DN);
    if (!skip.includes('s')) B.quad(P(s0, t0, y0), P(s0, t1, y0), P(s0, t1, y1), P(s0, t0, y1), c, neg(SD));
    if (!skip.includes('S')) B.quad(P(s1, t0, y0), P(s1, t1, y0), P(s1, t1, y1), P(s1, t0, y1), c, SD);
    if (!skip.includes('t')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t0, y1), P(s0, t0, y1), c, neg(TD));
    if (!skip.includes('T')) B.quad(P(s0, t1, y0), P(s1, t1, y0), P(s1, t1, y1), P(s0, t1, y1), c, TD);
  };
  const hq = (B, s0, s1, t0, t1, y, c, down = false) => B.quad(P(s0, t0, y), P(s1, t0, y), P(s1, t1, y), P(s0, t1, y), c, down ? DN : UP);
  const cyl = (B, s, t, r, y0, y1, c, seg = 10) => {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
      const p0 = [s + Math.cos(a0) * r, t + Math.sin(a0) * r], p1 = [s + Math.cos(a1) * r, t + Math.sin(a1) * r];
      B.quad(P(...p0, y0), P(...p1, y0), P(...p1, y1), P(...p0, y1), c, [fr.sx * Math.cos(am) + fr.nx * Math.sin(am), 0, fr.sz * Math.cos(am) + fr.nz * Math.sin(am)]);
    }
  };
  const solid = (s0, s1, t0, t1, y0, y1) => col.poly.push([ring(s0, s1, t0, t1), y0, y1]);
  const wallC = (s0, t0, s1, t1, y0, h, hw = 0.15) => { const [x0, z0] = fr.xz(s0, t0), [x1, z1] = fr.xz(s1, t1); col.line.push([hw, h, x0, z0, y0, x1, z1, y0]); };
  const postC = (s, t, r, y0, y1) => { const [x, z] = fr.xz(s, t); col.circle.push([x, z, r, y0, y1]); };
  const signs = [];
  const sign = (draw, cw, ch, s, t, y, w, h, face = 1, along = false) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTexture(cw, ch, draw) }));
    const [x, z] = fr.xz(s, t);
    m.position.set(x, y, z);
    const dir = along ? [fr.sx * face, fr.sz * face] : [fr.nx * face, fr.nz * face];
    m.rotation.y = Math.atan2(dir[0], dir[1]);
    m.name = 'ext_site_sign';
    signs.push(m);
  };
  const text = (lines, bg, fg) => (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.textBaseline = 'middle';
    lines.forEach(([str, size, y, color, x = w / 2, align = 'center']) => { c.font = `bold ${size}px sans-serif`; c.fillStyle = color || fg; c.textAlign = align; c.fillText(str, x, y); });
  };
  // 屋根の面 (四角錐台の傾いた面)。(s0..s1, t0..t1) の下の縁が y0、(a0..a1, b0..b1) の上の縁が y1
  const hip = (B, s0, s1, t0, t1, y0, a0, a1, b0, b1, y1, c, cd = c) => {
    B.quad(P(s0, t0, y0), P(s1, t0, y0), P(a1, b0, y1), P(a0, b0, y1), c, [-fr.nx * 0.6, 0.8, -fr.nz * 0.6]);
    B.quad(P(s0, t1, y0), P(s1, t1, y0), P(a1, b1, y1), P(a0, b1, y1), c, [fr.nx * 0.6, 0.8, fr.nz * 0.6]);
    B.quad(P(s0, t0, y0), P(s0, t1, y0), P(a0, b1, y1), P(a0, b0, y1), cd, [-fr.sx * 0.6, 0.8, -fr.sz * 0.6]);
    B.quad(P(s1, t0, y0), P(s1, t1, y0), P(a1, b1, y1), P(a1, b0, y1), cd, [fr.sx * 0.6, 0.8, fr.sz * 0.6]);
    B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t1, y0), P(s0, t1, y0), cd, DN);
  };

  // ---- ホームの床の延長 (線路の間と南西の側)。縁の黄色い点字ブロック、南西の縁は低い手すり ----
  box(S, es0, es1, et0, et1, G - 0.4, PY, C('#b9b6ae'), 'u');
  hq(S, es0, es1, et0, et1, PY + 0.003, C('#cfc9bd'));
  box(S, xs0, xs1, xt0, xt1, G - 0.4, PY, C('#b9b6ae'), 'u');   // 上りの線路 (中の線) が終わった先は、南西へ床を広げる
  hq(S, xs0, xs1, xt0, xt1, PY + 0.003, C('#cfc9bd'));
  hq(S, xs0, xs1, xt0, xt0 + 0.9, PY + 0.006, C('#e2b733'));
  solid(xs0, xs1, xt0, xt1, G - 0.5, PY);
  hq(S, es0, es1, et1 - 0.9, et1, PY + 0.006, C('#e2b733'));
  solid(es0, es1, et0, et1, G - 0.5, PY);
  wallC(es0, et1 + 0.1, es1, et1 + 0.1, PY, 1.2);   // 行き止まりの線路の側の見えない柵
  for (let s = xs0 + 2; s < hs0 - 1; s += 6) { box(S, s - 0.03, s + 0.03, xt0, xt0 + 0.04, PY, PY + 1.05, C('#8e9296')); }
  hq(S, xs0, xs1, xt0, xt0 + 0.04, PY + 1.05, C('#8e9296'));
  wallC(xs0, xt0, xs1, xt0, PY, 1.1, 0.08);
  // 屋根 (淡い青みの白。下の縁に細い梁、柱は線路の側と南西の側)
  box(S, es0, hs0, xt0 - 1.0, et1 + 1.4, ROOF - 0.18, ROOF, CAN);
  for (let s = es0 + 4; s < hs0 - 2; s += 12) {
    for (const t of [xt0 + 0.3, et1 + 0.5]) { cyl(S, s, t, 0.17, PY, ROOF - 0.18, C('#9fb7c4'), 8); postC(s, t, 0.19, PY, ROOF); }
    box(S, s - 0.1, s + 0.1, xt0 - 1.0, et1 + 1.4, ROOF - 0.42, ROOF - 0.18, C('#7fa5b8'));
  }
  // ---- 駅舎: 白い壁・緑の瓦の屋根・赤い柱 (竜宮城風)。床はホームと同じ高さ。壁は当たり判定の線 ----
  box(S, hs0, hs1, ht0, ht1, G - 0.4, PY, C('#b9b6ae'), 'u');
  hq(IN, hs0, hs1, ht0, ht1, PY + 0.003, FLOOR);
  solid(hs0, hs1, ht0, ht1, G - 0.5, PY);
  const wallQ = (s0, t0, s1, t1, hintOut) => {
    const q = (B, c, hint) => B.quad(P(s0, t0, PY), P(s1, t1, PY), P(s1, t1, CEIL), P(s0, t0, CEIL), c, hint);
    q(S, WALL, hintOut); q(IN, C('#efe9dc'), neg(hintOut));
    wallC(s0, t0, s1, t1, PY, CEIL - PY + 0.3, 0.15);
  };
  const lowerWall = (s0, t0, s1, t1, y0, y1, hintOut) => { S.quad(P(s0, t0, y0), P(s1, t1, y0), P(s1, t1, y1), P(s0, t0, y1), WALL, hintOut); };
  wallQ(hs0, ht0, hs1, ht0, neg(TD)); wallQ(hs0, ht1, hs1, ht1, TD);                                 // 南西・北東の側の壁
  wallQ(hs0, ht0, hs0, op0, neg(SD)); wallQ(hs0, op1, hs0, ht1, neg(SD));                             // 北西の壁 (ホームへの口は open)
  wallQ(hs1, ht0, hs1, dt0, SD); wallQ(hs1, dt1, hs1, ht1, SD);                                       // 南東の壁 (出口の口は dt0 〜 dt1)
  // 出口の口の上の壁と、ガラスの扉 (開いたまま。ガラスの面だけ脇に)
  S.quad(P(hs1, dt0, PY + 3.2), P(hs1, dt1, PY + 3.2), P(hs1, dt1, CEIL), P(hs1, dt0, CEIL), WALL, SD);
  IN.quad(P(hs1, dt0, PY + 3.2), P(hs1, dt1, PY + 3.2), P(hs1, dt1, CEIL), P(hs1, dt0, CEIL), C('#efe9dc'), neg(SD));
  // 天井と照明
  hq(IN, hs0, hs1, ht0, ht1, CEIL, C('#f3efe6'), true);
  const lamps = [];
  for (let s = hs0 + 3; s < hs1 - 1; s += 5) for (let t = ht0 + 3; t < ht1 - 1; t += 5) lamps.push([s, t, CEIL - 0.04, 1.6, 0.4]);
  // 赤い柱 (正面と側面の外側に 4 m ごと)
  for (const t of [ht0, ht1]) for (let s = hs0; s <= hs1 + 0.01; s += (hs1 - hs0) / 4) { cyl(S, s, t, 0.28, PY, CEIL + 0.3, RED, 10); }
  for (let t = ht0; t <= ht1 + 0.01; t += (ht1 - ht0) / 6) { if (t > dt0 - 0.5 && t < dt1 + 0.5) continue; cyl(S, hs1 + 0.15, t, 0.28, PY, CEIL + 0.3, RED, 10); }
  for (const t of [dt0 - 0.3, dt1 + 0.3]) postC(hs1 + 0.15, t, 0.3, PY, CEIL);
  // 屋根: 下の屋根 (庇を張り出した寄棟) と、その上の小さな屋根 (二重の屋根。金の棟飾り)
  const oh = 1.6;
  hip(RF, hs0 - oh, hs1 + oh, ht0 - oh, ht1 + oh, CEIL + 0.3, hs0 + 3, hs1 - 3, ht0 + 3, ht1 - 3, CEIL + 3.0, TILE, TILED);
  box(S, hs0 + 3, hs1 - 3, ht0 + 3, ht1 - 3, CEIL + 3.0, CEIL + 4.6, WALL, 'ub');
  const ms = (hs0 + hs1) / 2, mt = (ht0 + ht1) / 2;
  hip(RF, hs0 + 2.4, hs1 - 2.4, ht0 + 2.4, ht1 - 2.4, CEIL + 4.6, ms - 1.2, ms + 1.2, mt - 1.2, mt + 1.2, CEIL + 7.4, TILE, TILED);
  cyl(RF, ms, mt, 0.12, CEIL + 7.4, CEIL + 8.6, GOLD, 6);
  for (const [s, t] of [[hs0 - oh, ht0 - oh], [hs0 - oh, ht1 + oh], [hs1 + oh, ht0 - oh], [hs1 + oh, ht1 + oh]]) cyl(RF, s, t, 0.14, CEIL + 0.3, CEIL + 1.1, GOLD, 6);   // 隅の飾り
  // 駅名と案内
  sign(text([['片瀬江ノ島駅', 78, 46, '#ffffff', 256], ['Katase-Enoshima Sta.', 30, 100, '#e6f2f8', 256]], '#2c8fc4', '#fff'), 512, 128, hs1 + 0.22, (dt0 + dt1) / 2, PY + 3.6, 5.6, 1.4, 1, true);
  sign(text([['改札', 64, 50, '#fff', 40, 'left'], ['Ticket Gates', 28, 100, '#fff', 40, 'left']], '#2c8fc4', '#fff'), 384, 128, gs + 0.1, (gt0 + gt1) / 2, PY + 3.0, 3.2, 0.9, -1, true);
  sign(text([['出口  江の島方面  →', 50, 64, '#fff', 40, 'left']], '#2f9a5c', '#fff'), 640, 128, hs1 - 0.06, (dt0 + dt1) / 2, PY + 2.7, 3.6, 0.7, -1, true);
  sign(text([['小田急 片瀬江ノ島', 40, 44, '#1d5a84', 256], ['2・3番線', 36, 94, '#333', 256]], '#f4f4ee', '#333'), 512, 128, es0 + 2, et1 + 0.45, PY + 2.4, 3.2, 0.8, 1);
  // ---- 改札: 改札機の列 (箱 + 青い光る板)。機械のあいだの通路は 0.95 m ----
  for (let t = gt0 + 0.6; t < gt1 - 0.4; t += 1.35) {
    box(S, gs - 0.5, gs + 0.5, t - 0.2, t + 0.2, PY, PY + 1.0, C('#8f979c'), '', C('#b9c1c6'));
    hq(S, gs - 0.3, gs + 0.3, t - 0.2, t + 0.2, PY + 1.01, BLUE);
    solid(gs - 0.5, gs + 0.5, t - 0.2, t + 0.2, PY - 0.1, PY + 1.0);
  }
  // 券売機 (南西の壁ぎわ) と案内板 (北東の壁ぎわ)
  for (let s = gs + 5; s < hs1 - 4; s += 1.4) { box(S, s - 0.5, s + 0.5, ht0 + 0.05, ht0 + 0.85, PY, PY + 1.7, C('#3d6a8c'), '', C('#5b86a8')); solid(s - 0.5, s + 0.5, ht0 + 0.05, ht0 + 0.85, PY - 0.1, PY + 1.7); }
  box(S, gs + 6, gs + 12, ht1 - 0.35, ht1 - 0.05, PY + 0.6, PY + 2.4, C('#2f4f66'));
  // ---- 出口の階段 (駅舎の南東の口から駅前へ。PY から G へ) ----
  const n = Math.max(6, Math.round((PY - G) / 0.17)), h = (PY - G) / n, RUN = 0.32;
  for (let k = 1; k <= n; k++) {
    const y = PY - k * h, s0 = hs1 + 0.3 + (k - 1) * RUN, s1 = s0 + RUN;
    box(S, s0, s1, dt0 - 0.4, dt1 + 0.4, G - 0.3, y, C('#bdb7ab'), 'b');
    hq(S, s1 - 0.06, s1, dt0 - 0.4, dt1 + 0.4, y + 0.004, C('#d9d2c2'));
    solid(s0, s1, dt0 - 0.4, dt1 + 0.4, y - 0.3, y);
  }
  solid(hs1, hs1 + 0.3, dt0 - 0.4, dt1 + 0.4, PY - 0.3, PY);   // 口の敷居
  // ---- 駅前の広場 (煉瓦色の舗装。縁石と、ヤシの木・街灯・ベンチ) ----
  const paveY = G + 0.03;
  for (let s = ps0; s < ps1; s += 3) for (let t = pt0; t < pt1; t += 3) hq(S, s, Math.min(s + 3, ps1), t, Math.min(t + 3, pt1), paveY, (Math.floor(s / 3) + Math.floor(t / 3)) % 2 ? PAVE : PAVE2);
  const palm = (s, t, hgt) => {
    cyl(S, s, t, 0.2, G, G + hgt, C('#8a6e4f'), 8); postC(s, t, 0.25, G, G + hgt);
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), y0 = G + hgt;
      S.tri(P(s + ca * 0.2 - sa * 0.35, t + sa * 0.2 + ca * 0.35, y0 + 0.1), P(s + ca * 0.2 + sa * 0.35, t + sa * 0.2 - ca * 0.35, y0 + 0.1), P(s + ca * 3.0, t + sa * 3.0, y0 - 1.2), C('#4f7e38'), UP);
    }
  };
  const palms = site.palms || [];
  for (const [s, t, hgt] of palms) palm(s, t, hgt);
  for (const [s, t] of (site.lamps || [])) { cyl(S, s, t, 0.07, G, G + 4.8, C('#6a6e72'), 6); lamps.push([s, t, G + 4.85, 0.5, 0.5]); postC(s, t, 0.1, G, G + 4.8); }
  for (const [s, t] of (site.benches || [])) { box(S, s - 0.3, s + 0.3, t - 0.9, t + 0.9, G + 0.4, G + 0.5, C('#8a6a45')); box(S, s - 0.3, s - 0.25, t - 0.9, t + 0.9, G + 0.5, G + 0.95, C('#8a6a45')); solid(s - 0.3, s + 0.3, t - 0.9, t + 0.9, G, G + 0.9); }
  // ---- 形をまとめる ----
  const outMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  const inMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.42 });
  inMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;'); };
  const add = (B, mat, name, cast = true) => { if (!B.p.length) return; const m = new THREE.Mesh(B.geometry(), mat); m.name = name; m.castShadow = cast; m.receiveShadow = true; g.add(m); };
  add(S, outMat, 'ext_site_out');
  add(RF, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), 'ext_site_roof');
  add(IN, inMat, 'ext_site_in', false);
  const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.05, 1), new THREE.MeshBasicMaterial({ color: COL.lamp }), lamps.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(fr.sx, fr.sz)), V = new THREE.Vector3(), Sc = new THREE.Vector3();
  lamps.forEach(([s, t, y, ls_, lt_], i) => { const [x, z] = fr.xz(s, t); lm.setMatrixAt(i, M.compose(V.set(x, y, z), Q, Sc.set(lt_, 1, ls_))); });
  lm.name = 'ext_site_lamps'; lm.computeBoundingSphere(); g.add(lm);
  for (const m of signs) g.add(m);
  world.addColliders(col, true);
  g.userData.counts = { steps: n, lamps: lamps.length, colliders: col.poly.length + col.line.length + col.circle.length };
  return g;
}

// 地下の駅 (九段下): ホーム → 階段 → 改札階 (ホームの箱の上の広間) → 改札 → 階段 → 地上の出入口 (屋根と壁)。
// 設定 site: cdepth = 改札階の床が地面より下 m、hall = 広間 [s0, s1, t0, t1]、pstair = [ホームからの階段の上の端の s, 中心 t, 幅] (上の端から -s へ下りる)、
// gate = [改札の s, t0, t1]、estair = [出口の階段の中心 s, 幅, 地上の端の t] (上の端から -t へ下りる)、kiosk = 出入口の屋根の [t0, t1]、clear = 建物・木を除く範囲。
// 階段・広間は world.addUnderground (first) で「床に立てる空間」にする。地面 (地形) は上に残る (地下からは裏が見えない)。
function buildUndergroundSite(st, world) {
  const site = st.site, fr = siteFrame(st);
  const g = new THREE.Group();
  g.name = 'ext_station_site_' + st.name;
  const G = fr.gy, PY = fr.py, F = G - site.cdepth, FLOORY = PY - 1.6, HALLH = 3.6, HEAD = 2.6;
  const [hs0, hs1, ht0, ht1] = site.hall, [psTop, ptc, pw] = site.pstair, [esc, ew, etTop] = site.estair, etTopEarly = etTop, [gs, gt0, gt1] = site.gate, [kt0, kt1] = site.kiosk;
  const S = new CB(), IN = new CB(), CEILM = new CB();
  const col = { poly: [], line: [], circle: [] };
  const P = (s, t, y) => { const [x, z] = fr.xz(s, t); return [x, y, z]; };
  const SD = [fr.sx, 0, fr.sz], TD = [fr.nx, 0, fr.nz], UP = [0, 1, 0], DN = [0, -1, 0], neg = (v) => v.map((q) => -q);
  const ring = (s0, s1, t0, t1) => [fr.xz(s0, t0), fr.xz(s1, t0), fr.xz(s1, t1), fr.xz(s0, t1)];
  const box = (B, s0, s1, t0, t1, y0, y1, c, skip = '', cTop = c) => {
    if (!skip.includes('u')) B.quad(P(s0, t0, y1), P(s1, t0, y1), P(s1, t1, y1), P(s0, t1, y1), cTop, UP);
    if (!skip.includes('b')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t1, y0), P(s0, t1, y0), c, DN);
    if (!skip.includes('s')) B.quad(P(s0, t0, y0), P(s0, t1, y0), P(s0, t1, y1), P(s0, t0, y1), c, neg(SD));
    if (!skip.includes('S')) B.quad(P(s1, t0, y0), P(s1, t1, y0), P(s1, t1, y1), P(s1, t0, y1), c, SD);
    if (!skip.includes('t')) B.quad(P(s0, t0, y0), P(s1, t0, y0), P(s1, t0, y1), P(s0, t0, y1), c, neg(TD));
    if (!skip.includes('T')) B.quad(P(s0, t1, y0), P(s1, t1, y0), P(s1, t1, y1), P(s0, t1, y1), c, TD);
  };
  const hq = (B, s0, s1, t0, t1, y, c, down = false) => B.quad(P(s0, t0, y), P(s1, t0, y), P(s1, t1, y), P(s0, t1, y), c, down ? DN : UP);
  const wallC = (s0, t0, s1, t1, y0, h, hw = 0.12) => { const [x0, z0] = fr.xz(s0, t0), [x1, z1] = fr.xz(s1, t1); col.line.push([hw, h, x0, z0, y0, x1, z1, y0]); };
  const postC = (s, t, r, y0, y1) => { const [x, z] = fr.xz(s, t); col.circle.push([x, z, r, y0, y1]); };
  const cyl = (B, s, t, r, y0, y1, c, seg = 12) => {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
      const p0 = [s + Math.cos(a0) * r, t + Math.sin(a0) * r], p1 = [s + Math.cos(a1) * r, t + Math.sin(a1) * r];
      B.quad(P(...p0, y0), P(...p1, y0), P(...p1, y1), P(...p0, y1), c, [fr.sx * Math.cos(am) + fr.nx * Math.sin(am), 0, fr.sz * Math.cos(am) + fr.nz * Math.sin(am)]);
    }
  };
  const signs = [];
  const sign = (draw, cw, ch, s, t, y, w, h, face = 1, along = false) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTexture(cw, ch, draw) }));
    const [x, z] = fr.xz(s, t);
    m.position.set(x, y, z);
    const dir = along ? [fr.sx * face, fr.sz * face] : [fr.nx * face, fr.nz * face];
    m.rotation.y = Math.atan2(dir[0], dir[1]);
    m.name = 'ext_site_sign';
    signs.push(m);
  };
  const text = (lines, bg, fg) => (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.textBaseline = 'middle';
    lines.forEach(([str, size, y, color, x = w / 2, align = 'center']) => { c.font = `bold ${size}px sans-serif`; c.fillStyle = color || fg; c.textAlign = align; c.fillText(str, x, y); });
  };
  const CONC = C('#b9b5ad'), BLUE = C('#009bbf');
  const ugs = [];   // 登録する空間
  const addUG = (s0, s1, t0, t1, floor, ceil) => ugs.push({ ring: ring(s0, s1, t0, t1), floor, ceil });

  // 階段 (axis 's' = s の向きに、't' = t の向きに下りる)。上の端 uTop から d の向きへ下りる。幅 w、中心 vc。踏み面ごとの中身の詰まった箱 + 両側の壁 + 天井 (頭上 HEAD)
  const flight = (axis, uTop, d, vc, w, yT, yB, topC, wallTop, isOpen = null) => {
    const al = axis === 's', pl = stairPlan(yT, yB), v0 = vc - w / 2, v1 = vc + w / 2;
    const PP = (u, v, y) => (al ? P(u, v, y) : P(v, u, y)), HU = al ? SD : TD, HV = al ? TD : SD;
    const rect = (u0, u1, a, b) => (al ? [u0, u1, a, b] : [a, b, u0, u1]);
    const treads = [];
    for (let k = 1; k <= pl.n; k++) {
      const y = yT - k * pl.h, a = uTop + d * pl.D(k), b = uTop + d * (pl.D(k) + pl.len(k)), u0 = Math.min(a, b), u1 = Math.max(a, b);
      treads.push({ u0, u1, y });
      IN.quad(PP(u0, v0, y), PP(u1, v0, y), PP(u1, v1, y), PP(u0, v1, y), topC, UP);
      IN.quad(PP(b, v0, y - pl.h), PP(b, v1, y - pl.h), PP(b, v1, y), PP(b, v0, y), COL.step, HU.map((q) => q * d));
      IN.quad(PP(d > 0 ? u1 - 0.07 : u0, v0, y + 0.004), PP(d > 0 ? u1 : u0 + 0.07, v0, y + 0.004), PP(d > 0 ? u1 : u0 + 0.07, v1, y + 0.004), PP(d > 0 ? u1 - 0.07 : u0, v1, y + 0.004), COL.nose, UP);
      col.poly.push([ring(...rect(u0, u1, v0, v1)), y - 0.3, y]);
      const wt = wallTop ? wallTop(y, u0, u1) : y + HEAD, op = isOpen && isOpen(u0, u1);   // 壁の上 / 屋根の無い (空の見える) 区間
      for (const [v, hint] of [[v0, neg(HV)], [v1, HV]]) IN.quad(PP(u0, v, y - 0.4), PP(u1, v, y - 0.4), PP(u1, v, wt), PP(u0, v, wt), op ? COL.conc : COL.tile, hint);
      if (!op && (!wallTop || wt < y + HEAD + 0.01)) CEILM.quad(PP(u0, v0, y + HEAD), PP(u1, v0, y + HEAD), PP(u1, v1, y + HEAD), PP(u0, v1, y + HEAD), COL.ceil, DN);
    }
    const L = pl.L, e = uTop + d * L, lo = Math.min(uTop, e), hi = Math.max(uTop, e);
    for (const v of [v0, v1]) { const [a, b] = al ? [P(lo, v, 0), P(hi, v, 0)] : [P(v, lo, 0), P(v, hi, 0)]; col.line.push([0.1, yT - yB + 3, a[0], a[2], yB - 0.5, b[0], b[2], yB - 0.5]); }
    // 立てる空間: 5 m ごと (天井 = その区間の踏み面の最大の高さ + HEAD)
    for (let u = lo; u < hi - 0.01; u += 5) {
      const u1 = Math.min(hi, u + 5), top = Math.max(...treads.filter((q) => q.u1 > u && q.u0 < u1).map((q) => q.y), yB);
      const [a, b, c, dd] = rect(u, u1, v0 - 0.15, v1 + 0.15);
      addUG(a, b, c, dd, FLOORY, top + HEAD + 0.4);
    }
    return { L, treads };
  };

  // ---- ホームからの階段 (広間の西端 -s の向きへ下りる。ホームの上面 PY まで) ----
  const YB = pstairPlan(st, site.frame).yB;
  const pf = flight('s', psTop, -1, ptc, pw, F, YB, COL.tileD, null);
  // ---- 広間 (ホームの箱の上): 床・天井・壁・柱・改札 ----
  const SLAB = F - 1.4, CEILH = F + HALLH;
  box(S, hs0, hs1, ht0, ht1, SLAB, F, CONC, 'u'); col.poly.push([ring(hs0, hs1, ht0, ht1), SLAB, F]);
  hq(IN, hs0, hs1, ht0, ht1, F + 0.005, COL.floor);
  for (let s = hs0 + 4; s < hs1 - 1; s += 4) hq(IN, s - 0.02, s + 0.02, ht0 + 0.2, ht1 - 0.2, F + 0.012, COL.floorD);
  // 広間の天井。出口の階段が広間の南の部分に食い込んで上る (階段が長い出口) ときは、階段の上は抜く (階段の天井は階段が持つ)
  const sl = esc - ew / 2 - 0.15, sr = esc + ew / 2 + 0.15, tbot = etTopEarly - stairPlan(G, F).L;   // 階段の下の端の t
  if (tbot < ht1 - 0.5 && sl > hs0 && sr < hs1) {
    hq(CEILM, hs0, sl, ht0, ht1, CEILH, COL.ceil, true); hq(CEILM, sr, hs1, ht0, ht1, CEILH, COL.ceil, true);
    if (tbot > ht0) hq(CEILM, sl, sr, ht0, tbot, CEILH, COL.ceil, true);
  } else hq(CEILM, hs0, hs1, ht0, ht1, CEILH, COL.ceil, true);
  addUG(hs0, hs1, ht0, ht1, F, CEILH);
  const wall = (s0, t0, s1, t1, hint) => {
    const q = (a, b, c) => IN.quad(P(s0, t0, a), P(s1, t1, a), P(s1, t1, b), P(s0, t0, b), c, hint);
    q(F, F + 0.9, COL.stone); q(F + 0.9, F + 0.95, BLUE); q(F + 0.95, CEILH, COL.tile);
    wallC(s0, t0, s1, t1, F - 0.5, CEILH - F + 1, 0.15);
  };
  wall(hs0, ht0, hs0, ptc - pw / 2 - 0.15, SD); wall(hs0, ptc + pw / 2 + 0.15, hs0, ht1, SD);   // 西の端 (階段の口を残す)
  wall(hs1, ht0, hs1, ht1, neg(SD));
  wall(hs0, ht0, hs1, ht0, TD);
  wall(hs0, ht1, esc - ew / 2 - 0.15, ht1, neg(TD)); wall(esc + ew / 2 + 0.15, ht1, hs1, ht1, neg(TD));   // 南の壁 (出口の階段の口を残す)
  // 改札: ガラスの代わりに柵と改札機の列 (出口側と、ホームの階段の側を分ける)
  for (const [t0, t1] of [[ht0, gt0 - 0.5], [gt1 + 0.5, ht1]]) { box(IN, gs - 0.05, gs + 0.05, t0, t1, F, F + 1.1, COL.steel); wallC(gs, t0, gs, t1, F, 1.1, 0.08); }
  const NG = Math.max(2, Math.round((gt1 - gt0) / 1.0));
  for (let i = 0; i <= NG; i++) {
    const t = gt0 + (gt1 - gt0) * i / NG, w = 0.16;
    box(IN, gs - 0.9, gs + 0.9, t - w, t + w, F, F + 1.0, COL.steel, 'b', COL.black);
    box(IN, gs - 0.2, gs + 0.2, t - w - 0.01, t + w + 0.01, F + 0.55, F + 0.8, COL.green, 'b');
    col.poly.push([ring(gs - 0.9, gs + 0.9, t - w, t + w), F, F + 1.0]);
  }
  for (const s of [hs0 + 4, hs1 - 4]) for (const t of [ht0 + 2.2, (ht0 + ht1) / 2 - 1.5]) { cyl(IN, s, t, 0.4, F, CEILH, COL.salmon, 14); postC(s, t, 0.4, F, CEILH); }
  const lamps = [];
  for (let s = hs0 + 3; s < hs1 - 1; s += 5) for (let t = ht0 + 2.5; t < ht1 - 1; t += 4) if (!(Math.abs(s - esc) < ew / 2 + 1.5 && t > etTop - stairPlan(G, F).L - 1)) lamps.push([s, t, CEILH - 0.03, 2.0, 0.4]);
  sign(text([['東西線', 56, 46, '#fff', 30, 'left'], ['ホームへ  →', 34, 98, '#fff', 30, 'left']], '#009bbf', '#fff'), 384, 128, hs0 + 0.2, ptc, F + 2.6, 2.8, 0.9, 1, true);
  sign(text([['改札', 60, 56, '#fff', 40, 'left'], ['Ticket Gates', 28, 98, '#fff', 40, 'left']], '#2f9a5c', '#fff'), 384, 128, gs, (gt0 + gt1) / 2, F + 2.7, 2.8, 0.7, 1, true);
  { const tb = etTop - stairPlan(G, F).L, long = tb < ht1 - 0.5; sign(text([['2', 70, 64, '#fff', 60], ['出口  九段下駅  ↓', 40, 62, '#fff', 340, 'left']], '#009bbf', '#fff'), 640, 128, esc, long ? tb - 0.3 : ht1 - 0.2, F + (long ? 2.55 : 2.7), long ? 2.9 : 4.2, long ? 0.6 : 0.8, -1); }

  // ---- 出口の階段 (地上の端 tTop から -t へ下りて、広間の南の壁の口に着く)。実物 (Mapillary) は屋根の無い階段で、コンクリートの低い壁 (打ち放し) が両側に立つ。屋根・ガラスの箱はエレベーターだけ ----
  const KH = 1.15;   // 低い壁の高さ (地上から)
  const ef = flight('t', etTop, -1, esc, ew, G, F, COL.pave, (y, u0, u1) => (u1 > kt0 ? G + KH : y + HEAD), (u0, u1) => u1 > kt0);
  const [k0, k1] = [kt0, kt1], ws = ew / 2 + 0.15;
  for (const sgn of [-1, 1]) {
    box(S, esc + sgn * ws - 0.18, esc + sgn * ws + 0.18, k0, k1, G - 2.4, G + KH, COL.conc);   // 地面は傾いているので、下は深く
    box(S, esc + sgn * ws - 0.24, esc + sgn * ws + 0.24, k0, k1, G + KH, G + KH + 0.08, C('#cfccc4'));   // 笠木
    wallC(esc + sgn * ws, k0, esc + sgn * ws, k1, G - 0.5, KH + 1, 0.22);
  }
  // 敷石 (御影石の色。出入口の前の歩道) と点字ブロック (黄色の線。靖国通りに沿って)
  const PV = 0.04;   // 敷石は階段の口のまわりだけ (地形は傾いているので、広く敷くと地面に隠れる・浮く)
  hq(S, esc - ew / 2 - 1.6, esc - ew / 2, etTop, etTop + 4.5, G + PV, COL.granite); hq(S, esc + ew / 2, esc + ew / 2 + 1.6, etTop, etTop + 4.5, G + PV, COL.granite);
  hq(S, esc - ew / 2, esc + ew / 2, etTop, etTop + 4.5, G + PV, COL.granite);
  // エレベーター (ガラスの箱。灰色の腰壁・濃い灰色の薄い屋根)。階段の東の脇
  const ex0 = esc + ws + 1.6, ex1 = ex0 + 3.0, et0 = k0 + 2.0, et1 = et0 + 3.2;
  box(S, ex0, ex1, et0, et1, G - 2.4, G + 0.95, C('#a9a8a2'));
  box(S, ex0 + 0.05, ex1 - 0.05, et0 + 0.05, et1 - 0.05, G + 0.95, G + 2.75, COL.glass, 'ub');
  box(S, ex0 - 0.15, ex1 + 0.15, et0 - 0.15, et1 + 0.15, G + 2.75, G + 3.0, C('#4b4e52'));
  col.poly.push([ring(ex0, ex1, et0, et1), G - 0.4, G + 3.0]);
  sign(text([['エレベーター', 40, 36, '#fff', 192]], '#009bbf', '#fff'), 384, 72, ex0 + 1.5, et0 - 0.03, G + 2.2, 2.2, 0.45, -1);
  sign(text([['2', 90, 60, '#fff', 70], ['九段下駅', 56, 40, '#fff', 330, 'left'], ['東京メトロ 東西線・半蔵門線', 28, 100, '#fff', 330, 'left']], '#009bbf', '#fff'), 768, 128, esc, k1 + 0.15, G + KH + 0.75, ew + 1.5, 0.9, 1);
  // 地上の端 (出入口の床) の高さの当たり判定: 階段の上の端から出入口の南の端まで
  col.poly.push([ring(esc - ew / 2, esc + ew / 2, etTop - 0.05, k1 + 0.2), G - 0.4, G + 0.05]);
  // 階段の口の上の空間 (屋根は無い)
  addUG(esc - ew / 2 - 0.15, esc + ew / 2 + 0.15, k0, etTop, FLOORY, G + 12);

  // ---- 形をまとめる ----
  const outMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  const inMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.42 });
  inMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;'); };
  const add = (B, mat, name, cast = true) => { if (!B.p.length) return; const m = new THREE.Mesh(B.geometry(), mat); m.name = name; m.castShadow = cast; m.receiveShadow = true; g.add(m); };
  add(S, outMat, 'ext_site_out');
  add(IN, inMat, 'ext_site_in', false);
  add(CEILM, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'ext_site_ceil', false);
  const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.05, 1), new THREE.MeshBasicMaterial({ color: COL.lamp }), lamps.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(fr.sx, fr.sz)), V = new THREE.Vector3(), Sc = new THREE.Vector3();
  lamps.forEach(([s, t, y, ls_, lt_], i) => { const [x, z] = fr.xz(s, t); lm.setMatrixAt(i, M.compose(V.set(x, y, z), Q, Sc.set(lt_, 1, ls_))); });
  lm.name = 'ext_site_lamps'; lm.computeBoundingSphere(); g.add(lm);
  for (const m of signs) g.add(m);
  world.addColliders(col, true);
  for (const u of ugs) world.addUnderground(u, true);
  g.userData.counts = { lamps: lamps.length, pstairL: pf.L, estairL: ef.L, volumes: ugs.length, colliders: col.poly.length + col.line.length + col.circle.length };
  return g;
}
