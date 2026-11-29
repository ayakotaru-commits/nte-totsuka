// 格闘ゲーム (日本武道館 格闘大会) の中身。画面・入力・音は持たない (純粋な計算。node でも動く: tools/dev/fight_test.mjs)。
//   ・1 コマ = 1/60 秒。Game.step(inputs) を 60 回/秒で呼ぶ。座標は画面の論理座標 (幅 W = 960、地面 GROUND = 470、右が +x)
//   ・2 人 (fighters[0] = 自分、[1] = 相手)。向きは常に相手の方 (face = ±1)。技はフレーム表 (MOVES): 発生 su → 持続 ac → 硬直 rc
//   ・入力 (inputs[i]) = { left, right, up, down, lp, hp, lk, hk, hado, sho } の押している間 true。hado/sho = コマンドの代わりのボタン (スマホ・簡単入力)
//   ・コマンド: ↓↘→+パンチ = 波動拳 (飛び道具)、→↓↘+パンチ = 昇龍拳 (対空・無敵つき)。前+強パンチ (近く) = 投げ
//   ・ガード: 相手と反対方向を押している間 (立ち・しゃがみ)。下段技はしゃがみガードだけ
export const W = 960, GROUND = 470, FPS = 60;
export const LIMITS = { minX: 70, maxX: W - 70 };
const GRAV = 2300, WALK = 230, BACK = 190, JUMP_VY = 880, JUMP_VX = 250, BODY = 34;   // 体の半幅
export const HP_MAX = 100, ROUND_TIME = 60, WINS = 2;
export const STAND_H = 178, CROUCH_H = 112;

// 技 (フレーム表)。y = 当たる高さ (地面から。[下, 上])、reach = 前へ届く距離 (体の中心から)、low = 下段 (しゃがみガードだけ)、kd = ダウンさせる
// hs = 当たったときの相手の硬直、bs = ガードされたときの相手の硬直、kb = 押し戻し (px)
export const MOVES = {
  lp:   { su: 4, ac: 3, rc: 7,  dmg: 5,  reach: 92,  y: [95, 160], hs: 15, bs: 10, kb: 30,  snd: 'swing1' },
  hp:   { su: 8, ac: 4, rc: 15, dmg: 11, reach: 108, y: [90, 165], hs: 22, bs: 14, kb: 70,  snd: 'swing2' },
  lk:   { su: 5, ac: 3, rc: 9,  dmg: 6,  reach: 104, y: [40, 120], hs: 16, bs: 11, kb: 36,  snd: 'swing1' },
  hk:   { su: 10, ac: 4, rc: 19, dmg: 13, reach: 126, y: [60, 150], hs: 24, bs: 15, kb: 80, kd: false, snd: 'swing2' },
  clp:  { su: 4, ac: 3, rc: 8,  dmg: 4,  reach: 88,  y: [40, 100], hs: 14, bs: 9,  kb: 26,  snd: 'swing1', crouch: true },
  chp:  { su: 6, ac: 6, rc: 18, dmg: 11, reach: 78,  y: [60, 200], hs: 26, bs: 14, kb: 20,  kd: true, snd: 'swing2', crouch: true, up: true },   // しゃがみ強パンチ = 対空のアッパー
  clk:  { su: 5, ac: 3, rc: 9,  dmg: 5,  reach: 100, y: [0, 36],   hs: 15, bs: 10, kb: 26,  snd: 'swing1', crouch: true, low: true },
  chk:  { su: 9, ac: 4, rc: 24, dmg: 10, reach: 132, y: [0, 36],   hs: 28, bs: 14, kb: 40,  kd: true, snd: 'swing2', crouch: true, low: true },   // 足払い
  jp:   { su: 3, ac: 14, rc: 0, dmg: 8,  reach: 82,  y: [20, 150], hs: 20, bs: 13, kb: 30,  snd: 'swing1', air: true },
  jk:   { su: 4, ac: 16, rc: 0, dmg: 10, reach: 96,  y: [0, 120],  hs: 22, bs: 14, kb: 36,  snd: 'swing2', air: true },
  hado: { su: 13, ac: 1, rc: 26, dmg: 12, reach: 0, y: [60, 150], hs: 22, bs: 14, kb: 60,  snd: 'hado', proj: true },
  sho:  { su: 3, ac: 10, rc: 30, dmg: 16, reach: 70, y: [0, 230],  hs: 34, bs: 20, kb: 40,  kd: true, snd: 'sho', inv: 12 },
  throw:{ su: 4, ac: 2, rc: 20, dmg: 12, reach: 76,  y: [0, 200],  hs: 40, bs: 40, kb: 90,  kd: true, snd: 'swing2', grab: true },
};
const FIREBALL = { speed: 420, w: 44, h: 40 };

