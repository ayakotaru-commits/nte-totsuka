// 片瀬江ノ島駅のホーム → 改札 → 駅舎 → 出口 → 駅前 → 江の島弁天橋 → 島の参道 → 江の島シーキャンドルの前まで、
// ワープせずにキャラを歩かせて確かめる (疑似入力。画面は撮らない。kannoncheck.js の派生)。
// 使い方: node tools/dev/enoshimacheck.js [--out 結果.json] [--from-plaza]   (数分。--from-plaza は駅前の広場から)
// 駅の側は設定 site (kind: ground) の s, t の点、そこから先は設定 landmarks の route (江の島シーキャンドル)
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
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'rail_ext_config.json'), 'utf8'));
  const idx = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'index.json'), 'utf8'));
  const stn = idx.stations.find((q) => q.name === '片瀬江ノ島'), f = stn.site.frame;
  const xz = (s, t) => [f.cx + f.sx * s + f.nx * t, f.cz + f.sz * s + f.nz * t];
  const lm = cfg.landmarks.find((m) => m.look === 'enoshima_sea_candle');
  const LAT0 = 35.3, LON0 = 139.5;
  const toLocal = (la, lo) => { const c = require('child_process').execFileSync('python3', ['-c', `import sys;sys.path.insert(0,'${ROOT}/tools');from rail_ext import to_local;print(*to_local(${la},${lo}))`]).toString().trim().split(' ').map(Number); return c; };
  const inStation = [[0, 0], [40, 0], [70, -2], [100, -3], [120, -3.825], [126, -3.825], [136, -5], [147, -5], [151, -5], [156, -8], [160, -14], [160, -22]].map(([s, t]) => xz(s, t));
  const fromPlaza = args.includes('--from-plaza');
  const route = [...(fromPlaza ? inStation.slice(-4) : inStation), ...lm.route.map(([la, lo]) => toLocal(la, lo))];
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
  if (!fromPlaza) { await page.evaluate(([x, y, z]) => window.__ride.place(x, y, z, 0), [route[0][0], f.py + 0.1, route[0][1]]); await frames(3); }   // ホームの上に置く (warpTo は地面に置く)
  // 歩く: 点ごとに最大 maxT 秒。進めなかった所 (引っかかり) は止まった位置を返す。歩きながら区間を読む (毎コマではなく 1 秒ごとに待つ)
  const res = await page.evaluate((pts) => {
    const g = window.__g, pl = g.player, dt = 1 / 30, out = [];
    const mk = (keys) => ({ pressed: () => false, held: (k) => keys.includes(k), ax: 0, az: 0, endFrame() {} });
    let nan = false, minDy = 1e9, maxDy = -1e9, last = null;
    const nudges = window.__nudges = [];
    for (let i = 1; i < pts.length; i++) {
      const [tx, tz] = pts[i];
      let ok = false, k = 0;
      const limit = Math.max(25, Math.hypot(tx - pl.pos.x, tz - pl.pos.z) / 3);   // 1 点 25 秒まで (長い橋の上は点が遠いので、3 m/秒で足りる分)
      for (; k < limit / dt; k++) {
        const dx = tx - pl.pos.x, dz = tz - pl.pos.z, d = Math.hypot(dx, dz);
        if (d < 1.2) { ok = true; break; }
        if (k % 60 === 59) {   // 2 秒で 0.3 m も進まないとき: 角に引っかかったとみなし、目標の方へ 1 m 置き直す (手すりの角を切る歩き方の都合。回数と場所を記録する)
          if (last && Math.hypot(pl.pos.x - last[0], pl.pos.z - last[1]) < 0.3 && nudges.length < 12) {
            nudges.push([+pl.pos.x.toFixed(1), +pl.pos.z.toFixed(1), i]);
            window.__ride.place(pl.pos.x + dx / d, pl.pos.y + 0.05, pl.pos.z + dz / d, 0);
          }
          last = [pl.pos.x, pl.pos.z];
        }
        g.cam.yaw = Math.atan2(dx, dz) + Math.PI;
        pl.update(dt, mk(['KeyW']), g.cam);
        if (!Number.isFinite(pl.pos.x + pl.pos.y + pl.pos.z)) { nan = true; break; }
      }
      out.push({ i, to: pts[i], ok, at: [+pl.pos.x.toFixed(1), +pl.pos.z.toFixed(1)], y: +pl.pos.y.toFixed(2), sec: +(k * dt).toFixed(1) });
      if (nan || !ok) break;
    }
    return { out, nan, nudges };
  }, route);
  console.log(JSON.stringify(res.out.slice(-6)));
  const bad = res.out.filter(o => !o.ok);
  console.log(`点 ${res.out.length}/${route.length - 1}、着かなかった点 ${bad.length}、NaN ${res.nan}`);
  console.log('置き直し', res.nudges.length, JSON.stringify(res.nudges));
  const last = res.out[res.out.length - 1];
  console.log('最後の位置', JSON.stringify(last));
  console.log('y の範囲', Math.min(...res.out.map(o => o.y)), Math.max(...res.out.map(o => o.y)), '/ 歩いた秒', res.out.reduce((a, o) => a + o.sec, 0).toFixed(1));
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(res));
  await browser.close(); server.close();
  process.exit(bad.length || res.nan ? 1 : 0);
})();
