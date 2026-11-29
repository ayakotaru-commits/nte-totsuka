// 大船駅のホームの中央から、橋上駅舎・西口・道筋 (柏尾川の橋・坂) を歩いて、観音の足元まで着くか確かめる (ワープなし。疑似入力。画面は撮らない)。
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
  const stationName = '大船', route = JSON.parse(fs.readFileSync(args[0])), oi = args.indexOf('--out'), outFile = oi >= 0 ? args[oi + 1] : null;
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

  // 駅の向きの座標と、歩かせる関数をページに置く
  const site = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'index.json'))).stations.find((q) => q.name === stationName).site;
  const f = site.frame, G = f.gw, PY = f.py, F = PY + site.deck;
  await page.evaluate((f) => {
    window.__S = {
      f,
      xz: (s, t) => [f.cx + f.sx * s + f.nx * t, f.cz + f.sz * s + f.nz * t],
      st: (x, z) => [(x - f.cx) * f.sx + (z - f.cz) * f.sz, (x - f.cx) * f.nx + (z - f.cz) * f.nz],
    };
    // (s, t) の点を順にたどって歩く (歩き。1 点ごとに最大 maxT 秒)。戻り値: 各点に着いたか・高さ・止まった所
    window.__walk = (pts, opt = {}) => {
      const g = window.__g, pl = g.player, S = window.__S, dt = 1 / 30, out = [];
      const mk = (keys) => ({ pressed: () => false, held: (k) => keys.includes(k), ax: 0, az: 0, endFrame() {} });
      pl.walkMode = !!opt.walk;   // 歩き (C キー)。走り・ダッシュではパルクールで手すりを飛び越える (ゲームの決まり)
      for (const [s, t] of pts) {
        const [tx, tz] = S.xz(s, t);
        let ok = false, k = 0;
        for (; k < (opt.maxT || 20) / dt; k++) {
          const dx = tx - pl.pos.x, dz = tz - pl.pos.z, d = Math.hypot(dx, dz);
          if (d < (opt.tol || 0.35)) { ok = true; break; }
          g.cam.yaw = Math.atan2(dx, dz) + Math.PI;
          pl.update(dt, mk(['KeyW']), g.cam);
          if (!Number.isFinite(pl.pos.x + pl.pos.y + pl.pos.z)) return { nan: true, out };
        }
        for (let j = 0; j < 20; j++) pl.update(dt, mk([]), g.cam);   // 止まって落ち着く
        const [ss, tt] = S.st(pl.pos.x, pl.pos.z);
        out.push({ to: [s, t], ok, at: [+ss.toFixed(2), +tt.toFixed(2)], y: +pl.pos.y.toFixed(2), sec: +(k * dt).toFixed(1) });
        if (!ok && !opt.keepGoing) break;
      }
      pl.walkMode = false;
      return { out };
    };
    window.__put = (s, t, y) => { const [x, z] = window.__S.xz(s, t); window.__ride.place(x, y, z, 0); };
  }, f);
  const stp = site.pstairs, [gs] = site.gate, [wsTop, wt] = site.wstairs, [as0, as1, at0, at1] = site.apron, [ps0, ps1, pt0] = site.passage, [hs0, , ht0] = site.hall;
  await page.evaluate(([s, t, y]) => window.__put(s, t, y), [128, stp[2], PY]);
  await frames(2); await extIdle();
  // 1. ホーム → 階段 → 広間 → 改札 → 西口の通路 → 階段 → 地上 (bridgecheck.js と同じ道)
  const up = await page.evaluate((a) => window.__walk(a, { maxT: 25 }), [
    [135, stp[2]], [142, stp[2]], [146, stp[2]], [hs0 + 2, stp[2]], [gs - 3, 8.5], [gs, 8.5], [gs + 4, 8.5], [180, 0], [198, -20], [198, -35], [198, wt],
    [wsTop + 2, wt], [wsTop + 8, wt], [wsTop + 14, wt], [wsTop + 17, wt], [(as0 + as1) / 2, (at0 + at1) / 2]]);
  const u = up.out || [];
  console.log('駅の中', u.length + '/16', 'NaN', !!up.nan, '最後', JSON.stringify(u[u.length - 1]));
  if (u.length < 16 || !u[15].ok) { console.log('NG 駅の出口まで着かない'); await browser.close(); server.close(); process.exit(1); }
  await extIdle();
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
      out.push({ i, to: pts[i], ok, at: [+pl.pos.x.toFixed(1), +pl.pos.z.toFixed(1)], y: +pl.pos.y.toFixed(2), sec: +(k * dt).toFixed(1) });
      if (nan || !ok) break;
    }
    return { out, nan };
  }, route);
  const bad = res.out.filter((o) => !o.ok);
  console.log(`道筋 ${res.out.length}/${route.length} 点、着かなかった ${bad.length}、NaN ${res.nan}`);
  console.log('最後', JSON.stringify(res.out[res.out.length - 1]));
  console.log('y の範囲', Math.min(...res.out.map((o) => o.y)), Math.max(...res.out.map((o) => o.y)), '/ 歩いた秒', res.out.reduce((a, o) => a + o.sec, 0).toFixed(1));
  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ station: u, route: res }));
  await browser.close(); server.close();
  process.exit(bad.length || res.nan ? 1 : 0);
})();
