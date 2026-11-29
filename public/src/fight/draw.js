// 格闘ゲームの画面 (canvas 2D)。論理座標 960 x 540 を、画面いっぱいに (縦横比を保って) 拡大して描く。
//   ・背景: 日本武道館の中 (八角形の天井・観客席・ペンライト・日の丸と垂れ幕・木の床)
//   ・キャラ: 棒人間ではなく、太い線の骨組みに服・髪の色を着せた、横向きの 2.5 頭身ではない普通の体つき。技ごとの姿勢 (POSES) を発生→持続→硬直で補間する
//   ・HUD: 体力 (ダメージの赤い残像つき)・名前・勝ちの印・残り時間・ラウンド・コンボ・FIGHT!/K.O. の文字
import { W, GROUND, MOVES, STAND_H } from './game.js';

export const H = 540;
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- 姿勢 ----------
// 角度は「真下 = 0、前へ振るほど + (ラジアン)」。a = 付け根、k/e = 関節 (付け根に対する角度)。lean = 胴の前傾。rot = 体ぜんたいを腰のまわりに回す (倒れる)
const BASE = { lean: 0.06, head: 0, aF: 0.55, eF: 2.0, aB: 0.2, eB: 2.3, lF: 0.38, kF: -0.3, lB: -0.42, kB: 0.35, rot: 0, hip: null, hipK: 0 };
const POSES = {
  stand:  {},
  walk:   {},
  crouch: { lean: 0.15, aF: 0.6, eF: 2.1, aB: 0.4, eB: 2.2, lF: 1.2, kF: -1.9, lB: 1.0, kB: -1.9 },
  block:  { lean: 0.02, aF: 1.0, eF: 2.2, aB: 1.15, eB: 2.1, lF: 0.3, kF: -0.25, lB: -0.4, kB: 0.3 },
  blockC: { lean: 0.1, aF: 1.0, eF: 2.2, aB: 1.15, eB: 2.1, lF: 1.2, kF: -1.9, lB: 1.0, kB: -1.9 },
  jump:   { lean: 0.05, aF: 0.7, eF: 1.8, aB: 0.2, eB: 1.9, lF: 0.9, kF: -1.5, lB: 0.3, kB: -1.2 },
  hit:    { lean: -0.32, head: -0.2, aF: -0.5, eF: 0.6, aB: -0.9, eB: 0.5, lF: 0.45, kF: -0.2, lB: -0.5, kB: 0.2 },
  hitHi:  { lean: -0.5, head: -0.3, aF: -0.9, eF: 0.3, aB: -1.2, eB: 0.3, lF: 0.6, kF: -0.1, lB: -0.7, kB: 0.1 },
  fall:   { lean: -0.2, aF: -1.5, eF: 0.2, aB: -1.7, eB: 0.2, lF: 0.9, kF: -0.3, lB: 0.4, kB: -0.2 },
  win:    { lean: 0.0, aF: 3.0, eF: 0.15, aB: 0.3, eB: 0.3, lF: 0.25, kF: -0.1, lB: -0.25, kB: 0.1 },
  // 技 (最大に伸びた姿勢)。構え (stand) から、ここまで補間する
  lp:     { lean: 0.12, aF: 1.55, eF: 0.0, aB: 0.0, eB: 2.4 },
  hp:     { lean: 0.38, aF: 1.5, eF: 0.0, aB: -0.6, eB: 1.0, lF: 0.8, kF: -0.4, lB: -0.7, kB: 0.1 },
  lk:     { lean: -0.12, aF: 0.4, eF: 2.2, aB: 0.2, eB: 2.3, lF: 1.4, kF: 0.15, lB: -0.15, kB: 0.1 },
  hk:     { lean: -0.3, head: -0.1, aF: 0.7, eF: 1.8, aB: -0.5, eB: 1.0, lF: 1.75, kF: 0.05, lB: -0.1, kB: 0.1 },
  clp:    { lean: 0.2, aF: 1.5, eF: 0.0, aB: 0.2, eB: 2.4, lF: 1.2, kF: -1.9, lB: 1.0, kB: -1.9 },
  chp:    { lean: 0.0, head: -0.1, aF: 2.8, eF: 0.1, aB: 0.2, eB: 2.4, lF: 0.7, kF: -0.8, lB: -0.3, kB: 0.3 },
  clk:    { lean: 0.25, aF: 0.6, eF: 2.1, aB: 0.4, eB: 2.2, lF: 1.55, kF: 0.0, lB: 0.8, kB: -1.7 },
  chk:    { lean: 0.5, aF: 0.0, eF: 0.4, aB: -1.0, eB: 0.4, lF: 1.5, kF: 0.05, lB: 0.5, kB: -1.5 },
  jp:     { lean: 0.15, aF: 1.55, eF: 0.0, aB: 0.0, eB: 2.4, lF: 0.9, kF: -1.5, lB: 0.3, kB: -1.2 },
  jk:     { lean: -0.2, aF: 0.6, eF: 1.9, aB: -0.3, eB: 1.2, lF: 1.5, kF: 0.1, lB: 0.2, kB: -1.0 },
  hado:   { lean: 0.28, aF: 1.5, eF: 0.0, aB: 1.5, eB: 0.0, lF: 0.9, kF: -0.5, lB: -0.8, kB: 0.2 },
  sho:    { lean: -0.1, head: -0.1, aF: 3.0, eF: 0.1, aB: 0.2, eB: 2.4, lF: 0.9, kF: -1.6, lB: 0.5, kB: -1.3 },
  throw:  { lean: 0.35, aF: 1.45, eF: 0.4, aB: 1.35, eB: 0.4, lF: 0.8, kF: -0.4, lB: -0.7, kB: 0.1 },
};
const mix = (a, b, t) => { const o = {}; for (const k in BASE) o[k] = k === 'hip' ? (a.hip ?? b.hip ?? null) : lerp(a[k] ?? BASE[k], b[k] ?? BASE[k], t); return o; };   // hip は null (= 足が地面につく高さを自動で決める) のまま
const full = (name) => ({ ...BASE, ...(POSES[name] || {}) });

