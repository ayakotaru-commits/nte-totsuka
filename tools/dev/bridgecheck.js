// 橋上駅舎 (rail_ext の stations[].site、kind: bridge。大船) を、キャラを歩かせて確かめる (疑似入力。画面は撮らない)。
// 使い方: node tools/dev/bridgecheck.js [--station 大船]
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
  const si = args.indexOf('--station'), stationName = si >= 0 ? args[si + 1] : '大船';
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
  const results = [];
  const check = (name, cond, info) => { results.push({ name, ok: !!cond }); console.log(cond ? 'OK ' : 'NG ', name, info ? JSON.stringify(info) : ''); };
  const near = (a, b, e = 0.25) => Math.abs(a - b) < e;

  const stp = site.pstairs, EXITN = site.exit ? site.exit[0] : '西口', hmid = (site.hall[0] + site.hall[1]) / 2, pmid = (site.passage[0] + site.passage[1]) / 2, ht1 = site.hall[3], gmid = (site.gate[1] + site.gate[2]) / 2, [gs] = site.gate, [wsTop, wt] = site.wstairs, [as0, as1, at0, at1] = site.apron, [ps0, ps1, pt0] = site.passage, [hs0, , ht0] = site.hall;
  await page.evaluate(([s, t, y]) => window.__put(s, t, y), [hs0 - 22, stp[stp.length - 1], PY]);
  await frames(2); await extIdle();
  // 1. ホーム (3・4 番線の階段) → 広間 → 改札機の間 → 西口の通路 → 階段 → 地上
  const up = await page.evaluate((a) => window.__walk(a, { maxT: 25 }), [
    [hs0 - 15, stp[stp.length - 1]], [hs0 - 8, stp[stp.length - 1]], [hs0 - 4, stp[stp.length - 1]], [hs0 + 2, stp[stp.length - 1]], [gs - 3, gmid], [gs, gmid], [gs + 4, gmid], [hmid, 0], [pmid, ht0 + 6], [pmid, ht0 - 9], [pmid, wt],
    [wsTop + 2, wt], [wsTop + 8, wt], [wsTop + 14, wt], [wsTop + 17, wt], [(as0 + as1) / 2, (at0 + at1) / 2]]);
  console.log(JSON.stringify(up));
  const u = up.out || [];
  check('ホームから階段を上って広間に着く', u[3] && u[3].ok && near(u[3].y, F), u[3]);
  check('改札機の間を通って南の広間に出る', u[6] && u[6].ok && near(u[6].y, F), u[6]);
  check('西口の通路の端まで歩ける', u[10] && u[10].ok && near(u[10].y, F), u[10]);
  check('西口の階段を下りて地上の舗装に着く', u[15] && u[15].ok && Math.abs(u[15].y - G) < 0.7, u[15]);
  check('NaN なし (西口へ)', !up.nan);
  // 2. 戻り: 舗装 → 階段を上る → 広間 → 4 番目のホームの階段 → ホーム
  const dn = await page.evaluate((a) => window.__walk(a, { maxT: 25 }), [
    [wsTop + 14, wt], [wsTop + 6, wt], [wsTop + 1, wt], [pmid, wt], [pmid, ht0 + 6], [hmid, 8], [gs + 3, gmid], [gs - 3, gmid], [hs0 + 2, stp[stp.length - 1]], [hs0 - 4, stp[stp.length - 1]], [hs0 - 10, stp[stp.length - 1]], [hs0 - 22, stp[stp.length - 1]]]);
  const d = dn.out || [];
  check('地上から階段を上って通路に戻る', d[3] && d[3].ok && near(d[3].y, F), d[3]);
  check('広間から階段を下りてホームに着く', d[11] && d[11].ok && near(d[11].y, PY, 0.5), d[11]);
  check('ホームにいる (ride の onPlatform)', await page.evaluate(() => !!window.__ride.onPlatform()));
  check('NaN なし (戻り)', !dn.nan);
  // 3. 止まる所 (歩きで)
  const stop = async (name, from, to, test) => {
    await page.evaluate(([s, t, y]) => window.__put(s, t, y), from);
    const r = await page.evaluate((p) => window.__walk([p], { maxT: 6, keepGoing: true, walk: true }), to);
    check(name, r.out[0] && !r.out[0].ok && test(r.out[0]), r.out[0]);
  };
  await stop('広間の西の壁で止まる', [hmid, ht0 + 6, F], [hmid, ht0 - 8], (o) => near(o.y, F) && o.at[1] > ht0 - 0.4);
  await stop('通路の北の壁で止まる', [pmid, ht0 - 10, F], [ps0 - 13, ht0 - 10], (o) => near(o.y, F) && o.at[0] > ps0 - 0.4);
  await stop('改札のガラスの仕切りで止まる', [gs - 3, ht0 + 11, F], [gs + 6, ht0 + 11], (o) => near(o.y, F) && o.at[0] < gs + 0.4);
  await stop('広間の北の壁 (階段の口の間) で止まる', [hs0 + 3, (stp[0] + stp[stp.length - 1]) / 2, F], [hs0 - 5, (stp[0] + stp[stp.length - 1]) / 2], (o) => near(o.y, F) && o.at[0] > hs0 - 0.4);
  await stop('西口の階段の手すりで止まる', [wsTop + 8, wt, F - 3.5], [wsTop + 8, wt + 4], (o) => o.at[1] < wt + 1.3 + 0.2);
  await stop('通路の西の端の壁で止まる', [pmid, pt0 + 9, F], [pmid, pt0 - 6], (o) => near(o.y, F) && o.at[1] > pt0 - 0.4);
  // 橋の下 (地上) は通れる: 通路の下を横切る (橋桁の箱に押し出されない)
  await page.evaluate(([s, t, y]) => window.__put(s, t, y), [pmid, ht0 - 10.5, G + 0.3]);
  const under = await page.evaluate((pp) => window.__walk(pp, { maxT: 8, keepGoing: true, walk: true }), [[pmid, ht0 - 12.5], [pmid, ht0 - 14.5]]);
  check('通路の下の地上を歩ける (橋桁に当たらない)', under.out && under.out[1] && under.out[1].y < F - 2.5, under.out);
  // 4. 地図の印「大船駅（西口）」
  const spot = await page.evaluate(([name, exitN]) => {
    const e = window.__g.EVENTS.find((q) => q.name === name + '駅（' + exitN + '）');
    if (!e) return null;
    window.__g.warpTo(e.x, e.z);
    const p = window.__g.player.pos; return { x: e.x, z: e.z, y: p.y, d: Math.hypot(p.x - e.x, p.z - e.z), st: window.__S.st(p.x, p.z) };
  }, [stationName, EXITN]);
  check('地図に「' + stationName + '駅（' + EXITN + '）」の印があり、選ぶと階段の下に立つ', spot && spot.d < 1 && Math.abs(spot.y - G) < 0.7, spot);
  const pass = results.filter((q) => q.ok).length;
  console.log(`${pass}/${results.length}`);
  await browser.close();
  server.close();
})();