const dirOf = (inp, face) => {   // 数字キーの向き表記 (向きに依存: 6 = 相手の方)。1〜9
  const l = !!inp.left, r = !!inp.right, u = !!inp.up, d = !!inp.down;
  let x = (r ? 1 : 0) - (l ? 1 : 0); x *= face; const y = u ? 1 : d ? -1 : 0;
  return 5 + y * 3 + x;
};
const NOIN = { left: 0, right: 0, up: 0, down: 0, lp: 0, hp: 0, lk: 0, hk: 0, hado: 0, sho: 0 };

export class Fighter {
  constructor(i, x, face, opt = {}) {
    this.i = i; this.x = x; this.y = 0; this.vx = 0; this.vy = 0; this.face = face; this.name = opt.name || ''; this.hpMax = opt.hp || HP_MAX; this.dmgMul = opt.dmg || 1;
    this.reset(x, face);
  }
  reset(x, face) {
    this.x = x; this.y = 0; this.vx = 0; this.vy = 0; this.face = face; this.hp = this.hpMax;
    this.st = 'idle'; this.t = 0; this.move = null; this.hit = false; this.stun = 0; this.crouch = false; this.block = false; this.inv = 0;
    this.hist = []; this.prev = NOIN; this.combo = 0; this.kdT = 0; this.fireball = null; this.air = false; this.jumpDir = 0; this.flash = 0; this.winPose = false;
  }
  get h() { return this.crouch || this.st === 'down' ? CROUCH_H : STAND_H; }
}

export class Game {
  constructor(opts = {}) {
    this.rng = opts.rng || Math.random;
    this.fighters = [new Fighter(0, 330, 1, opts.p1 || {}), new Fighter(1, W - 330, -1, opts.p2 || {})];
    this.round = 1; this.wins = [0, 0]; this.phase = 'intro'; this.pt = 0; this.timer = ROUND_TIME; this.timeAcc = 0;
    this.hitstop = 0; this.events = []; this.fx = []; this.shake = 0; this.winner = -1; this.matchWinner = -1; this.perfect = true; this.frame = 0;
    this.resetRound();
  }
  emit(e) { this.events.push(e); }
  resetRound() {
    const [a, b] = this.fighters;
    a.reset(330, 1); b.reset(W - 330, -1);
    this.phase = 'intro'; this.pt = 0; this.timer = ROUND_TIME; this.timeAcc = 0; this.hitstop = 0; this.fx.length = 0;
    this.emit({ type: 'round', n: this.round });
  }
  // 次のラウンドへ (勝敗が決まっていなければ)
  nextRound() { if (this.matchWinner >= 0) return false; this.round++; this.resetRound(); return true; }