// 1 人の姿勢 (f = Fighter、time = 秒)
export function poseOf(f, time = 0) {
  const bob = Math.sin(time * 5.5 + f.i) * 0.5;
  if (f.st === 'ko' || f.st === 'down') {
    const t = f.st === 'ko' ? clamp(f.t / 18, 0, 1) : clamp(f.t / 10, 0, 1);
    const p = mix(full('fall'), full('fall'), 0);
    // 倒れて横たわる: 体をうしろへ 90° 回し、腰は地面すれすれ
    p.rot = lerp(f.air ? 0.6 : 0, 1.5, ease(t)); p.hip = lerp(70, 16, ease(t));
    if (f.st === 'down' && f.kdT < 14) { const k = ease(1 - f.kdT / 14); p.rot = lerp(1.5, 0, k); p.hip = 16; p.hipK = k; }   // 起き上がる (腰は寝ている高さから、立った高さへ)
    return p;
  }
  if (f.st === 'hit') {
    if (f.air) { const p = full('fall'); p.rot = clamp(0.4 + (f.t / 20) * 0.8, 0.4, 1.2); return p; }
    if (f.blocked) return full(f.crouch ? 'blockC' : 'block');
    const p = full(f.stun > 14 ? 'hitHi' : 'hit'); return p;
  }
  if (f.st === 'land') return mix(full('crouch'), full('stand'), clamp(f.t / 12, 0, 1));
  if (f.st === 'attack' && f.move) {
    const m = MOVES[f.move], t = f.t, A = full(f.move), S = full(m.crouch ? 'crouch' : m.air ? 'jump' : 'stand');
    if (f.move === 'throw') return mix(S, A, ease(t / 4));
    if (m.air && f.move !== 'sho') return mix(full('jump'), A, ease(t / m.su));
    if (f.move === 'sho') { const k = f.air ? 1 : ease(t / m.su); return mix(S, A, k); }
    const e = t < m.su ? ease(t / m.su) : t <= m.su + m.ac ? 1 : 1 - ease((t - m.su - m.ac) / Math.max(1, m.rc));
    return mix(S, A, e);
  }
  if (f.winPose) return full('win');
  if (f.air) return full('jump');
  if (f.crouch) return f.block ? full('blockC') : full('crouch');
  if (f.block) return full('block');
  const p = full('stand');
  if (f.st === 'walk') {
    const ph = time * 9 * (Math.abs(f.vx) > 200 ? 1 : 0.8) * (f.vx * f.face >= 0 ? 1 : -1), s = Math.sin(ph), c = Math.cos(ph);
    p.lF += s * 0.5; p.kF = -0.35 + Math.max(0, c) * -0.5; p.lB -= s * 0.5; p.kB = 0.35 - Math.max(0, -c) * 0.8;
    p.lean += 0.04;
  } else { p.lean += bob * 0.015; p.eF += bob * 0.08; p.aF += bob * 0.04; p.lF += bob * 0.02; }
  return p;
}

