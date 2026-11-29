// イベント「日本武道館 格闘大会」(日本武道館の正面の入口。地図の外のランドマーク。detail/budokan.js)。ストリートファイター II のような 2D 対戦格闘。
//   ・入口 (正面の庇の下) に少しとどまると、入るかを聞く。「はい」(Y / Enter / ボタン) で画面いっぱいの格闘ゲームになる (街の描画は止める。main.js)
//   ・3 人の格闘家 (CPU) を順に倒す 3 人抜き。1 試合 = 2 ラウンド先取、1 ラウンド 60 秒。体力ゲージ・コンボ・必殺技 (波動拳・昇龍拳)・投げ・ガード (立ち/しゃがみ・下段)
//   ・操作 (キーボード): 移動 ←→ / A D、ジャンプ ↑ / W、しゃがみ ↓ / S、弱パンチ J、強パンチ U、弱キック K、強キック I、波動拳 ↓↘→+パンチ (または O)、昇龍拳 →↓↘+パンチ (または L)、
//     投げ = 近くで →+強パンチ、ガード = 相手と反対の向きを押す。スマホは画面のパッド (波動・昇龍ボタンつき)
//   ・全部勝つと経験値とボーナス (status.js の 'fight')。自分の画面だけの出来事 (マルチプレイのほかの人には見えない)
// 中身は game.js (純粋な計算。tools/dev/fight_test.mjs で確認)、画面は draw.js、音は sfx.js。
// URL: ?fight 開いてすぐ選ぶ画面へ / ?fight=auto さらに自動で最後まで戦う (確認用) / ?fight=ask 入口に立つだけ / ?nofight 無効に
import { Game, Brain } from './game.js';
import { Stage, LOOKS } from './draw.js';
import * as S from './sfx.js';
import { EXP } from '../status.js';

const STORE = 'fight.v1';
const $ = (id) => document.getElementById(id);
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } };
const save = (o) => { try { localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) { /* 保存できない */ } };

// 入口の場所 (本体の座標: x 左・z 前。正面の庇の下の石畳、扉の前)。ランドマークの位置と向きは index.json の landmarks (look: 'budokan')
export const ENTRANCE = { lx: [-9, 9], lz: [55.5, 64], warp: { lz: 74 } };

export const OPPONENTS = [
  { id: 'iwasaki', name: '岩崎 鉄心', title: '柔道家', level: 1, hp: 100, dmg: 1,
    look: { name: '岩崎 鉄心', skin: '#e8c3a0', hair: '#1b1b22', hairStyle: 'short', top: '#f2f0ea', accent: '#1a1a1a', pants: '#eceae2', shoes: '#cfc8b8', glove: null, scale: 1.03 },
    v3: { body: 'male', hs: 1.0, hair: 'hairsample_male', hairColor: '#1b1b22', skinColor: '#e8c3a0', outfits: { tops: 'hairsample_male_tops', bottoms: 'basem_bottoms' } } },
  { id: 'kurenai', name: '紅 蘭華', title: '拳法家', level: 2, hp: 110, dmg: 1,
    look: { name: '紅 蘭華', skin: '#f6d9c6', hair: '#7a1630', hairStyle: 'long', top: '#c4122f', accent: '#ffd23a', pants: '#2b1a2e', shoes: '#ffd23a', glove: '#ffd23a', scale: 0.97 },
    v3: { body: 'female', hs: 0.97, hair: 'avatar_g', hairColor: '#7a1630', outfits: { tops: 'lyla_tank', bottoms: 'lyla_shorts', shoes: 'lyla_boots' } } },
  { id: 'musashi', name: '武蔵 王牙', title: '武道館の主', level: 3, hp: 130, dmg: 1.1,
    look: { name: '武蔵 王牙', skin: '#d9a77d', hair: '#ececf4', hairStyle: 'short', top: '#2a2a5e', accent: '#d4a937', pants: '#16163a', shoes: '#16163a', band: '#c8102e', glove: '#d4a937', scale: 1.1 },
    v3: { body: 'male', hs: 1.08, hair: 'hairsample_male', hairColor: '#ececf4', skinColor: '#d9a77d', outfits: { tops: 'basem_tops', bottoms: 'r_widepants2' } } },
];
const DIFFS = { easy: { name: 'やさしい', d: -1, hp: 0.85 }, normal: { name: 'ふつう', d: 0, hp: 1 }, hard: { name: 'つよい', d: 1, hp: 1.15 } };
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', Space: 'up', ArrowDown: 'down', KeyS: 'down',
  KeyJ: 'lp', KeyU: 'hp', KeyK: 'lk', KeyI: 'hk', KeyO: 'hado', KeyL: 'sho',
};
const inPoly = (poly, x, z) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
};

