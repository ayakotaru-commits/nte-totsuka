// 地下駅の出口 (rail_ext の stations[].site、kind: underground。九段下) を、キャラを歩かせて確かめる (疑似入力。画面は撮らない)。
// 使い方: node tools/dev/undergroundcheck.js [--station 九段下]
// 確かめること: ホーム → 階段 → 改札階の広間 → 改札機の間 → 出口の階段 → 地上の出入口 (と逆)、壁・改札の柵で止まる
// (bridgecheck.js と同じ作り。歩きは疑似入力)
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
  const si = args.indexOf('--station'), stationName = si >= 0 ? args[si + 1] : '九段下';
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
  const f = site.frame, G = f.gy, PY = f.py, F = G - site.cdepth;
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
  const near = (a, b, e = 0.3) => Math.abs(a - b) < e;
  const [hs0, hs1, ht0, ht1] = site.hall, [psTop, ptc] = site.pstair, [esc, ew, etTop] = site.estair, [gs, gt0, gt1] = site.gate, [kt0, kt1] = site.kiosk;
  const gm = (gt0 + gt1) / 2;
  // 出口の階段の下の端 (広間の中に食い込むことがある。長い階段)。site.estair・cdepth から stairPlan と同じ式で
  const nSt = Math.max(8, Math.round(site.cdepth / 0.17)), half = nSt >> 1, tb = etTop - ((half - 1) * 0.3 + 1.7 + (nSt - half - 1) * 0.3 + 0.3);
  const tIn = Math.max(tb + 1, ht1 - 1);   // 階段の下の端の少し上 (広間の南の壁の手前でなく、階段の中)
  // ホームの上面の高さ (ホームは坂。s での補間)
  const stObj = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'index.json'))).stations.find((q) => q.name === stationName), pfd = stObj.platforms[0];
  const pts = pfd.left.map((l, k) => [((l[0] + pfd.right[k][0]) / 2 - f.cx) * f.sx + ((l[1] + pfd.right[k][1]) / 2 - f.cz) * f.sz, pfd.y[k]]).sort((a, b) => a[0] - b[0]);
  const platY = (s) => { for (let k = 0; k + 1 < pts.length; k++) if (s <= pts[k + 1][0]) return pts[k][1] + (pts[k + 1][1] - pts[k][1]) * (s - pts[k][0]) / (pts[k + 1][0] - pts[k][0]); return pts[pts.length - 1][1]; };
  await page.evaluate(([s, t, y]) => window.__put(s, t, y), [-45, ptc, platY(-45)]);
  await frames(2); await extIdle();
  // 1. ホーム → 階段 → 広間 → 改札機の間 → 出口の階段 → 地上
  const up = await page.evaluate((a) => window.__walk(a, { maxT: 30 }), [
    [-40, ptc], [-30, ptc], [-20, ptc], [psTop + 1, ptc], [-9, gm], [gs - 1, gm], [gs + 1, gm], [esc - 6, -8.5], [esc, tb - 1.5], [esc, tb + 0.5], [esc, tb + 5], [esc, tb + 12], [esc, etTop - 1], [esc, etTop + 1.5], [esc, kt1 + 1]]);
  console.log(JSON.stringify(up));
  const u = up.out || [];
  check('ホームから階段を上って改札階に着く', u[4] && u[4].ok && near(u[4].y, F), u[4]);
  check('改札機の間を通る', u[6] && u[6].ok && near(u[6].y, F), u[6]);
  check('出口の階段の下に着く', u[9] && u[9].ok, u[9]);
  check('出口の階段を上って地上の出入口に着く', u[13] && u[13].ok && Math.abs(u[13].y - G) < 0.7, u[13]);
  check('出入口の外 (南) の地上に出られる', u[14] && u[14].ok && Math.abs(u[14].y - G) < 1.0, u[14]);
  check('NaN なし (出口へ)', !up.nan);
  // 2. 戻り: 地上 → 階段を下りる → 改札階 → ホームの階段を下りてホーム
  const dn = await page.evaluate((a) => window.__walk(a, { maxT: 30 }), [
    [esc, etTop - 2], [esc, tb + 12], [esc, tb + 5], [esc, tb + 0.5], [esc, tb - 1.5], [esc - 6, -8.5], [gs + 1, gm], [gs - 1, gm], [psTop + 1, ptc], [-20, ptc], [-30, ptc], [-40, ptc]]);
  const d = dn.out || [];
  check('地上から階段を下りて改札階に着く', d[4] && d[4].ok && near(d[4].y, F), d[4]);
  check('広間から階段を下りてホームに着く', d[11] && d[11].ok && near(d[11].y, platY(-40), 0.5), d[11]);
  check('ホームにいる (ride の onPlatform)', await page.evaluate(() => !!window.__ride.onPlatform()));
  check('NaN なし (戻り)', !dn.nan);
  // 3. 止まる所 (歩きで)
  const stop = async (name, from, to, test) => {
    await page.evaluate(([s, t, y]) => window.__put(s, t, y), from);
    const r = await page.evaluate((p) => window.__walk([p], { maxT: 6, keepGoing: true, walk: true }), to);
    check(name, r.out[0] && !r.out[0].ok && test(r.out[0]), r.out[0]);
  };
  await stop('広間の北の壁で止まる', [0, -6, F], [0, -12], (o) => near(o.y, F) && o.at[1] > ht0 - 0.4);
  await stop('広間の東の端の壁で止まる', [hs1 - 3, -9, F], [hs1 + 8, -9], (o) => near(o.y, F) && o.at[0] < hs1 + 0.4);
  await stop('改札の柵で止まる', [gs - 3, -0.2, F], [gs + 5, -0.2], (o) => near(o.y, F) && o.at[0] < gs + 0.4);
  await stop('広間の南の壁 (階段の口の脇) で止まる', [esc + 4, -2, F], [esc + 4, 6], (o) => near(o.y, F) && o.at[1] < ht1 + 0.4);
  await stop('出口の階段の壁で止まる', [esc, 8, G - 4.5], [esc + 4, 8], (o) => o.at[0] < esc + ew / 2 + 0.4);
  const pass = results.filter((q) => q.ok).length;
  console.log(`${pass}/${results.length}`);
  await browser.close();
  server.close();
})();