// ---------- 見た目 ----------
export const LOOKS = {
  player: { name: 'あなた', skin: '#f6d9c6', hair: '#3a2a36', hairStyle: 'pony', top: '#26324d', accent: '#5fd3ff', pants: '#23252c', shoes: '#f4f4f4', glove: null, scale: 1 },
};

const SEG = { thigh: 46, shin: 46, torso: 62, upper: 33, fore: 31, headR: 17 };

// 骨組みの関節 (体の向き = +x が前、y が上。腰が原点。rot = 腰まわりの回転)
function skeleton(p, scale) {
  const S = scale;
  const rotp = (x, y) => { const c = Math.cos(-p.rot), s = Math.sin(-p.rot); return [x * c - y * s, x * s + y * c]; };   // 倒れるのは後ろ (-x 側)
  const leg = (a, k) => { const kx = SEG.thigh * Math.sin(a), ky = -SEG.thigh * Math.cos(a), b = a + k; return [[0, 0], [kx, ky], [kx + SEG.shin * Math.sin(b), ky - SEG.shin * Math.cos(b)]]; };
  const lF = leg(p.lF, p.kF), lB = leg(p.lB, p.kB);
  const lowest = Math.min(lF[2][1], lB[2][1]);
  const auto = -lowest * S, hip = p.hip != null ? lerp(p.hip, auto, p.hipK || 0) : auto;
  const tx = Math.sin(p.lean) * SEG.torso, ty = Math.cos(p.lean) * SEG.torso;           // 肩の中心
  const sh = [tx, ty];
  const arm = (a, e) => { const ex = sh[0] + SEG.upper * Math.sin(a), ey = sh[1] - SEG.upper * Math.cos(a), b = a + e; return [[sh[0], sh[1]], [ex, ey], [ex + SEG.fore * Math.sin(b), ey - SEG.fore * Math.cos(b)]]; };
  const aF = arm(p.aF, p.eF), aB = arm(p.aB, p.eB);
  const head = [tx + Math.sin(p.lean + p.head) * 26, ty + Math.cos(p.lean + p.head) * 26];
  const all = { lF, lB, aF, aB, sh, head, hipP: [0, 0] };
  const T = (pt) => { const q = rotp(pt[0] * S, pt[1] * S); return [q[0], q[1] + hip]; };
  const out = { hip, S };
  for (const k of ['lF', 'lB', 'aF', 'aB']) out[k] = all[k].map(T);
  out.sh = T(sh); out.head = T(head); out.hipP = [0, hip];
  return out;
}