export class Fight {
  constructor({ player, status, ext, onClose, wardrobe, hairStyle }) {
    this.wardrobe = wardrobe || null; this.hairStyle = hairStyle || null; this.f3d = null;
    this.player = player; this.status = status || null; this.onClose = onClose || (() => {});
    this.state = 'idle';   // idle / ask / menu / fight / pause / end
    this.armed = true; this.dwell = 0; this.answer = null; this.disabled = false;
    this.cfg = Object.assign({ diff: 'normal', bgm: true, clears: 0, bestWins: 0 }, load());
    this.keys = {}; this.pad = {}; this.tap = {}; this.padPtr = new Map(); this.acc = 0; this.game = null; this.brains = null; this.stage = null; this.idx = 0; this.autoPlay = false; this.autoOpen = false; this.pending = null;
    this.ui = { ask: $('fg-ask'), root: $('fg-root'), cv: $('fg-canvas'), card: $('fg-card'), pad: $('fg-pad'), help: $('fg-help'), touch: $('touch-ui') };
    // 入口の場所 (本体の座標 → 地図の座標)
    const lm = ((ext && ext.landmarks) || []).find((l) => l.look === 'budokan');
    if (!lm || !this.ui.root) { this.disabled = true; this.site = null; }
    else {
      const sn = Math.sin(lm.yaw), cs = Math.cos(lm.yaw), Wd = (lx, lz) => [lm.x + cs * lx + sn * lz, lm.z - sn * lx + cs * lz];
      const [x0, x1] = ENTRANCE.lx, [z0, z1] = ENTRANCE.lz, w = ENTRANCE.warp;
      const wp = Wd(0, w.lz);
      this.site = { zone: [Wd(x0, z0), Wd(x1, z0), Wd(x1, z1), Wd(x0, z1)], center: Wd(0, (z0 + z1) / 2), gy: lm.gy,
        warp: { x: wp[0], z: wp[1], y: lm.gy + 0.12, face: Math.atan2(lm.x - wp[0], lm.z - wp[1]) } };
    }
    if (!this.disabled) this.bind();
  }
  get active() { return this.state === 'menu' || this.state === 'fight' || this.state === 'pause' || this.state === 'end'; }
  show(el, on) { if (el) el.hidden = !on; }

