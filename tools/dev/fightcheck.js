// イベント「日本武道館 格闘大会」(public/src/fight/) の、ゲーム本体での通しの確認 (ブラウザ)。
// 使い方: node tools/dev/fightcheck.js <出力フォルダ> [--noshots] [--touch-only]   (準備は shot.js と同じ。街の読み込みが 1 ページ 1〜2 分、全体で 5〜8 分)
//   1. 地図の印がある → ワープで武道館の入口の前へ → 入口 (庇の下) に立つと聞く表示が出る → N で閉じる → 出て入り直すとまた出る → Y で選ぶ画面
//   2. 選ぶ画面 → はじめる → 本物のキーで動く・パンチ・波動拳 (↓↘→+パンチ) → Esc で一時停止・再開 → やめる → 街に戻り、街の操作が効く
//   3. ?fight=auto (自分も CPU で最後まで・速送り): 結果の画面が出る。経験値 (勝ったときだけ) の確認はしない (auto は記録しない)
//   4. スマホの画面 (タッチ): 入口で聞く → タップで入る → パッドが出る → ボタンで動く・波動
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(__dirname, '.cache', 'package');
const VRM_DIR = path.join(__dirname, '.cache', 'vrm', 'package');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg' };
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'OK  ' : 'NG  ') + msg); if (!c) fails++; };

