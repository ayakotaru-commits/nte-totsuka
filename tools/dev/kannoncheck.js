// 駅 → ランドマーク (大船観音) の道を、キャラを歩かせて確かめる (疑似入力。画面は撮らない)。
// 使い方: node tools/dev/kannoncheck.js <道筋.json> [--out 結果.json]   (道筋 = [[x,z],...] 駅の側から観音の側へ。数分)
// 確かめること: 道筋の点を順に歩いて着く・NaN が無い・地面の高さが地形 (H) と合う・地図の外の当たり判定 (world.bounds) で引き戻されない・
// 着いた所 (観音の足元) からの高さ、建物に引っかかって着かなかった点の位置
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(__dirname, '.cache', 'package');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };

(async () => {
  const args = process.argv.slice(2);
  const route = JSON.parse(fs.readFileSync(args[0]));
  const oi = args.indexOf('--out'), outFile = oi >= 0 ? args[oi + 1] : null;
  const server = http.createServer((req, res) => {
    const p = path.join(PUBLIC, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(PUBLIC) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  page.setDefaultTimeout(600000);
  await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', r =>
    r.fulfill({ path: path.join(THREE_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/three@0.170.0/', '')), contentType: 'application/javascript' }));
  await page.route('**/src/main.js', async r => {
    const t = (await (await r.fetch()).text()).replace('const qs = new URLSearchParams', 'window.__g = { player, cam, scene, world, camera, warpTo, EVENTS };\n  const qs = new URLSearchParams');
    r.fulfill({ body: t, contentType: 'application/javascript' });
  });
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto(base + '/?shot&novrm', { timeout: 600000 });
  await page.waitForFunction(() => window.__g && window.__ride, null, { timeout: 600000 });
  const frames = (n) => page.evaluate((n) => new Promise((r) => { let k = 0; const fn = () => (++k >= n ? r() : requestAnimationFrame(fn)); requestAnimationFrame(fn); }), n);
  const extIdle = async () => { for (let k = 0; k < 300; k++) { await frames(2); if (await page.evaluate(() => !window.__railext || window.__railext.stats.idle)) return; } console.log('区間の読み込みが終わらない'); };

  // 道筋の始めに置く (地図のワープと同じ warpTo)。区間を読み終わるまで待つ
  await page.evaluate(([x, z]) => window.__g.warpTo(x, z), route[0]);
  await frames(3); await extIdle();
  // 歩く: 点ごとに最大 maxT 秒。進めなかった所 (引っかかり) は止まった位置を返す。歩きながら区間を読む (毎コマではなく 1 秒ごとに待つ)
  const res = await page.evaluate((pts) => {
    const g = window.__g, pl = g.player, dt = 1 / 30, out = [];
    const mk = (keys) => ({ pressed: () => false, held: (k) => keys.includes(k), ax: 0, az: 0, endFrame() {} });
    let nan = false, minDy = 1e9, maxDy = -1e9;
    for (let i = 1; i < pts.length; i++) {
      const [tx, tz] = pts[i];
      let ok = false, k = 0;
      for (; k < 25 / dt; k++) {
        const dx = tx - pl.pos.x, dz = tz - pl.pos.z, d = Math.hypot(dx, dz);
        if (d < 1.2) { ok = true; break; }
        g.cam.yaw = Math.atan2(dx, dz) + Math.PI;
        pl.update(dt, mk(['KeyW']), g.cam);
        if (!Number.isFinite(pl.pos.x + pl.pos.y + pl.pos.z)) { nan = true; break; }
      }
      out.push({ i, to: pts[i], ok, at: [+pl.pos.x.toFixed(1), +pl.pos.z.toFixed(1)], y: +pl.pos.y.toFixed(2), sec: +(k * dt).toFixed(1) });
      if (nan || !ok) break;
    }
    return { out, nan };
  }, route);
  console.log(JSON.stringify(res.out.slice(-6)));
  const bad = res.out.filter(o => !o.ok);
  console.log(`点 ${res.out.length}/${route.length - 1}、着かなかった点 ${bad.length}、NaN ${res.nan}`);
  const last = res.out[res.out.length - 1];
  console.log('最後の位置', JSON.stringify(last));
  console.log('y の範囲', Math.min(...res.out.map(o => o.y)), Math.max(...res.out.map(o => o.y)), '/ 歩いた秒', res.out.reduce((a, o) => a + o.sec, 0).toFixed(1));
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(res));
  await browser.close(); server.close();
  process.exit(bad.length || res.nan ? 1 : 0);
})();