  // ---- 入力 ----
  bind() {
    addEventListener('keydown', (ev) => this.onKey(ev, true), { capture: true });
    addEventListener('keyup', (ev) => this.onKey(ev, false), { capture: true });
    addEventListener('blur', () => { this.keys = {}; this.pad = {}; this.padPtr.clear(); });
    addEventListener('resize', () => { if (this.stage && this.active) { this.stage.resize(); this.layout(); } });
    for (const id of ['fg-yes', 'fg-no']) { const b = $(id); if (b) b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.answer = id === 'fg-yes' ? 'yes' : 'no'; }); }
    this.ui.root.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-act]'); if (!b) return;
      ev.preventDefault(); ev.stopPropagation(); this.act(b.dataset.act, b.dataset.v);
    });
    // スマホのパッド: 押している間 true。指を離す・ほかへ動かすと外す
    if (this.ui.pad) {
      const rel = (ev) => { const k = this.padPtr.get(ev.pointerId); if (k) { this.padPtr.delete(ev.pointerId); this.pad[k] = Math.max(0, (this.pad[k] || 1) - 1); } };
      this.ui.pad.addEventListener('pointerdown', (ev) => {
        const b = ev.target.closest && ev.target.closest('[data-k]'); if (!b) return;
        ev.preventDefault(); ev.stopPropagation(); try { b.setPointerCapture(ev.pointerId); } catch (e) { /* 使えない */ }
        this.tap[b.dataset.k] = 1; this.padPtr.set(ev.pointerId, b.dataset.k); this.pad[b.dataset.k] = (this.pad[b.dataset.k] || 0) + 1; b.classList.add('on');
      });
      for (const t of ['pointerup', 'pointercancel']) this.ui.pad.addEventListener(t, (ev) => { const b = ev.target.closest && ev.target.closest('[data-k]'); rel(ev); if (b && !this.pad[b.dataset.k]) b.classList.remove('on'); });
      this.ui.pad.addEventListener('contextmenu', (ev) => ev.preventDefault());
    }
  }
  onKey(ev, down) {
    if (!this.active) return;
    const c = ev.code, k = KEYMAP[c];
    if (k) { ev.preventDefault(); ev.stopPropagation(); this.keys[k] = down; return; }
    if (!down) return;
    if (c === 'Escape' || c === 'KeyP') { ev.preventDefault(); ev.stopPropagation(); this.act(this.state === 'fight' ? 'pause' : this.state === 'pause' ? 'resume' : this.state === 'end' ? 'quit' : 'exit'); }
    else if (c === 'Enter' && this.state === 'menu') { ev.preventDefault(); ev.stopPropagation(); this.act('start'); }
    else if (c === 'Enter' && this.state === 'pause') { ev.preventDefault(); ev.stopPropagation(); this.act('resume'); }
    else if (c === 'Enter' && this.state === 'end') { ev.preventDefault(); ev.stopPropagation(); this.act(this.pending || 'quit'); }
    else if (c === 'KeyY' || c === 'KeyN' || c === 'KeyM' || c === 'Tab') ev.stopPropagation();   // 街の操作に回さない
  }
  readInput() {
    const k = this.keys, p = this.pad, o = {};
    for (const n of ['left', 'right', 'up', 'down', 'lp', 'hp', 'lk', 'hk', 'hado', 'sho']) o[n] = !!(k[n] || p[n] || this.tap[n]);   // tap = 押した瞬間。描画が遅く 1 コマも読まれないうちに離されても、1 コマは効かせる
    this.tap = {};
    if (o.left && o.right) o.left = o.right = false;
    return o;
  }

  // ---- 画面の操作 ----
  act(a, v) {
    S.wake();
    if (a === 'diff' && this.state === 'menu') { this.cfg.diff = v; save(this.cfg); this.menuCard(); }
    else if (a === 'bgm') { this.cfg.bgm = !this.cfg.bgm; save(this.cfg); this.menuCard(); }
    else if (a === 'start' && this.state === 'menu') { this.idx = 0; this.startMatch(); }
    else if (a === 'next' && this.state === 'end') { this.idx++; this.startMatch(); }
    else if (a === 'retry' && this.state === 'end') this.startMatch();
    else if (a === 'again' && this.state === 'end') { this.idx = 0; this.startMatch(); }
    else if (a === 'pause' && this.state === 'fight') { this.state = 'pause'; this.card('一時停止', '', [['resume', 'つづける'], ['quit', 'やめる（街にもどる）']]); }
    else if (a === 'resume' && this.state === 'pause') { this.state = 'fight'; this.show(this.ui.card, false); }
    else if (a === 'quit' || a === 'exit') this.close();
    else if (a === 'menu' && this.state === 'end') { this.state = 'menu'; this.menuCard(); this.game = null; this.setPad(false); S.bgm(false); }
  }
  ask(on) {
    this.answer = null;
    if (on) this.state = 'ask'; else if (this.state === 'ask') this.state = 'idle';
    this.show(this.ui.ask, on);
  }
  enter() {
    this.ask(false);
    document.exitPointerLock?.();
    this.state = 'menu';
    this.show(this.ui.root, true);
    if (this.ui.touch) this.ui.touch.style.visibility = 'hidden';
    document.body.classList.add('ar-on', 'fg-on');
    S.wake();
    if (!this.stage) this.stage = new Stage(this.ui.cv);
    this.start3d();
    this.stage.resize(); this.layout();
    this.preview(0);
    this.menuCard();
    if (this.autoOpen || this.autoPlay) { this.autoOpen = false; this.idx = 0; this.startMatch(); }
  }
  // 操作しているキャラの 3D (fighter3d.js)。読み込み中や使えないときは、画面が棒の骨組みの絵で代わりに描く。?fight2d で 3D を使わない
  start3d() {
    if (this.f3d || !this.wardrobe || !this.hairStyle || new URLSearchParams(location.search).has('fight2d')) return;
    import('./fighter3d.js').then(({ Fighters3D }) => {
      if (this.state === 'idle' || this.f3d) return;
      this.f3d = new Fighters3D({ wardrobe: this.wardrobe, hairStyle: this.hairStyle });
      this.stage.f3d = this.f3d; this.stage.resize();
      const o = OPPONENTS[this.idx] || OPPONENTS[0]; if (o.v3) this.f3d.dressOpponent(o.v3);
    }).catch((e) => console.warn('格闘: 3D のキャラを読み込めなかった', e));
  }
  close() {
    if (this.f3d) { this.f3d.dispose(); this.f3d = null; if (this.stage) this.stage.f3d = null; }   // 街へ戻るとき、3D のキャラ (VRM) を手放す
    S.bgm(false);
    this.state = 'idle'; this.armed = false; this.dwell = 0; this.game = null; this.keys = {}; this.pad = {}; this.padPtr.clear();
    this.show(this.ui.root, false); this.show(this.ui.card, false); this.setPad(false);
    if (this.ui.touch) this.ui.touch.style.visibility = '';
    document.body.classList.remove('ar-on', 'fg-on');
    this.onClose();
  }
  setPad(on) { this.show(this.ui.pad, on && document.body.classList.contains('touch')); this.show(this.ui.help, on && !document.body.classList.contains('touch')); }
  layout() { const p = innerHeight > innerWidth; this.ui.root.classList.toggle('portrait', p); }

  // ---- 選ぶ画面・結果の画面 ----
  card(title, body, btns, cls = '') {
    const el = this.ui.card; el.className = 'fg-card ' + cls;
    el.innerHTML = `<div class="fg-head">${title}</div>${body ? `<div class="fg-body">${body}</div>` : ''}<div class="fg-btns">${btns.map(([a, t, c], i) => `<button class="fg-btn${c ? ' ' + c : ''}" data-act="${a}">${t}</button>`).join('')}</div>`;
    this.show(el, true);
  }
  menuCard() {
    const ladder = OPPONENTS.map((o, i) => `<li><b>${i + 1}</b><span>${o.name}</span><i>${o.title}</i></li>`).join('');
    const chips = (items, cur, act) => items.map(([v, t]) => `<button class="fg-chip${cur === v ? ' on' : ''}" data-act="${act}" data-v="${v}">${t}</button>`).join('');
    const d = DIFFS[this.cfg.diff] ? this.cfg.diff : 'normal';
    const help = document.body.classList.contains('touch')
      ? '画面の十字ボタンで移動・ジャンプ・しゃがみ。右のボタンでパンチ・キック。<b>波動</b>・<b>昇龍</b>は必殺技。相手と反対に倒すとガード。'
      : '<b>←→ / A D</b> 移動　<b>↑ / W</b> ジャンプ　<b>↓ / S</b> しゃがみ<br><b>J</b> 弱パンチ　<b>U</b> 強パンチ　<b>K</b> 弱キック　<b>I</b> 強キック<br>波動拳 <b>↓↘→＋パンチ</b>（<b>O</b>）　昇龍拳 <b>→↓↘＋パンチ</b>（<b>L</b>）　投げ 近くで<b>→＋強パンチ</b><br>ガード = 相手と反対の向きを押す（下段はしゃがみガード）　<b>Esc</b> 一時停止';
    this.card('日本武道館 格闘大会',
      `<div class="fg-sub">3 人の格闘家を倒して、武道館の頂点へ！（2 ラウンド先取）</div><ol class="fg-ladder">${ladder}</ol>
       <div class="fg-opt"><span>むずかしさ</span>${chips(Object.entries(DIFFS).map(([k, v]) => [k, v.name]), d, 'diff')}</div>
       <div class="fg-opt"><span>BGM</span><button class="fg-chip${this.cfg.bgm ? ' on' : ''}" data-act="bgm">${this.cfg.bgm ? 'ON' : 'OFF'}</button></div>
       <div class="fg-keys">${help}</div>
       <div class="fg-rec">${this.cfg.clears ? `3 人抜き ${this.cfg.clears} 回` : ''}${this.cfg.bestWins ? `　最高 ${this.cfg.bestWins} 人抜き` : ''}</div>`,
      [['start', 'たたかう！', 'go'], ['exit', 'やめる']], 'menu');
  }
  // 選ぶ画面の背景: 立っている 2 人
  preview(i) {
    const o = OPPONENTS[i];
    this.game = new Game({ p1: { name: 'あなた' }, p2: { name: o.name, hp: o.hp } });
    this.game.phase = 'menu';
    this.stage.setNames('あなた', o.name);
    this.looks = [LOOKS.player, o.look];
    if (this.f3d && o.v3) this.f3d.dressOpponent(o.v3);
  }

  // ---- 試合 ----
  startMatch() {
    const o = OPPONENTS[this.idx], d = DIFFS[this.cfg.diff] || DIFFS.normal;
    const lv = Math.max(1, Math.min(3, o.level + d.d));
    this.game = new Game({ p1: { name: 'あなた' }, p2: { name: o.name, hp: Math.round(o.hp * d.hp), dmg: o.dmg } });
    this.brains = [this.autoPlay ? new Brain(this.game, 0, 3) : null, new Brain(this.game, 1, lv)];
    this.looks = [LOOKS.player, o.look];
    if (this.f3d && o.v3) this.f3d.dressOpponent(o.v3);
    this.stage.setNames('あなた', o.name); this.stage.ui.timeup = false; this.stage.ui.combo = null;
    this.state = 'fight'; this.acc = 0; this.pending = null;
    this.show(this.ui.card, false); this.setPad(true);
    this.handle(this.game.events);
    S.bgm(this.cfg.bgm);
  }
  step() {
    const g = this.game;
    g.step([this.brains[0] ? this.brains[0].tick() : this.readInput(), this.brains[1].tick()]);
    this.handle(g.events);
  }
  handle(evs) {
    const g = this.game;
    for (const e of evs) {
      if (e.type === 'round') S.play('round');
      else if (e.type === 'fight') S.play('fight');
      else if (e.type === 'move') { const m = e.move; S.play(m === 'hado' ? 'hado' : m === 'sho' ? 'sho' : /^(hp|hk|chp|chk|jk)$/.test(m) ? 'swing2' : 'swing1'); }
      else if (e.type === 'hit') S.play('hit', e.dmg >= 10);
      else if (e.type === 'block') S.play('block');
      else if (e.type === 'down') S.play('down');
      else if (e.type === 'jump') S.play('jump');
      else if (e.type === 'land') S.play('land');
      else if (e.type === 'clash') S.play('clash');
      else if (e.type === 'ko' || e.type === 'timeup') { this.stage.ui.timeup = e.type === 'timeup'; S.play('ko'); }
      else if (e.type === 'roundEnd') { if (g.matchWinner >= 0) this.finish(); else { g.events.length = 0; g.nextRound(); this.stage.ui.combo = null; this.handle(g.events); return; } }   // events を空にしてから次のラウンドへ (空にしないと同じ roundEnd をまた処理して、無限に呼び合う)
    }
  }
  finish() {
    const g = this.game, won = g.matchWinner === 0, o = OPPONENTS[this.idx], last = this.idx >= OPPONENTS.length - 1;
    this.state = 'end'; this.setPad(false); S.bgm(false);
    if (won) {
      S.play('win');
      const st = this.status && !this.autoPlay ? this.status : null;
      if (st) st.addExp(EXP.fightWin, `${o.name} に勝利　`);
      this.cfg.bestWins = Math.max(this.cfg.bestWins || 0, this.idx + 1);
      if (last) {
        this.cfg.clears = (this.cfg.clears || 0) + 1;
        if (st) { st.addExp(EXP.fightClear, '3 人抜き！　'); st.clearEvent('fight'); }
      }
      if (!this.autoPlay) save(this.cfg);
      if (last) { this.pending = 'again'; this.card('3 人抜き達成！', `<div class="fg-sub">武道館の頂点に立った！${g.perfect ? '<br>ノーダメージの勝利もあった…！' : ''}</div>`, [['again', 'もういちど最初から', 'go'], ['quit', 'やめる（街にもどる）']], 'end win'); }
      else { this.pending = 'next'; this.card('YOU WIN!', `<div class="fg-sub">${o.name} に勝った！<br>つぎの相手: <b>${OPPONENTS[this.idx + 1].name}</b>（${OPPONENTS[this.idx + 1].title}）</div>`, [['next', 'つぎの相手へ', 'go'], ['quit', 'やめる（街にもどる）']], 'end win'); }
    } else {
      S.play('lose'); this.pending = 'retry';
      this.card('YOU LOSE…', `<div class="fg-sub">${o.name} に負けた。もう一度挑戦しよう</div>`, [['retry', 'もういちど（この相手）', 'go'], ['menu', '最初の画面へ'], ['quit', 'やめる（街にもどる）']], 'end lose');
    }
  }

  // ---- 毎コマ ----
  update(dt, input) {
    if (this.disabled || !this.site) return;
    const p = this.player, key = (k) => input && input.pressed(k);
    if (this.state === 'idle' || this.state === 'ask') {
      const inside = inPoly(this.site.zone, p.pos.x, p.pos.z);
      if (!inside) { this.armed = true; this.dwell = 0; if (this.state === 'ask') this.ask(false); }
      else if (this.armed && this.state === 'idle') { this.dwell += dt; if (this.dwell > 0.35) { this.armed = false; this.ask(true); } }
      if (this.autoOpen && this.state === 'idle') { this.enter(); return; }   // 確認用 (?fight)
      if (this.state === 'ask') {
        if (key('KeyY') || key('Enter') || this.answer === 'yes') this.enter();
        else if (key('KeyN') || this.answer === 'no') this.ask(false);
      }
      return;
    }
    // 画面 (選ぶ・試合・結果)
    if (this.state === 'fight') {
      const k = this.speed || 1;   // 確認用: 速送り (tools/dev/fightcheck.js)
      this.acc = Math.min(0.2 * k, this.acc + dt * k);
      while (this.acc >= 1 / 60 && this.state === 'fight') { this.acc -= 1 / 60; this.step(); }
    }
    if (this.stage && this.game) this.stage.frame(this.game, this.looks, performance.now() / 1000, { menu: this.state === 'menu' });
  }
}