(async () => {
  const [out] = process.argv.slice(2);
  const noShots = process.argv.includes('--noshots');
  if (!out) { console.error('usage: node tools/dev/fightcheck.js <出力フォルダ> [--noshots] [--touch-only]'); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const server = http.createServer((req, res) => {
    const p = path.join(PUBLIC, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(PUBLIC) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const open = async (q, opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, ...opts });
    const page = await ctx.newPage();
    page.setDefaultTimeout(300000);
    await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', r =>
      r.fulfill({ path: path.join(THREE_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/three@0.170.0/', '')), contentType: 'application/javascript' }));
    if (fs.existsSync(VRM_DIR)) await page.route('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.3.3/**', r =>
      r.fulfill({ path: path.join(VRM_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.3.3/', '')), contentType: 'application/javascript' }));
    await page.route('**/src/main.js', async r => {
      const t = (await (await r.fetch()).text()).replace('const qs = new URLSearchParams', 'window.__g = { player, cam, scene, world, input, look, camera, warpTo, minimap, bigmap, stats };\n  const qs = new URLSearchParams');
      r.fulfill({ body: t, contentType: 'application/javascript' });
    });
    page.on('pageerror', e => console.log('ERR', e.message));
    page.on('console', m => { if (/rror/.test(m.text()) && !/VRM/.test(m.text())) console.log('LOG', m.text()); });
    await page.goto(base + '/' + q, { timeout: 300000 });
    await page.waitForFunction(() => window.__g && window.__fight && window.__ride, null, { timeout: 300000 });
    await page.addStyleTag({ content: '#help{display:none!important}' });
    return page;
  };
  const shot = async (page, name) => { if (!noShots) await page.screenshot({ path: path.join(out, name + '.png') }); };
  const st = (page) => page.evaluate(() => window.__fight.state);
  const waitState = (page, s, ms = 120000) => page.waitForFunction((s) => window.__fight.state === s, s, { timeout: ms });
  const frames = (page, n) => page.evaluate((n) => new Promise((r) => { let k = 0; const fn = () => (++k >= n ? r() : requestAnimationFrame(fn)); requestAnimationFrame(fn); }), n);
  const settle = async (page) => { for (let k = 0; k < 60; k++) { await frames(page, 3); if (await page.evaluate(() => !window.__railext || window.__railext.stats.idle)) break; } await frames(page, 20); };
  const gotoZone = (page, dz = 0) => page.evaluate((dz) => { const s = window.__fight.site; window.__g.player.teleport(s.center[0] + dz, s.center[1]); }, dz);

  if (!process.argv.includes('--touch-only')) {
    // ===== 1 入口 =====
    const page = await open('?shot&fight=ask');
    await page.evaluate(() => { window.__trains && (window.__trains.hold = Date.now() / 1000); });
    const ev = await page.evaluate(() => { const e = window.__g.minimap.events.find((q) => q.name === '日本武道館 格闘大会'); return e ? { x: e.x, z: e.z, glyph: e.glyph } : null; });
    ok(!!ev, '地図の印に「日本武道館 格闘大会」がある' + (ev ? ` (${ev.x.toFixed(0)}, ${ev.z.toFixed(0)} 字 ${ev.glyph})` : ''));
    ok(await page.evaluate(() => window.__g.bigmap.events.some((q) => q.name === '日本武道館 格闘大会')), '大きい地図にも出る');
    if (!ev) { console.log('印が無いので中止'); process.exit(1); }
    await page.evaluate(([x, z]) => window.__g.warpTo(x, z), [ev.x, ev.z]);
    await settle(page);
    // warpTo は地図を開閉 (toggleMap) する。地図から選んだのではないここでは開いたままになるので、閉じる (開いたままだと街の更新が止まり、入口で聞かれない)
    await page.keyboard.press('Escape'); await frames(page, 5);
    const wp = await page.evaluate(() => ({ x: window.__g.player.pos.x, y: window.__g.player.pos.y, z: window.__g.player.pos.z, s: window.__fight.site }));
    const inZone = await page.evaluate(() => { const p = window.__g.player.pos, z = window.__fight.site.zone; let c = false; for (let i = 0, j = 3; i < 4; j = i++) { const [xi, zi] = z[i], [xj, zj] = z[j]; if ((zi > p.z) !== (zj > p.z) && p.x < (xj - xi) * (p.z - zi) / (zj - zi) + xi) c = !c; } return c; });
    ok(!inZone, 'ワープ先は入口の区域の外 (すぐには聞かれない): 区域の中心から ' + Math.hypot(wp.x - wp.s.center[0], wp.z - wp.s.center[1]).toFixed(1) + ' m');
    ok(wp.y > wp.s.gy - 1.5 && wp.y < wp.s.gy + 5, `高さが武道館の足元あたり (地形が読めるまでは仮の高さ gy+3 から降りる。y ${wp.y.toFixed(2)} / gy ${wp.s.gy})`);   // 確認の画面は操作が止まっているので降りない。虚空 (-199) に落ちていなければよい
    ok((await st(page)) === 'idle', 'まだ idle');
    await shot(page, '1_warp');
    await gotoZone(page);   // 入口に立つ
    await page.waitForFunction(() => window.__fight.state === 'ask', null, { timeout: 60000 });
    ok(await page.evaluate(() => !document.getElementById('fg-ask').hidden), '入口に立つと「入るか」を聞く表示が出る');
    const gp = await page.evaluate(() => ({ y: window.__g.player.pos.y, gy: window.__fight.site.gy, g: window.__g.world.groundAt(window.__g.player.pos.x, window.__g.player.pos.z, 0) }));
    console.log('   入口の足元: player.y', gp.y.toFixed(2), ' landmark gy', gp.gy, ' world.groundAt', gp.g && gp.g.toFixed ? gp.g.toFixed(2) : gp.g);
    await frames(page, 10); await shot(page, '2_ask');
    await page.keyboard.press('n'); await frames(page, 5);
    ok((await st(page)) === 'idle' && await page.evaluate(() => document.getElementById('fg-ask').hidden), 'N で閉じる');
    await frames(page, 90);
    ok((await st(page)) === 'idle', '断ったあと、区域の中にいる間は聞き直さない');
    await gotoZone(page, 30); await frames(page, 6); await gotoZone(page);
    await page.waitForFunction(() => window.__fight.state === 'ask', null, { timeout: 60000 });
    ok(true, '出て入り直すとまた聞く');
    await page.keyboard.press('y');
    await waitState(page, 'menu');
    ok(await page.evaluate(() => !document.getElementById('fg-root').hidden && document.body.classList.contains('ar-on')), 'Y で画面いっぱいの格闘ゲームの選ぶ画面');
    await frames(page, 10); await shot(page, '3_menu');
    const p0 = await page.evaluate(() => ({ x: window.__g.player.pos.x, z: window.__g.player.pos.z }));
    await page.keyboard.down('KeyW'); await page.waitForTimeout(400); await page.keyboard.up('KeyW');
    const p1 = await page.evaluate(() => ({ x: window.__g.player.pos.x, z: window.__g.player.pos.z }));
    ok(Math.hypot(p1.x - p0.x, p1.z - p0.z) < 0.05, 'ゲーム画面の間は、街のキャラが歩かない');
    // ===== 2 試合 =====
    await page.evaluate(() => { window.__fight.speed = 1; });
    await page.click('[data-act="diff"][data-v="easy"]');
    ok(await page.evaluate(() => window.__fight.cfg.diff) === 'easy', '難しさを「やさしい」にできる');
    await page.click('[data-act="start"]');
    await waitState(page, 'fight');
    await page.waitForFunction(() => window.__fight.game.phase === 'fight', null, { timeout: 30000 });
    await frames(page, 6); await shot(page, '4_fight_start');
    const x0 = await page.evaluate(() => window.__fight.game.fighters[0].x);
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(500); await page.keyboard.up('ArrowRight');
    const x1 = await page.evaluate(() => window.__fight.game.fighters[0].x);
    ok(Math.abs(x1 - x0) > 40, `→ で前へ歩く (${x0.toFixed(0)} → ${x1.toFixed(0)})`);
    await page.keyboard.down('ArrowUp'); await page.waitForTimeout(150);
    ok(await page.evaluate(() => window.__fight.game.fighters[0].y > 20), '↑ でジャンプする');
    await page.keyboard.up('ArrowUp'); await page.waitForTimeout(900);
    await page.waitForFunction(() => { const f = window.__fight.game.fighters[0]; return !f.air && (f.st === 'idle' || f.st === 'walk'); }, null, { timeout: 60000 }).catch(() => {});   // 着地して動ける状態になってから (描画が遅いと、まだ着地していない)
    await page.keyboard.down('j');
    const punched = await page.waitForFunction(() => { const f = window.__fight.game.fighters[0]; return f.st === 'attack' || !!f.move; }, null, { timeout: 8000 }).then(() => true).catch(() => false);
    await page.keyboard.up('j');
    ok(punched, 'J で弱パンチが出る');
    await page.waitForTimeout(400);
    // 波動拳: ↓ → ↘ ... 疑似キー
    let fired = false;
    for (let k = 0; k < 4 && !fired; k++) {
      await page.keyboard.down('ArrowDown'); await page.waitForTimeout(60);
      await page.keyboard.down('ArrowRight'); await page.waitForTimeout(60);
      await page.keyboard.up('ArrowDown'); await page.waitForTimeout(60);
      await page.keyboard.down('KeyJ'); await page.waitForTimeout(50);
      fired = await page.evaluate(() => window.__fight.game.fighters[0].move === 'hado' || !!window.__fight.game.fighters[0].fireball);
      await page.keyboard.up('KeyJ'); await page.keyboard.up('ArrowRight'); await page.waitForTimeout(500);
    }
    ok(fired, '↓↘→ + パンチ で波動拳が出る');
    await shot(page, '5_fight_hado');
    await page.keyboard.press('Escape'); await frames(page, 4);
    ok((await st(page)) === 'pause' && await page.evaluate(() => document.getElementById('fg-card').textContent.includes('一時停止')), 'Esc で一時停止');
    const fr = await page.evaluate(() => window.__fight.game.frame); await page.waitForTimeout(500);
    ok(await page.evaluate((f) => window.__fight.game.frame === f, fr), '一時停止の間は進まない');
    await shot(page, '6_pause');
    await page.keyboard.press('Escape'); await frames(page, 3);
    ok((await st(page)) === 'fight', 'もう一度 Esc で再開');
    await page.evaluate(() => { window.__fight.act('pause'); });
    await page.click('[data-act="quit"]');
    await frames(page, 6);
    ok((await st(page)) === 'idle' && await page.evaluate(() => document.getElementById('fg-root').hidden && !document.body.classList.contains('ar-on')), 'やめると街に戻る');
    await page.keyboard.down('KeyW'); await page.waitForTimeout(500); await page.keyboard.up('KeyW'); await frames(page, 5);
    const p2 = await page.evaluate(() => ({ x: window.__g.player.pos.x, z: window.__g.player.pos.z }));
    ok(Math.hypot(p2.x - p1.x, p2.z - p1.z) > 0.3, '街に戻ると、キャラが歩ける');
    await shot(page, '7_back');
    await page.close();
    // ===== 3 自動で最後まで =====
    const p3 = await open('?shot&fight=auto');
    await p3.evaluate(() => { window.__fight.speed = 8; window.__trains && (window.__trains.hold = Date.now() / 1000); });
    await waitState(p3, 'end', 280000);
    const card = await p3.evaluate(() => document.getElementById('fg-card').textContent);
    ok(/YOU WIN|YOU LOSE|3 人抜き/.test(card), '最後まで戦うと結果の画面が出る: ' + card.slice(0, 40));
    await frames(p3, 5); await shot(p3, '8_result');
    await p3.close();
  }
  // ===== 4 スマホ =====
  {
    const page = await open('?shot&fight=ask', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await page.evaluate(() => { window.__trains && (window.__trains.hold = Date.now() / 1000); });
    await gotoZone(page, 40); await frames(page, 10); await gotoZone(page);
    await page.waitForFunction(() => window.__fight.state === 'ask', null, { timeout: 60000 });
    await frames(page, 6); await shot(page, 't1_ask');
    await page.tap('#fg-yes'); await waitState(page, 'menu');
    await frames(page, 6); await shot(page, 't2_menu');
    await page.tap('[data-act="start"]'); await waitState(page, 'fight');
    await page.waitForFunction(() => window.__fight.game.phase === 'fight', null, { timeout: 30000 });
    ok(await page.evaluate(() => !document.getElementById('fg-pad').hidden), 'スマホでは画面のパッドが出る');
    const x0 = await page.evaluate(() => window.__fight.game.fighters[0].x);
    const box = await (await page.$('[data-k="right"]')).boundingBox();
    await page.touchscreen.tap(box.x + 5, box.y + 5);   // 短いタップでも動く
    await page.evaluate(() => { window.__fight.pad.right = 1; });   // 押しっぱなし相当。描画が遅い (ソフトウェア) と進みも遅いので、動くまで最長 20 秒待つ
    const moved = await page.waitForFunction((x) => window.__fight.game.fighters[0].x - x > 30, x0, { timeout: 20000 }).then(() => true).catch(() => false);
    await page.evaluate(() => { window.__fight.pad.right = 0; });
    ok(moved, '右ボタンで前へ進む');
    const bb = await (await page.$('[data-k="hado"]')).boundingBox();
    await page.waitForFunction(() => { const f = window.__fight.game.fighters[0]; return !f.air && (f.st === 'idle' || f.st === 'walk'); }, null, { timeout: 30000 }).catch(() => {});
    await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
    const fired = await page.waitForFunction(() => window.__fight.game.fighters[0].move === 'hado' || !!window.__fight.game.fighters[0].fireball, null, { timeout: 20000 }).then(() => true).catch(() => false);
    if (!fired) console.log('   診断:', JSON.stringify(await page.evaluate(() => { const f = window.__fight.game.fighters[0]; return { st: f.st, air: f.air, move: f.move, fb: !!f.fireball, hp: f.hp, phase: window.__fight.game.phase, state: window.__fight.state, pad: window.__fight.pad, tap: window.__fight.tap }; })), JSON.stringify(bb));
    ok(fired, '波動ボタンで波動拳が出る');
    await frames(page, 4); await shot(page, 't3_fight');
    await page.close();
  }
  console.log(fails ? `\n${fails} 件 NG` : '\n全部 OK');
  await browser.close(); server.close(); process.exit(fails ? 1 : 0);
})();