// 足元の影 (3D のキャラのときも、これを先に描く)
function drawShadow(c, f) { c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.ellipse(f.x, GROUND + 6, 46 * (1 - Math.min(0.5, f.y / 500)), 9, 0, 0, TAU); c.fill(); }
// 1 人を描く (確認用に drawOne としても公開)
export const drawOne = (c, f, look, time) => drawFighter(c, f, look, time);
function drawFighter(c, f, look, time) {
  const p = poseOf(f, time), S = look.scale || 1;
  const sk = skeleton(p, S);
  const x0 = f.x, y0 = GROUND - f.y, dir = f.face;
  const P = (pt) => [x0 + pt[0] * dir, y0 - pt[1]];
  const line = (pts, w, col, outline = true) => {
    c.lineCap = 'round'; c.lineJoin = 'round';
    const path = () => { c.beginPath(); pts.forEach((q, i) => { const [a, b] = P(q); i ? c.lineTo(a, b) : c.moveTo(a, b); }); };
    if (outline) { path(); c.strokeStyle = '#14141c'; c.lineWidth = w + 5; c.stroke(); }
    path(); c.strokeStyle = col; c.lineWidth = w; c.stroke();
  };
  const dot = (q, r, col) => { const [a, b] = P(q); c.fillStyle = '#14141c'; c.beginPath(); c.arc(a, b, r + 2.5, 0, TAU); c.fill(); c.fillStyle = col; c.beginPath(); c.arc(a, b, r, 0, TAU); c.fill(); };
  const flash = f.flash > 0 && (f.flash & 2);
  const col = (k) => (flash ? '#ffffff' : look[k]);
  drawShadow(c, f);
  const W_LEG = 17 * S, W_ARM = 12 * S, W_TOR = 30 * S;
  const sleeve = look.sleeve || look.top;
  // 奥の腕・奥の脚
  line(sk.aB, W_ARM, sleeve === 'skin' ? col('skin') : col('top'));
  dot(sk.aB[2], 7 * S, look.glove ? col('glove') : col('skin'));
  line(sk.lB, W_LEG, col('pants')); dot(sk.lB[2], 9 * S, col('shoes'));
  // 髪 (ポニーテールは体の後ろ)
  const hd = sk.head, hr = SEG.headR * S;
  if (look.hairStyle === 'pony') {
    const hx = hd[0] - 14 * S, hy = hd[1] + 2;
    const sw = Math.sin(time * 6 + f.i) * 4 + (f.vx ? -Math.sign(f.vx * dir) * 6 : 0) - (f.air ? 6 : 0);
    line([[hx, hy], [hx - 16 * S + sw * 0.4, hy - 8 * S], [hx - 28 * S + sw, hy - 28 * S]], 11 * S, col('hair'));
  }
  if (look.hairStyle === 'long') line([[hd[0] - 8 * S, hd[1] + 4], [hd[0] - 18 * S, hd[1] - 14 * S], [hd[0] - 16 * S, hd[1] - 40 * S]], 17 * S, col('hair'));   // 長い髪 (体の後ろ)
  // 胴 (ジャケット)
  line([sk.hipP, sk.sh], W_TOR, col('top'));
  c.save();
  // ベルト・襟
  line([[sk.hipP[0] - 2, sk.hipP[1] + 3], [sk.hipP[0] + 2, sk.hipP[1] + 3]], W_TOR * 0.98, col('accent'), false);
  // 前の脚
  line(sk.lF, W_LEG, col('pants')); dot(sk.lF[2], 9 * S, col('shoes'));
  c.restore();
  // 頭
  dot(hd, hr, col('skin'));
  {
    const [hx, hy] = P(hd);
    c.fillStyle = col('hair'); c.beginPath(); c.arc(hx - dir * 2, hy - 3, hr * 1.02, Math.PI * (dir > 0 ? 0.9 : -0.1), Math.PI * (dir > 0 ? 2.15 : 1.1), false); c.closePath(); c.fill();   // 後頭部〜頭頂
    c.beginPath(); c.moveTo(hx + dir * hr * 0.95, hy - hr * 0.2); c.quadraticCurveTo(hx + dir * hr * 0.4, hy - hr * 1.3, hx - dir * hr * 0.2, hy - hr * 0.9); c.lineTo(hx - dir * hr * 0.4, hy - hr * 0.3); c.closePath(); c.fill();   // 前髪
    if (!f.st.match(/ko/)) {
      c.fillStyle = '#fff'; c.beginPath(); c.ellipse(hx + dir * hr * 0.45, hy - hr * 0.02, 4.2, 5.4, 0, 0, TAU); c.fill();
      c.fillStyle = '#3a2e5a'; c.beginPath(); c.ellipse(hx + dir * hr * 0.52, hy, 2.6, 4.2, 0, 0, TAU); c.fill();
      if (f.st === 'hit' && !f.blocked) { c.strokeStyle = '#14141c'; c.lineWidth = 2; c.beginPath(); c.moveTo(hx + dir * hr * 0.15, hy - 5); c.lineTo(hx + dir * hr * 0.75, hy + 1); c.stroke(); }   // 痛い目
      c.strokeStyle = '#14141c'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(hx + dir * hr * 0.55, hy + hr * 0.5); c.lineTo(hx + dir * hr * 0.85, hy + hr * 0.5 + (f.st === 'attack' ? 3 : 0)); c.stroke();   // 口
    } else {
      c.strokeStyle = '#14141c'; c.lineWidth = 2; for (const o of [-2, 4]) { c.beginPath(); c.moveTo(hx + dir * (hr * 0.3 + o) - 3, hy - 3); c.lineTo(hx + dir * (hr * 0.3 + o) + 3, hy + 3); c.moveTo(hx + dir * (hr * 0.3 + o) + 3, hy - 3); c.lineTo(hx + dir * (hr * 0.3 + o) - 3, hy + 3); c.stroke(); }
    }
    if (look.band) { c.strokeStyle = look.band; c.lineWidth = 4; c.beginPath(); c.arc(hx, hy, hr * 0.98, Math.PI * 1.15, Math.PI * 1.9); c.stroke(); }
  }
  // 手前の腕 (グローブ)
  line(sk.aF, W_ARM, sleeve === 'skin' ? col('skin') : col('top'));
  dot(sk.aF[2], 8 * S, look.glove ? col('glove') : col('skin'));
  if (look.glove) { const q = sk.aF[2]; dot(q, 9 * S, col('glove')); }
  if (f.air || f.st === 'attack' && f.move === 'sho') { /* 昇龍の炎は effects で */ }
}