  // ---- 1 コマ ----
  step(inputs) {
    this.frame++;
    this.events.length = 0;
    const [a, b] = this.fighters;
    this.pt++;
    if (this.phase === 'intro') { if (this.pt >= 110) { this.phase = 'fight'; this.pt = 0; this.emit({ type: 'fight' }); } this.settle(a); this.settle(b); return; }
    if (this.hitstop > 0) { this.hitstop--; return; }
    if (this.phase === 'fight') {
      this.timeAcc++; if (this.timeAcc >= FPS) { this.timeAcc = 0; this.timer = Math.max(0, this.timer - 1); }
      for (const f of this.fighters) this.control(f, inputs[f.i] || NOIN);
    } else { for (const f of this.fighters) this.control(f, NOIN, true); }
    for (const f of this.fighters) this.move(f);
    this.pushApart();
    for (const f of this.fighters) this.strike(f);
    for (const f of this.fighters) this.project(f);
    for (const f of this.fighters) { if (f.flash > 0) f.flash--; if (f.inv > 0) f.inv--; }
    // 相手の方を向く (地上で、動作中でないとき)
    for (const f of this.fighters) { const o = this.fighters[1 - f.i]; if (!f.air && f.st !== 'attack' && f.st !== 'hit' && f.st !== 'down' && f.st !== 'ko') f.face = o.x >= f.x ? 1 : -1; }
    for (const f of this.fighters) this.keepIn(f);
    if (this.phase === 'fight') this.judge();
    else if (this.phase === 'ko' && this.pt === 150) this.emit({ type: 'roundEnd' });
  }
  settle(f) { f.y = 0; f.st = 'idle'; }
  keepIn(f) { f.x = Math.max(LIMITS.minX, Math.min(LIMITS.maxX, f.x)); }

