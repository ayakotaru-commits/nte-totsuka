// (道筋だけを歩く版。kannonwalk.js から作った) 大船駅のホームの中央から、橋上駅舎・西口・道筋 (柏尾川の橋・坂) を歩いて、観音の足元まで着くか確かめる (ワープなし。疑似入力。画面は撮らない)。
// 使い方: node tools/dev/kannonwalk.js <道筋.json> [--out 結果.json]   (道筋 = [[x,z],...] 西口の下から観音の足元へ。python で設定の route から作る)
// 確かめること: ホーム → 階段 → 広間 → 改札機の間 → 西口の通路 → 地上への階段 → 舗装 (と逆)、壁・仕切りで止まる、橋の下を歩ける、地図の印「大船駅（西口）」
// (sitecheck.js と同じ作り。歩きは疑似入力)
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
  const route = JSON.parse(fs.readFileSync(args[0])), oi = args.indexOf('--out'), outFile = oi >= 0 ? args[oi + 1] : null;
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

  // 道筋の始点 (駅の出口の舗装) の上から落として、歩き始める (駅の中の歩きは bridgecheck.js --station 小田原)
  await page.evaluate(([x, z]) => { window.__ride.place(x, 40, z, 0); }, route[0]);
  await frames(30); await extIdle();
  for (let k = 0; k < 3; k++) await frames(20);
  console.log('始点の高さ', await page.evaluate(() => +window.__g.player.pos.y.toFixed(2)));
  // 2. 道筋: 西口の下から、点を順に (全点に着くまで。最後は観音の足元)
  const res = await page.evaluate((pts) => {
    const g = window.__g, pl = g.player, dt = 1 / 30, out = [];
    const mk = (keys) => ({ pressed: () => false, held: (k) => keys.includes(k), ax: 0, az: 0, endFrame() {} });
    pl.walkMode = true;
    let nan = false;
    for (let i = 0; i < pts.length; i++) {
      const [tx, tz] = pts[i];
      let ok = false, k = 0, lastD = 1e9, dodge = 0, side = 1;
      for (; k < 40 / dt; k++) {
        const dx = tx - pl.pos.x, dz = tz - pl.pos.z, d = Math.hypot(dx, dz);
        if (d < 1.5) { ok = true; break; }
        g.cam.yaw = Math.atan2(dx, dz) + Math.PI;
        // 電柱などに正面からぶつかって止まったら、人と同じようによける (1 秒に 0.3 m 進めないとき、左右を替えながら 0.7 秒横へ)
        if (k % 30 === 0) { if (lastD - d < 0.3 && k) { side = -side; dodge = 21; } lastD = d; }
        const keys = dodge > 0 ? ['KeyW', side > 0 ? 'KeyA' : 'KeyD'] : ['KeyW'];
        if (dodge > 0) dodge--;
        pl.update(dt, mk(keys), g.cam);
        if (!Number.isFinite(pl.pos.x + pl.pos.y + pl.pos.z)) { nan = true; break; }
      }
      if (!ok) out.dbg = window.__g.world.querySolid(pl.pos.x - 3, pl.pos.z - 3, pl.pos.x + 3, pl.pos.z + 3).map((r) => ({ prop: !!r.prop, y: [+(r.minY ?? 0).toFixed(1), +(r.topY ?? 0).toFixed(1)], bb: [r.minx, r.minz, r.maxx, r.maxz].map((v) => +v.toFixed(1)) }));
      out.push({ i, to: pts[i], ok, at: [+pl.pos.x.toFixed(1), +pl.pos.z.toFixed(1)], y: +pl.pos.y.toFixed(2), sec: +(k * dt).toFixed(1) });
      if (nan || !ok) break;
    }
    return { out, nan, dbg: out.dbg };
  }, route);
  const bad = res.out.filter((o) => !o.ok);
  console.log(`道筋 ${res.out.length}/${route.length} 点、着かなかった ${bad.length}、NaN ${res.nan}`);
  console.log('最後', JSON.stringify(res.out[res.out.length - 1]));
  if (res.dbg) console.log('近くの当たり判定', JSON.stringify(res.dbg));
  console.log('y の範囲', Math.min(...res.out.map((o) => o.y)), Math.max(...res.out.map((o) => o.y)), '/ 歩いた秒', res.out.reduce((a, o) => a + o.sec, 0).toFixed(1));
  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ route: res }));
  await browser.close(); server.close();
  process.exit(bad.length || res.nan ? 1 : 0);
})();