// ---------- 背景 ----------
function drawStage(c, t, shake) {
  // 空間 (暗い紺)
  let g = c.createLinearGradient(0, 0, 0, GROUND);
  g.addColorStop(0, '#0b0d1f'); g.addColorStop(0.55, '#1b1f3d'); g.addColorStop(1, '#2d2a4c');
  c.fillStyle = g; c.fillRect(-40, -40, W + 80, GROUND + 60);
  // 天井: 八角形の屋根の骨 (放射状の梁)
  c.save(); c.translate(W / 2, -40);
  c.strokeStyle = 'rgba(120,130,190,.35)'; c.lineWidth = 3;
  for (let i = 0; i < 9; i++) { const a = Math.PI * (0.12 + i * 0.095); c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * 760, Math.sin(a) * 380); c.stroke(); }
  c.strokeStyle = 'rgba(120,130,190,.28)'; for (const r of [130, 240, 350]) { c.beginPath(); c.ellipse(0, 0, r * 1.6, r * 0.55, 0, 0, Math.PI); c.stroke(); }
  c.restore();
  // 天井の照明 (ゆっくり明滅)
  for (let i = 0; i < 7; i++) { const x = 80 + i * 133, a = 0.5 + 0.5 * Math.sin(t * 1.3 + i); const rg = c.createRadialGradient(x, 52, 2, x, 52, 34); rg.addColorStop(0, `rgba(255,244,200,${0.6 + a * 0.4})`); rg.addColorStop(1, 'rgba(255,244,200,0)'); c.fillStyle = rg; c.fillRect(x - 36, 16, 72, 72); }
  // 観客席 (奥に 3 段。シルエットとペンライト)
  const rows = [{ y: 235, h: 52, col: '#161733', n: 34, s: 1 }, { y: 275, h: 62, col: '#10102a', n: 28, s: 1.2 }, { y: 325, h: 80, col: '#0a0a1f', n: 22, s: 1.5 }];
  rows.forEach((r, ri) => {
    c.fillStyle = r.col; c.fillRect(-20, r.y, W + 40, r.h + 80);
    for (let i = 0; i < r.n; i++) {
      const x = (i + 0.5) * (W / r.n) + ((ri * 17) % 11), by = r.y + 12 + ((i * 7 + ri) % 5);
      c.fillStyle = ri % 2 ? '#1d1d3d' : '#202046';
      c.beginPath(); c.arc(x, by, 9 * r.s, 0, TAU); c.fill(); c.fillRect(x - 11 * r.s, by + 6 * r.s, 22 * r.s, 40);
      if ((i * 5 + ri * 3) % 4 === 0) {   // ペンライト
        const ph = t * 4 + i * 1.7 + ri, hue = (i * 47 + ri * 91) % 360, sway = Math.sin(ph) * 9;
        c.strokeStyle = `hsl(${hue} 95% 62%)`; c.lineWidth = 3.2; c.lineCap = 'round';
        c.beginPath(); c.moveTo(x + 8 * r.s, by + 10); c.lineTo(x + 8 * r.s + sway, by - 18 * r.s); c.stroke();
        c.fillStyle = `hsla(${hue} 95% 62%,.25)`; c.beginPath(); c.arc(x + 8 * r.s + sway, by - 18 * r.s, 9, 0, TAU); c.fill();
      }
    }
  });
  // 正面の壁: 日の丸と垂れ幕 (中央)
  c.fillStyle = '#e9e5da'; c.fillRect(W / 2 - 150, 78, 300, 118);
  c.strokeStyle = '#b9a56b'; c.lineWidth = 5; c.strokeRect(W / 2 - 150, 78, 300, 118);
  c.fillStyle = '#c6162b'; c.beginPath(); c.arc(W / 2, 137, 34, 0, TAU); c.fill();
  c.fillStyle = '#14141c'; c.font = 'bold 22px "Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('日本武道館', W / 2, 98); c.font = 'bold 15px sans-serif'; c.fillText('格 闘 大 会', W / 2, 180);
  for (const sx of [-1, 1]) {   // 左右の縦の垂れ幕
    const x = W / 2 + sx * 235; c.fillStyle = '#f3efe4'; c.fillRect(x - 24, 70, 48, 170); c.fillStyle = '#b3162a'; c.fillRect(x - 24, 70, 48, 8);
    c.fillStyle = '#14141c'; c.font = 'bold 26px "Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif'; const ch = sx < 0 ? '心技体' : '一撃必勝'; [...ch].forEach((s, i) => c.fillText(s, x, 102 + i * (ch.length > 3 ? 28 : 36)));
  }
  // 床: 板張り + 中央の円
  g = c.createLinearGradient(0, GROUND - 40, 0, H);
  g.addColorStop(0, '#6b4a2c'); g.addColorStop(1, '#3b2614'); c.fillStyle = g; c.fillRect(-40, GROUND - 24, W + 80, H - GROUND + 80);
  c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 2;
  for (let i = 0; i <= 14; i++) { const x = W / 2 + (i - 7) * 70; c.beginPath(); c.moveTo(W / 2 + (x - W / 2) * 0.45, GROUND - 24); c.lineTo(W / 2 + (x - W / 2) * 1.5, H + 20); c.stroke(); }
  for (const y of [GROUND + 4, GROUND + 22, GROUND + 50]) { c.beginPath(); c.moveTo(-20, y); c.lineTo(W + 20, y); c.stroke(); }
  c.fillStyle = 'rgba(255,255,255,.06)'; c.beginPath(); c.ellipse(W / 2, GROUND + 28, 300, 34, 0, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(255,230,160,.35)'; c.lineWidth = 3; c.beginPath(); c.ellipse(W / 2, GROUND + 28, 300, 34, 0, 0, TAU); c.stroke();
  // スポットライト
  c.globalCompositeOperation = 'lighter';
  for (const [x, a] of [[W * 0.3, 0.16], [W * 0.7, 0.16]]) { const lg = c.createLinearGradient(x, 52, x, GROUND); lg.addColorStop(0, `rgba(255,240,200,${a})`); lg.addColorStop(1, 'rgba(255,240,200,0)'); c.fillStyle = lg; c.beginPath(); c.moveTo(x - 6, 52); c.lineTo(x + 6, 52); c.lineTo(x + 150, GROUND + 20); c.lineTo(x - 150, GROUND + 20); c.closePath(); c.fill(); }
  c.globalCompositeOperation = 'source-over';
}

