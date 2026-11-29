// 格闘ゲーム (public/src/fight/game.js) の中身の確認 (ブラウザなし)。使い方: node tools/dev/fight_test.mjs
//   コマンド (波動拳・昇龍拳・投げ)・ガード・下段・KO・時間切れ・CPU どうしの対戦 (最後まで終わるか) を確かめる
import { Game, Brain, MOVES, W } from '../../public/src/fight/game.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'NG  ') + m); if (!c) fails++; };
const N = { left: 0, right: 0, up: 0, down: 0, lp: 0, hp: 0, lk: 0, hk: 0, hado: 0, sho: 0 };
const seeded = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const toFight = (g) => { while (g.phase === 'intro') g.step([N, N]); };
const run = (g, frames, f0, f1 = () => N) => { for (let i = 0; i < frames; i++) g.step([f0(i), f1(i)]); };

// 1. 波動拳: ↓ ↘ → + 弱パンチ
{
  const g = new Game(); toFight(g);
  const seq = [{ down: 1 }, { down: 1, right: 1 }, { right: 1 }, { right: 1, lp: 1 }];
  let fired = false;
  for (const s of seq) { for (let k = 0; k < 3; k++) g.step([{ ...N, ...s }, N]); if (g.events.some((e) => e.type === 'move' && e.move === 'hado')) fired = true; }
  run(g, 20, () => N);
  ok(fired || g.fighters[0].fireball, '↓↘→ + パンチ で波動拳が出る');
  run(g, 60, () => N);
  ok(g.fighters[1].hp < 100, '波動拳が相手に当たってダメージ (' + g.fighters[1].hp + ')');
}
// 2. 昇龍拳: → ↓ ↘ + パンチ
{
  const g = new Game(); toFight(g);
  const seq = [{ right: 1 }, { down: 1 }, { down: 1, right: 1 }, { down: 1, right: 1, hp: 1 }];
  let sho = false;
  for (const s of seq) { for (let k = 0; k < 3; k++) { g.step([{ ...N, ...s }, N]); if (g.events.some((e) => e.type === 'move' && e.move === 'sho')) sho = true; } }
  ok(sho, '→↓↘ + パンチ で昇龍拳が出る');
  run(g, 90, () => N);
  ok(g.fighters[0].st === 'idle' || g.fighters[0].st === 'land', '昇龍拳のあと着地して戻る (' + g.fighters[0].st + ')');
}
// 3. 通常技が届く・ガードできる・下段はしゃがまないとガードできない
{
  const near = () => { const g = new Game(); toFight(g); g.fighters[0].x = 400; g.fighters[1].x = 400 + 90; return g; };
  let g = near();
  run(g, 20, (i) => (i === 0 ? { ...N, lp: 1 } : N));
  ok(g.fighters[1].hp < 100, '近くで弱パンチが当たる');
  g = near();
  run(g, 20, (i) => (i === 0 ? { ...N, lp: 1 } : N), () => ({ ...N, right: 1 }));   // 相手 (右にいる) は → = 後ろ = ガード
  ok(g.fighters[1].hp === 100, '後ろを押していれば、立ちガードで受けられる (hp ' + g.fighters[1].hp + ')');
  g = near();
  run(g, 24, (i) => (i < 8 ? { ...N, down: 1, lk: 1 } : N), () => ({ ...N, right: 1 }));   // 下段を立ちガード → 当たる
  ok(g.fighters[1].hp < 100, '下段 (しゃがみ弱キック) は立ちガードできない');
  g = near();
  run(g, 24, (i) => (i < 8 ? { ...N, down: 1, lk: 1 } : N), () => ({ ...N, right: 1, down: 1 }));
  ok(g.fighters[1].hp === 100, '下段はしゃがみガードで受けられる');
}
// 4. 足払い・強キックで倒れる・起き上がる・KO で 1 ラウンド取る
{
  const g = new Game(); toFight(g);
  g.fighters[0].x = 400; g.fighters[1].x = 400 + 110;
  run(g, 30, (i) => (i === 0 ? { ...N, down: 1, hk: 1 } : N));
  ok(g.fighters[1].st === 'down' || g.fighters[1].hp < 100, '足払いで倒れる (' + g.fighters[1].st + ')');
  run(g, 90, () => N);
  ok(g.fighters[1].st === 'idle', '起き上がる');
  g.fighters[1].hp = 3;
  g.fighters[0].x = 400; g.fighters[1].x = 490;
  run(g, 240, (i) => (i === 0 ? { ...N, hp: 1 } : N));
  ok(g.phase === 'ko' && g.wins[0] === 1, 'KO でラウンドを取る (phase ' + g.phase + ', wins ' + g.wins + ')');
  ok(g.nextRound() && g.round === 2 && g.phase === 'intro', '次のラウンドが始まる');
}
// 5. 時間切れ: 体力の多い方が勝つ
{
  const g = new Game(); toFight(g); g.fighters[1].hp = 40; g.timer = 1;
  run(g, 70, () => N);
  ok(g.phase === 'ko' && g.winner === 0, '時間切れで体力の多い方の勝ち');
}
// 6. 投げ
{
  const g = new Game(); toFight(g); g.fighters[0].x = 400; g.fighters[1].x = 450;
  run(g, 4, () => ({ ...N, right: 1 }));
  run(g, 3, () => ({ ...N, right: 1, hp: 1 }));
  run(g, 20, () => N);
  ok(g.fighters[1].hp <= 88, '近くで 前 + 強パンチ で投げ (hp ' + g.fighters[1].hp + ')');
}
// 7. CPU どうしを最後まで (全レベル)。決着がつき、体力・位置が壊れないこと
for (const L of [1, 2, 3]) {
  let finished = 0, bad = 0, frames = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const rng = seeded(seed * 77 + L);
    const g = new Game({ rng }), b0 = new Brain(g, 0, L, rng), b1 = new Brain(g, 1, L, rng);
    let n = 0;
    while (g.matchWinner < 0 && n < 60 * 60 * 6) {
      g.step([b0.tick(), b1.tick()]); n++;
      if (g.phase === 'ko' && g.pt > 160) g.nextRound();
      for (const f of g.fighters) if (!(f.hp >= 0 && f.hp <= f.hpMax) || !(f.x >= 0 && f.x <= W) || Number.isNaN(f.x + f.y)) bad++;
    }
    if (g.matchWinner >= 0) finished++; frames += n;
  }
  ok(finished === 8 && bad === 0, `CPU どうし (Lv${L}) 8 試合とも決着、値が壊れない (平均 ${(frames / 8 / 60).toFixed(0)} 秒)`);
}
// 8. CPU (Lv3) は何もしない相手には勝ち、Lv1 でも棒立ちには勝つ
for (const L of [1, 3]) {
  let wins = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const rng = seeded(seed * 31 + L), g = new Game({ rng }), b1 = new Brain(g, 1, L, rng);
    let n = 0; while (g.matchWinner < 0 && n < 60 * 60 * 6) { g.step([N, b1.tick()]); n++; if (g.phase === 'ko' && g.pt > 160) g.nextRound(); }
    if (g.matchWinner === 1) wins++;
  }
  ok(wins >= 5, `CPU Lv${L} は棒立ちの相手に ${wins}/6 勝つ`);
}
console.log(fails ? `\n${fails} 件 NG` : '\n全部 OK'); process.exit(fails ? 1 : 0);
