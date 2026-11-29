// 地図の外のランドマーク (大船観音) が、ミニマップ・大きい地図の印になり、印を選んでワープすると像の前に立てるか確かめる。
// 使い方: node tools/dev/landmarkwarp.js [--name 大船観音] [--shot 出力.png]   (1〜2 分)
//   --size 640x360  画像の大きさ (既定 960x540)。自分が確かめるだけの画像は小さく、持ち主に送る比較画像だけ既定で
// 確かめる: (1) 印の一覧 (minimap.events) に名前がある (2) main.js の warpTo(x, z) を呼ぶと像の前 16 m に立ち、高さが石畳の上 (3) 像の方を向く
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(__dirname, '.cache', 'package');
const VRM_DIR = path.join(__dirname, '.cache', 'vrm', 'package');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };

(async () => {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : (args.splice(i, 2)[1] || true); };
  const SIZE = (flag('--size') || '960x540').split('x').map(Number);   // --size 640x360: 自分が確かめるだけの画像は小さく
  const lmName = flag('--name') || '大船観音';
  const shot = flag('--shot');
  const idx = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'index.json')));
  const lm = idx.landmarks.find((q) => q.name === lmName);
  const server = http.createServer((req, res) => {
    const p = path.join(PUBLIC, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(PUBLIC) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(300000);
  await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', r =>
    r.fulfill({ path: path.join(THREE_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/three@0.170.0/', '')), contentType: 'application/javascript' }));
  if (fs.existsSync(VRM_DIR)) await page.route('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.3.3/**', r =>
    r.fulfill({ path: path.join(VRM_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.3.3/', '')), contentType: 'application/javascript' }));
  await page.route('**/src/main.js', async r => {
    const t = (await (await r.fetch()).text()).replace('const qs = new URLSearchParams', 'window.__g = { player, cam, scene, world, camera, warpTo, minimap, bigmap };\n  const qs = new URLSearchParams');
    r.fulfill({ body: t, contentType: 'application/javascript' });
  });
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto(base + '/?shot', { timeout: 300000 });
  await page.waitForFunction(() => window.__g && window.__ride, null, { timeout: 300000 });
  await page.evaluate(() => { window.__trains.hold = Date.now() / 1000; });
  const frames = (n) => page.evaluate((n) => new Promise((r) => { let k = 0; const fn = () => (++k >= n ? r() : requestAnimationFrame(fn)); requestAnimationFrame(fn); }), n);
  let ok = 0, ng = 0;
  const check = (name, cond, info = '') => { console.log((cond ? 'OK ' : 'NG ') + name + (info ? '  ' + info : '')); cond ? ok++ : ng++; };

  const ev = await page.evaluate((n) => { const e = window.__g.minimap.events.find((q) => q.name === n); return e ? { x: e.x, z: e.z, glyph: e.glyph, color: e.color } : null; }, lmName);
  check('ミニマップの印の一覧に名前がある', !!ev, ev ? `x ${ev.x.toFixed(1)}, z ${ev.z.toFixed(1)}, 字 ${ev.glyph}` : '');
  check('大きい地図と同じ一覧 (bigmap.events)', await page.evaluate((n) => !!window.__g.bigmap.events.find((q) => q.name === n), lmName));
  const st = await page.evaluate(() => window.__g.minimap.events.filter((q) => q.glyph === '電').length);
  check('駅の印 (電) も残っている', st > 10, `${st} 個`);
  if (ev) {
    const sn = Math.sin(lm.yaw), cs = Math.cos(lm.yaw);
    await page.evaluate(([x, z]) => window.__g.warpTo(x, z), [ev.x, ev.z]);
    for (let k = 0; k < 60; k++) { await frames(3); if (await page.evaluate(() => !window.__railext || window.__railext.stats.idle)) break; }
    await frames(30); await page.waitForTimeout(1500);
    const p = await page.evaluate(() => ({ x: window.__g.player.pos.x, y: window.__g.player.pos.y, z: window.__g.player.pos.z, f: window.__g.player.facing }));
    const d = Math.hypot(p.x - lm.x, p.z - lm.z);
    const wt = lm.warp ? lm.warp.t : 16, ws = lm.warp ? lm.warp.s : 0, want = Math.hypot(wt, ws);   // 設定の warp (前 t m・左 s m)。無ければ前 16 m
    check(`ワープ後に設定の位置 (本体から ${want.toFixed(1)} m ±2 m) に立っている`, Math.abs(d - want) < 2, `本体から ${d.toFixed(1)} m`);
    const same = await page.evaluate((n) => window.__g.minimap.events.filter((q) => (q.name || '').startsWith(n)).length, lmName);
    check('同じ名前の印が 1 つだけ (ワープ先が重複していない)', same === 1, `${same} 個`);
    check('高さが石畳の上 (地面 gy + 0.12 の ±0.6 m)。落ちていない', Math.abs(p.y - (lm.gy + 0.12)) < 0.6, `y ${p.y.toFixed(2)} (gy ${lm.gy})`);
    const toward = Math.atan2(lm.x - p.x, lm.z - p.z), df = Math.abs(((p.f - toward + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    check('本体の方を向いている (±0.3 rad)', df < 0.3, `差 ${df.toFixed(2)} rad`);
    const cam = await page.evaluate(() => { const c = window.__g.camera, p = window.__g.player.pos, v = new c.position.constructor(); c.getWorldDirection(v); return { cx: c.position.x, cy: c.position.y, cz: c.position.z, dx: v.x, dz: v.z, yaw: window.__g.cam.yaw, dist: window.__g.cam.dist, pitch: window.__g.cam.pitch }; });
    const toStatue = Math.atan2(lm.x - cam.cx, lm.z - cam.cz), look = Math.atan2(cam.dx, cam.dz);
    console.log('カメラ', JSON.stringify(cam), '像の方向', toStatue.toFixed(2), 'カメラの向き', look.toFixed(2));
    if (shot) {
      // warpTo は地図を開閉 (toggleMap) するので、地図が閉じていたここでは開いたまま。閉じて、像の前の画面を撮る
      await page.keyboard.press('Escape'); await frames(5);
      await page.screenshot({ path: shot.replace(/\.png$/, '') + '_view.png', timeout: 300000 });
      await page.evaluate(() => { const c = window.__g.cam; c.pitch = 0.9; c.dist = 40; });
      await frames(5); await page.waitForTimeout(1500);
      await page.screenshot({ path: shot.replace(/\.png$/, '') + '_top.png', timeout: 300000 });
      // 駅の方へ 80 m 離れて、大きい地図を開く (印が「現在地」と重ならない)
      await page.evaluate(([x, z]) => window.__g.player.teleport(x, z), [lm.x + Math.sin(lm.yaw) * 90, lm.z + Math.cos(lm.yaw) * 90]);
      await page.keyboard.press('m'); await frames(8); await page.waitForTimeout(1500);
      await page.screenshot({ path: shot.replace(/\.png$/, '') + '_map.png', timeout: 300000 });
      console.log('shot', shot);
    }
  }
  console.log(`${ok} OK, ${ng} NG`);
  await browser.close(); server.close();
  process.exit(ng ? 1 : 0);
})();