// ---------- 効果 ----------
function drawFx(c, g, t) {
  for (const f of g.fighters) {
    const fb = f.fireball;
    if (fb) {
      const col = f.i === 0 ? ['#7fe8ff', '#1c7bd8'] : ['#ffb06a', '#d8401c'];
      for (let k = 5; k >= 0; k--) { c.fillStyle = col[1]; c.globalAlpha = 0.12 * (6 - k); c.beginPath(); c.ellipse(fb.x - fb.dir * k * 14, fb.y, 22 - k * 2, 16 - k * 1.6, 0, 0, TAU); c.fill(); }
      c.globalAlpha = 1;
      const rg = c.createRadialGradient(fb.x, GROUND - fb.y, 2, fb.x, GROUND - fb.y, 28); rg.addColorStop(0, '#fff'); rg.addColorStop(0.35, col[0]); rg.addColorStop(1, col[1] + '00');
      c.fillStyle = rg; c.beginPath(); c.arc(fb.x, GROUND - fb.y, 28, 0, TAU); c.fill();
    }
    // 昇龍拳の炎
    if (f.st === 'attack' && f.move === 'sho' && f.air) {
      const col = f.i === 0 ? '#7fe8ff' : '#ffb06a';
      for (let k = 0; k < 6; k++) { const a = (t * 14 + k) % 1; c.fillStyle = col; c.globalAlpha = 0.5 * (1 - a); c.beginPath(); c.arc(f.x + f.face * 24 + Math.sin(k * 2 + t * 9) * 12, GROUND - f.y - 20 - a * 80, 16 * (1 - a) + 4, 0, TAU); c.fill(); }
      c.globalAlpha = 1;
    }
  }
  for (let i = g.fx.length - 1; i >= 0; i--) {
    const e = g.fx[i]; e.t++;
    const T = e.t / (e.k === 'hit' ? 14 : 12);
    if (T >= 1) { g.fx.splice(i, 1); continue; }
    c.save(); c.translate(e.x, GROUND - e.y);
    if (e.k === 'hit' || e.k === 'clash') {
      const R = (e.big ? 46 : 30) * (0.5 + T), n = e.big ? 10 : 7;
      c.globalAlpha = 1 - T;
      c.fillStyle = '#fff6b0'; c.beginPath();
      for (let k = 0; k < n * 2; k++) { const a = (k / (n * 2)) * TAU + e.x, r = k % 2 ? R * 0.42 : R; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      c.closePath(); c.fill(); c.fillStyle = '#ff5a3c'; c.beginPath();
      for (let k = 0; k < n * 2; k++) { const a = (k / (n * 2)) * TAU + e.x, r = (k % 2 ? R * 0.42 : R) * 0.55; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      c.closePath(); c.fill();
    } else if (e.k === 'guard') {
      c.globalAlpha = 1 - T; c.strokeStyle = '#8fd0ff'; c.lineWidth = 5; c.beginPath(); c.arc(0, 0, 14 + T * 30, -1.2, 1.2); c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, 10 + T * 22, -1.1, 1.1); c.stroke();
    }
    c.restore();
  }
  c.globalAlpha = 1;
}

// ---------- HUD ----------
const bar = (c, x, y, w, h, f, rev, hpNow, hpShown) => {
  c.save();
  c.fillStyle = '#14141c'; c.fillRect(x - 3, y - 3, w + 6, h + 6);
  c.fillStyle = '#4a1218'; c.fillRect(x, y, w, h);
  const wr = w * hpShown / f.hpMax, wy = w * hpNow / f.hpMax;
  c.fillStyle = '#d93a2b'; c.fillRect(rev ? x + w - wr : x, y, wr, h);            // ダメージの残像
  const gr = c.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, hpNow / f.hpMax < 0.3 ? '#ff7a5a' : '#fff07a'); gr.addColorStop(1, hpNow / f.hpMax < 0.3 ? '#e03a22' : '#f2a516');
  c.fillStyle = gr; c.fillRect(rev ? x + w - wy : x, y, wy, h);
  c.fillStyle = 'rgba(255,255,255,.3)'; c.fillRect(rev ? x + w - wy : x, y, wy, h * 0.35);
  c.restore();
};
function drawHud(c, g, ui, t) {
  const [a, b] = g.fighters;
  ui.shown = ui.shown || [a.hp, b.hp];
  ui.shown[0] = Math.max(a.hp, ui.shown[0] - 0.5 * (ui.shown[0] > a.hp ? 1 : 0)); ui.shown[1] = Math.max(b.hp, ui.shown[1] - 0.5 * (ui.shown[1] > b.hp ? 1 : 0));
  if (ui.shown[0] < a.hp) ui.shown[0] = a.hp; if (ui.shown[1] < b.hp) ui.shown[1] = b.hp;
  const bw = 370, by = 26, bh = 24;
  bar(c, 40, by, bw, bh, a, false, a.hp, ui.shown[0]);
  bar(c, W - 40 - bw, by, bw, bh, b, true, b.hp, ui.shown[1]);
  c.textBaseline = 'middle';
  c.font = 'bold 17px "Hiragino Sans","Yu Gothic","Noto Sans CJK JP",sans-serif';
  const label = (txt, x, al) => { c.textAlign = al; c.lineWidth = 4; c.strokeStyle = '#14141c'; c.strokeText(txt, x, 66); c.fillStyle = '#fff'; c.fillText(txt, x, 66); };
  label(ui.names[0], 42, 'left'); label(ui.names[1], W - 42, 'right');
  // 勝ちの印 (丸 2 つ)
  for (let i = 0; i < 2; i++) for (const [side, k] of [[0, 0], [1, 1]]) {
    const cx = side ? W - 52 - i * 22 : 52 + i * 22, cy = 88, won = g.wins[k] > i;
    c.fillStyle = won ? '#ffd23a' : 'rgba(0,0,0,.45)'; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, 7, 0, TAU); c.fill(); c.stroke();
  }
  // タイマー
  c.fillStyle = '#14141c'; c.fillRect(W / 2 - 38, 18, 76, 54);
  c.strokeStyle = '#d8b248'; c.lineWidth = 3; c.strokeRect(W / 2 - 38, 18, 76, 54);
  c.font = 'bold 40px "Arial Black",sans-serif'; c.textAlign = 'center'; c.fillStyle = g.timer <= 10 ? '#ff6b5a' : '#fff'; c.fillText(String(g.timer).padStart(2, '0'), W / 2, 47);
  // コンボ
  for (const f of g.fighters) {
    const o = g.fighters[1 - f.i];
    if (f.combo >= 2 && (o.st === 'hit' || o.st === 'down')) { ui.combo = { n: f.combo, who: f.i, t: 60 }; }
  }
  if (ui.combo && ui.combo.t > 0) {
    ui.combo.t--; const k = ui.combo, x = k.who === 0 ? 150 : W - 150, s = 1 + Math.min(0.4, (k.t > 52 ? (k.t - 52) * 0.05 : 0));
    c.save(); c.translate(x, 150); c.scale(s, s); c.textAlign = 'center'; c.font = 'italic 900 44px "Arial Black",sans-serif'; c.lineWidth = 7; c.strokeStyle = '#14141c'; c.fillStyle = '#ffd23a';
    c.strokeText(`${k.n} HIT!`, 0, 0); c.fillText(`${k.n} HIT!`, 0, 0); c.restore();
  }
}
function banner(c, txt, sub, k, col = '#ffd23a') {
  c.save(); c.translate(W / 2, 230); const s = 0.6 + 0.4 * ease(k * 4); c.scale(s, s); c.globalAlpha = Math.min(1, k * 5);
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'italic 900 86px "Arial Black","Hiragino Sans",sans-serif'; c.lineWidth = 12; c.strokeStyle = '#14141c'; c.lineJoin = 'round';
  c.strokeText(txt, 0, 0); c.fillStyle = col; c.fillText(txt, 0, 0);
  if (sub) { c.font = 'bold 26px "Hiragino Sans","Yu Gothic",sans-serif'; c.lineWidth = 5; c.strokeText(sub, 0, 58); c.fillStyle = '#fff'; c.fillText(sub, 0, 58); }
  c.restore();
}