  // ---- 操作 → 状態 ----
  control(f, inp, locked) {
    const o = this.fighters[1 - f.i];
    const d = dirOf(inp, f.face);
    // 入力の履歴 (コマンド判定用。最近 24 コマ)
    f.hist.push(d); if (f.hist.length > 24) f.hist.shift();
    const pr = (k) => inp[k] && !f.prev[k];   // 押した瞬間
    const press = locked ? {} : { lp: pr('lp'), hp: pr('hp'), lk: pr('lk'), hk: pr('hk'), hado: pr('hado'), sho: pr('sho') };
    f.prev = inp;
    f.t++;
    if (f.st === 'ko') return;
    if (f.st === 'down') { f.kdT--; if (f.kdT <= 0) { f.st = 'idle'; f.inv = 14; f.t = 0; f.crouch = false; } return; }
    if (f.st === 'hit') { f.stun--; if (f.stun <= 0 && !f.air) { f.st = 'idle'; f.t = 0; f.blocked = false; } return; }
    if (f.st === 'land') { f.stun--; if (f.stun <= 0) { f.st = 'idle'; f.t = 0; } return; }
    if (f.st === 'throwHeld') return;
    if (f.st === 'attack') {
      const m = MOVES[f.move], dur = m.su + m.ac + m.rc;
      if (!f.air && f.t >= dur) { f.st = 'idle'; f.move = null; f.t = 0; }
      return;
    }
    // 地上
    if (!f.air) {
      f.crouch = !locked && (d === 1 || d === 2 || d === 3);
      // 技を出す (しゃがみ・立ち)
      const cmd = this.command(f, press);
      if (cmd) { this.startMove(f, cmd); return; }
      // 歩き・ジャンプ
      if (!locked && (d === 7 || d === 8 || d === 9)) {
        f.air = true; f.vy = JUMP_VY; f.jumpDir = d === 9 ? 1 : d === 7 ? -1 : 0; f.vx = f.jumpDir * JUMP_VX * f.face; f.st = 'jump'; f.t = 0; f.crouch = false; this.emit({ type: 'jump', who: f.i }); return;
      }
      const walk = locked ? 0 : (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      f.vx = f.crouch ? 0 : walk * ((walk * f.face > 0) ? WALK : BACK);
      f.st = f.crouch ? 'crouch' : walk ? 'walk' : 'idle';
      // ガード: 相手と反対方向を押している
      f.block = !locked && (walk * f.face < 0 || (f.crouch && (d === 1)));
      return;
    }
    // 空中
    if (f.st === 'jump' && !locked) {
      const m = pr('lp') || pr('hp') ? 'jp' : pr('lk') || pr('hk') ? 'jk' : null;
      if (m) this.startMove(f, m);
    }
  }
  // 入力から出す技 (無ければ null)
  command(f, p) {
    if (!(p.lp || p.hp || p.lk || p.hk || p.hado || p.sho)) return null;
    const o = this.fighters[1 - f.i];
    if (p.sho) return 'sho';
    if (p.hado) return f.fireball ? null : 'hado';
    const punch = p.lp || p.hp;
    if (punch) {
      // 直近のコマンド入力 (24 コマ以内): ↓↘→ (波動拳)・→↓↘ (昇龍拳)。最後に押していた向きが → なら波動拳、↘↓ なら昇龍拳
      const seq = (s) => { let k = 0; for (const x of f.hist) if (s[k].includes(x) && ++k >= s.length) return true; return false; };
      const last = [...f.hist].reverse().find((x) => x !== 5);
      if ((last === 6 || last === 9) && seq([[2, 1], [3], [6, 9]])) return f.fireball ? null : 'hado';
      if ((last === 3 || last === 2) && seq([[6, 9], [2, 1], [3]])) return 'sho';
      // 投げ: 近くで 前 + 強パンチ
      if (p.hp && Math.abs(o.x - f.x) < MOVES.throw.reach && f.hist[f.hist.length - 1] === 6 && !o.air && o.st !== 'down' && o.st !== 'hit') return 'throw';
      return f.crouch ? (p.hp ? 'chp' : 'clp') : (p.hp ? 'hp' : 'lp');
    }
    if (f.crouch) return p.hk ? 'chk' : 'clk';
    return p.hk ? 'hk' : 'lk';
  }
  startMove(f, name) {
    const m = MOVES[name];
    f.st = 'attack'; f.move = name; f.t = 0; f.hit = false; f.block = false;
    if (!m.air) { f.vx = 0; f.crouch = !!m.crouch; }
    if (m.inv) f.inv = Math.max(f.inv, m.inv);
    if (name === 'sho') { f.vx = 120 * f.face; f.vy = 0; }
    this.emit({ type: 'move', who: f.i, move: name });
  }

  // ---- 動き ----
  move(f) {
    const dt = 1 / FPS;
    if (f.air) {
      f.vy -= GRAV * dt; f.y += f.vy * dt; f.x += f.vx * dt;
      if (f.y <= 0 && f.vy <= 0) {
        f.y = 0; f.vy = 0; f.air = false; f.vx = 0;
        if (f.st === 'hit') this.knockDown(f);
        else if (f.st === 'attack' && f.move === 'sho') { f.st = 'land'; f.stun = 16; f.move = null; this.emit({ type: 'land', who: f.i }); }
        else { f.st = 'idle'; f.move = null; f.t = 0; this.emit({ type: 'land', who: f.i }); }
      }
    } else if (f.st === 'attack' && f.move === 'sho') {
      const m = MOVES.sho;
      if (f.t === m.su) { f.air = true; f.vy = 880; f.vx = 90 * f.face; } else f.x += f.vx * dt;
    } else if (f.st === 'hit' || f.st === 'down' || f.st === 'ko') { f.x += f.vx * dt; f.vx *= 0.9; if (Math.abs(f.vx) < 8) f.vx = 0; }
    else f.x += f.vx * dt;
    this.keepIn(f);
  }
  pushApart() {
    const [a, b] = this.fighters;
    if (a.air && b.air) return;
    const d = b.x - a.x, min = BODY * 2;
    if (Math.abs(d) < min && Math.abs(a.y - b.y) < 140) {
      const push = (min - Math.abs(d)) / 2, s = d >= 0 ? 1 : -1;
      // 壁ぎわで押し出された側の逆へ
      a.x -= push * s; b.x += push * s; this.keepIn(a); this.keepIn(b);
      if (Math.abs(b.x - a.x) < min - 0.5) { const aWall = a.x <= LIMITS.minX + 0.5 || a.x >= LIMITS.maxX - 0.5; if (aWall) b.x = a.x + s * min; else a.x = b.x - s * min; this.keepIn(a); this.keepIn(b); }
    }
  }

  // ---- 当たり ----
  boxOf(f) { return { x0: f.x - BODY, x1: f.x + BODY, y0: f.y, y1: f.y + f.h }; }
  strike(f) {
    if (f.st !== 'attack' || f.hit) return;
    const m = MOVES[f.move];
    if (m.proj) { if (f.t === m.su) { f.fireball = { x: f.x + f.face * 56, y: 88, dir: f.face, t: 0 }; f.hit = true; this.emit({ type: 'fireball', who: f.i }); } return; }
    if (f.t <= m.su || f.t > m.su + m.ac) return;
    const o = this.fighters[1 - f.i];
    if (o.inv > 0 || o.st === 'down' || o.st === 'ko') return;
    const front = f.x + f.face * m.reach, x0 = Math.min(f.x, front), x1 = Math.max(f.x, front);
    const ob = this.boxOf(o);
    const hy0 = f.y + m.y[0], hy1 = f.y + m.y[1];
    if (x1 < ob.x0 || x0 > ob.x1 || hy1 < ob.y0 || hy0 > ob.y1) return;
    this.connect(f, o, m, f.move);
  }
  project(f) {
    const fb = f.fireball; if (!fb) return;
    const o = this.fighters[1 - f.i];
    fb.x += fb.dir * FIREBALL.speed / FPS; fb.t++;
    if (fb.x < -60 || fb.x > W + 60) { f.fireball = null; return; }
    const ob = this.boxOf(o);
    if (o.inv <= 0 && o.st !== 'down' && o.st !== 'ko' && fb.x + FIREBALL.w / 2 > ob.x0 && fb.x - FIREBALL.w / 2 < ob.x1 && fb.y + FIREBALL.h / 2 > ob.y0 && fb.y - FIREBALL.h / 2 < ob.y1) {
      this.connect(f, o, MOVES.hado, 'hado'); f.fireball = null;
    }
    const of = o.fireball;   // 飛び道具どうしは打ち消し合う
    if (of && f.fireball && Math.abs(of.x - f.fireball.x) < FIREBALL.w) { this.fx.push({ k: 'clash', x: (of.x + f.fireball.x) / 2, y: 100, t: 0 }); o.fireball = null; f.fireball = null; this.emit({ type: 'clash' }); }
  }
  // 当たった・ガードされた
  connect(f, o, m, name) {
    const lowOK = !m.low || o.crouch;
    const canBlock = o.block && !m.grab && (o.st === 'idle' || o.st === 'walk' || o.st === 'crouch') && lowOK && !o.air;
    f.hit = true;
    const mid = [(f.x + o.x) / 2 + f.face * 10, f.y + (m.y[0] + m.y[1]) / 2];
    const pos = { x: o.x - f.face * 8, y: Math.max(40, Math.min(150, o.y + (m.y[0] + m.y[1]) / 2)) };
    if (canBlock) {
      o.st = 'hit'; o.block = true; o.stun = m.bs; o.air = false; o.t = 0; o.blocked = true; o.vx = f.face * m.kb * 1.6; f.vx = -f.face * (f.x < 120 || f.x > W - 120 ? 0 : 0);
      if (m.proj || name === 'sho') o.hp = Math.max(1, o.hp - Math.ceil(m.dmg * 0.12));
      this.hitstop = 4; this.fx.push({ k: 'guard', x: pos.x, y: pos.y, t: 0 }); this.emit({ type: 'block', who: o.i, move: name });
      f.combo = 0; this.pushBack(f, o, m, 0.5);
      return;
    }
    const dmg = Math.round(m.dmg * f.dmgMul * (1 + 0.1 * Math.min(f.combo, 5)));
    o.hp = Math.max(0, o.hp - dmg);
    f.combo = (o.st === 'hit' || o.st === 'down') ? f.combo + 1 : 1;
    o.blocked = false; o.block = false; o.flash = 8; o.crouch = false;
    o.st = 'hit'; o.stun = m.hs; o.t = 0; o.move = null; o.vx = f.face * m.kb * 1.8;
    if (name === 'sho' || m.kd || o.hp <= 0) { o.air = true; o.vy = name === 'sho' ? 780 : 460; o.vx = f.face * (name === 'sho' ? 150 : 260); o.stun = 99; }
    else if (o.air) { o.vy = Math.max(o.vy, 200); o.stun = 99; }
    this.hitstop = name === 'hado' ? 7 : m.dmg >= 10 ? 9 : 6;
    this.fx.push({ k: 'hit', x: pos.x, y: pos.y, t: 0, big: m.dmg >= 10 });
    this.shake = m.dmg >= 10 ? 8 : 4;
    this.emit({ type: 'hit', who: o.i, by: f.i, move: name, dmg, combo: f.combo });
    this.pushBack(f, o, m, 0.4);
  }
  pushBack(f, o, m, k) {
    // 壁ぎわでは、攻めた側が下がる
    if (o.x <= LIMITS.minX + 2 || o.x >= LIMITS.maxX - 2) f.vx = -f.face * m.kb * k * 2; else f.vx = 0;
    if (!f.air && f.vx) { f.x += f.vx / FPS * 3; this.keepIn(f); f.vx = 0; }
  }
  knockDown(f) {
    f.air = false; f.y = 0; f.vy = 0; f.st = f.hp <= 0 ? 'ko' : 'down'; f.kdT = 34; f.t = 0; f.vx *= 0.3; f.move = null;
    this.shake = 6; this.emit({ type: 'down', who: f.i });
  }

  // ---- ラウンドの勝ち負け ----
  judge() {
    const [a, b] = this.fighters;
    let w = -1;
    if (a.hp <= 0 && b.hp <= 0) w = -2;
    else if (a.hp <= 0) w = 1; else if (b.hp <= 0) w = 0;
    else if (this.timer <= 0) w = a.hp === b.hp ? -2 : a.hp > b.hp ? 0 : 1;
    if (w === -1) return;
    // KO は倒れて着地してから (空中で飛んでいる間は待つ)
    if (this.timer > 0 && (a.air && a.hp <= 0 || b.air && b.hp <= 0)) return;
    this.phase = 'ko'; this.pt = 0; this.winner = w; this.hitstop = Math.max(this.hitstop, w === -2 ? 0 : 14);
    if (w >= 0) { this.wins[w]++; if (w === 1) this.perfect = false; } else this.perfect = false;   // 引き分けは、どちらにも勝ちがつかず、もう 1 ラウンド
    const ko = a.hp <= 0 || b.hp <= 0;
    for (const f of this.fighters) { f.fireball = null; if (f.hp <= 0) { f.st = 'ko'; } }
    this.emit({ type: ko ? 'ko' : 'timeup', winner: w, perfect: ko && w === 0 && a.hp === a.hpMax });
    if (this.wins[0] >= WINS) this.matchWinner = 0; else if (this.wins[1] >= WINS) this.matchWinner = 1;
    for (const f of this.fighters) if (f.i === w && f.hp > 0) f.winPose = true;
  }
}

// ---- 相手 (CPU) の操作。level 1〜3。毎コマ呼んで、押す入力を返す ----
export class Brain {
  constructor(game, i, level = 1, rng = Math.random) {
    this.g = game; this.i = i; this.level = level; this.rng = rng; this.inp = { ...NOIN }; this.hold = 0; this.plan = 'wait'; this.react = 0; this.lastSaw = null; this.cool = 30;
  }
  tick() {
    const g = this.g, me = g.fighters[this.i], o = g.fighters[1 - this.i], L = this.level, r = this.rng;
    const inp = { left: 0, right: 0, up: 0, down: 0, lp: 0, hp: 0, lk: 0, hk: 0, hado: 0, sho: 0 };
    this.inp = inp;
    if (g.phase !== 'fight' || me.st === 'ko') return inp;
    const dx = o.x - me.x, dist = Math.abs(dx), fwd = dx > 0 ? 'right' : 'left', back = dx > 0 ? 'left' : 'right';
    if (this.cool > 0) this.cool--;
    // 相手の攻撃に気づく (反応の遅れ: レベルが低いほど大きい)
    const threat = (o.st === 'attack' && !MOVES[o.move].proj && dist < MOVES[o.move].reach + 50) || (o.fireball && Math.abs(o.fireball.x - me.x) < 190) || (o.air && dist < 190);
    if (threat) this.react++; else this.react = 0;
    const delay = [18, 10, 5][L - 1] ?? 10;
    const guardP = [0.45, 0.72, 0.92][L - 1] ?? 0.7;
    if (this.react > delay && !this.guardOff) { if (this.guardOff == null) this.guardOff = r() > guardP; }
    if (!threat) this.guardOff = null;
    if (threat && this.react > delay && !this.guardOff && me.st !== 'attack' && me.st !== 'hit') {
      inp[back] = 1;
      const low = o.st === 'attack' && MOVES[o.move].low; if (low || (o.fireball && r() < 0.5) || this.crouchGuard) inp.down = 1; // 下段・飛び道具はしゃがむ
      // 反撃: ジャンプしてきたら対空
      if (o.air && dist < 150 && r() < [0.15, 0.4, 0.7][L - 1]) { inp[back] = 0; inp.down = 0; inp.sho = 1; }
      return inp;
    }
    if (me.st === 'hit' || me.st === 'down' || me.st === 'attack' || me.air) return inp;
    if (this.cool > 0) { return inp; }
    const R = (p) => r() < p;
    // 距離ごとの行動
    if (o.air && dist < 170 && R([0.25, 0.5, 0.8][L - 1])) { inp.sho = 1; this.cool = 20; return inp; }
    if (dist > 360) {
      if (R([0.015, 0.02, 0.03][L - 1]) && !me.fireball) { inp.hado = 1; this.cool = 26; return inp; }
      if (R(0.01)) { inp.up = 1; inp[fwd] = 1; return inp; }
      inp[fwd] = 1; return inp;
    }
    if (dist > 150) {
      if (R([0.01, 0.015, 0.02][L - 1]) && !me.fireball) { inp.hado = 1; this.cool = 30; return inp; }
      if (R(0.012 * L)) { inp.up = 1; inp[fwd] = 1; return inp; }   // 飛び込み
      if (R(0.05)) { inp[back] = 1; return inp; }
      inp[fwd] = 1; return inp;
    }
    // 近い
    const roll = r();
    const atkP = [0.055, 0.085, 0.12][L - 1];
    if (roll < atkP) {
      const k = r();
      if (dist < MOVES.throw.reach && k < 0.2 * L / 2 && !o.air) { inp[fwd] = 1; inp.hp = 1; }
      else if (k < 0.3) inp.lp = 1;
      else if (k < 0.5) inp.lk = 1;
      else if (k < 0.7) inp.hp = 1;
      else if (k < 0.85) { inp.down = 1; inp.lk = 1; }
      else inp.hk = 1;
      this.cool = [20, 14, 8][L - 1] + Math.floor(r() * 10);
      return inp;
    }
    if (roll < atkP + 0.03) { inp[back] = 1; return inp; }
    if (dist > 100) inp[fwd] = 1;
    return inp;
  }
}