// ---------- 画面 ----------
export class Stage {
  constructor(cv) { this.cv = cv; this.c = cv.getContext('2d'); this.f3d = null; this.ui = { names: ['', ''] }; this.resize(); }
  resize() {
    const cv = this.cv, dpr = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth || innerWidth, h = cv.clientHeight || innerHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    this.dpr = dpr; this.k = Math.min(w / W, h / H);
    if (this.f3d) this.f3d.resize(Math.min(1920, W * this.k * dpr), Math.min(1080, H * this.k * dpr)); this.ox = (w - W * this.k) / 2; this.oy = (h - H * this.k) / 2; this.w = w; this.h = h;
  }
  setNames(n0, n1) { this.ui.names = [n0, n1]; this.ui.shown = null; }
  // game: Game、looks: [自分, 相手]、time: 秒
  frame(g, looks, time, opts = {}) {
    const c = this.c, ui = this.ui;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#000'; c.fillRect(0, 0, this.w, this.h);
    c.save(); c.translate(this.ox, this.oy); c.scale(this.k, this.k);
    c.beginPath(); c.rect(0, 0, W, H); c.clip();
    let sx = 0, sy = 0;
    if (g.shake > 0) { sx = (Math.random() - 0.5) * g.shake; sy = (Math.random() - 0.5) * g.shake * 0.6; g.shake = Math.max(0, g.shake - 0.6); }
    c.translate(sx, sy);
    drawStage(c, time);
    // 描く順: 奥 → 手前 (攻撃しているほうを前に)
    const order = [0, 1].sort((i, j) => (g.fighters[i].st === 'attack' ? 1 : 0) - (g.fighters[j].st === 'attack' ? 1 : 0));
    const spr = this.f3d ? this.f3d.render(g, time) : null;   // 3D のキャラ (fighter3d.js)。まだ読み込み中・使えないときは、棒の骨組みの絵
    if (spr) { for (const i of order) drawShadow(c, g.fighters[i]); c.drawImage(spr, 0, 0, W, H); }
    else for (const i of order) drawFighter(c, g.fighters[i], looks[i], time);
    drawFx(c, g, time);
    c.translate(-sx, -sy);
    if (!opts.menu) drawHud(c, g, ui, time);
    // 文字
    if (opts.menu) { /* 選ぶ画面: 背景とキャラだけ */ }
    else if (g.phase === 'intro') {
      const t = g.pt;
      if (t < 60) banner(c, `ROUND ${g.round}`, ui.names[0] + '  vs  ' + ui.names[1], t / 60);
      else if (t < 110) banner(c, 'FIGHT!', '', Math.min(1, (t - 60) / 20), '#ff6b5a');
    } else if (g.phase === 'ko') {
      const k = Math.min(1, g.pt / 30);
      if (g.winner === -2) banner(c, 'DRAW', '', k, '#9fd0ff');
      else if (ui.timeup) banner(c, 'TIME UP', g.winner === 0 ? 'あなたの勝ち' : '相手の勝ち', k, '#9fd0ff');
      else banner(c, 'K.O.!', g.perfect && g.winner === 0 ? 'PERFECT!' : '', k, '#ff4a3a');
    }
    c.restore();
    // 暗い縁 (ビネット)
    if (opts.vignette !== false) { const rg = c.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.35, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75); rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(1, 'rgba(0,0,0,.35)'); c.fillStyle = rg; c.fillRect(0, 0, this.w, this.h); }
  }
}
