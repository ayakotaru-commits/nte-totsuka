// 日本武道館の周りの地面の高さ (地形だけ。ランドマークの当たり判定は除く) を、本体の座標 (s = 左、t = 前) の格子で表にする。
// 使い方: node tools/dev/budokanprobe.js [--s0 -90 --s1 90 --t0 -60 --t1 130 --step 10]   (1〜2 分)
// 出力: gy との差 (m)。木・濠の様子を見るための確認用
const { chromium } = require('playwright');
const fs = require('fs'), http = require('http'), path = require('path');
const ROOT = path.resolve(__dirname, '..', '..'), PUBLIC = path.join(ROOT, 'public'), THREE_DIR = path.join(__dirname, '.cache', 'package');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
(async () => {
  const args = process.argv.slice(2);
  const num = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : Number(args[i + 1]); };
  const [s0, s1, t0, t1, step] = [num('--s0', -90), num('--s1', 90), num('--t0', -60), num('--t1', 130), num('--step', 10)];
  const idx = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'index.json')));
  const lm = idx.landmarks.find((q) => q.name === '日本武道館');
  const server = http.createServer((req, res) => {
    const p = path.join(PUBLIC, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(PUBLIC) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 400, height: 225 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(300000);
  await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', (r) => r.fulfill({ path: path.join(THREE_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/three@0.170.0/', '')), contentType: 'application/javascript' }));
  await page.route('**/src/main.js', async (r) => { const t = (await (await r.fetch()).text()).replace('const qs = new URLSearchParams', 'window.__g = { player, cam, scene, world, camera };\n  const qs = new URLSearchParams'); r.fulfill({ body: t, contentType: 'application/javascript' }); });
  page.on('pageerror', (e) => console.log('ERR', e.message));
  await page.goto(base + '/?shot', { timeout: 300000 });
  await page.waitForFunction(() => window.__g && window.__ride, null, { timeout: 300000 });
  const frames = (n) => page.evaluate((n) => new Promise((r) => { let k = 0; const fn = () => (++k >= n ? r() : requestAnimationFrame(fn)); requestAnimationFrame(fn); }), n);
  await page.evaluate(([x, y, z]) => window.__ride.place(x, y, z, 0), [lm.x, lm.gy, lm.z]);
  for (let k = 0; k < 200; k++) { await frames(2); if (await page.evaluate(() => !window.__railext || window.__railext.stats.idle)) break; }
  await frames(10);
  const fs_ = [Math.cos(lm.yaw), -Math.sin(lm.yaw)], ft = [Math.sin(lm.yaw), Math.cos(lm.yaw)];
  const pts = []; for (let t = t0; t <= t1; t += step) for (let s = s0; s <= s1; s += step) pts.push([s, t, lm.x + fs_[0] * s + ft[0] * t, lm.z + fs_[1] * s + ft[1] * t]);
  const hs = await page.evaluate((pts) => pts.map(([, , x, z]) => window.__g.world.groundAt(x, z, -40)), pts);
  let line = '      t\\s ';
  for (let s = s0; s <= s1; s += step) line += String(s).padStart(5);
  console.log('gy', lm.gy, ' (数字は gy との差 m。s = 左が +。t = 正面が +)'); console.log(line);
  const n = Math.round((s1 - s0) / step) + 1;
  for (let j = 0, t = t0; t <= t1; j++, t += step) {
    let l = String(t).padStart(9) + ' ';
    for (let i = 0; i < n; i++) l += (hs[j * n + i] - lm.gy).toFixed(1).padStart(5);
    console.log(l);
  }
  if (args.includes('--ring')) {   // 石畳の上面 (budokan.js の RISE と同じ式。--rise 0.8 --t0r 30) が、地面に埋まる所・浮く所の数
    const RISEH = num('--rise', 0.8), T0 = num('--t0r', 30);
    const rs = (t) => { const u = Math.min(1, Math.max(0, (t - T0) / (59 - T0))); return 0.12 + RISEH * u * u * (3 - 2 * u); };
    const pts2 = []; for (let a = -59; a <= 59; a += 3) for (let b = -59; b <= 59; b += 3) { const r = Math.max(Math.abs(a), Math.abs(b), (Math.abs(a) + Math.abs(b)) / Math.SQRT2); if (r <= 59 && r >= 53.6) pts2.push([a, b, lm.x + fs_[0] * a + ft[0] * b, lm.z + fs_[1] * a + ft[1] * b]); }
    const g2 = await page.evaluate((ps) => ps.map(([, , x, z]) => window.__g.world.groundAt(x, z, -40)), pts2);
    let buried = 0, floating = 0, maxb = 0, maxf = 0;
    pts2.forEach(([, b], i) => { const d = g2[i] - lm.gy - rs(b); if (d > 0.05) { buried++; maxb = Math.max(maxb, d); } if (-d > 0.6) { floating++; maxf = Math.max(maxf, -d); } });
    console.log(`石畳の点 ${pts2.length}: 地面に埋まる ${buried} (最大 ${maxb.toFixed(2)} m)、0.6 m 以上浮く ${floating} (最大 ${maxf.toFixed(2)} m)  rise ${RISEH} t0 ${T0}`);
  }
  if (args.includes('--trees')) {   // 木 (区間ファイルの trees) が、地面から浮いていないか・石畳 (外壁 apothem 53.5〜63) の上に立っていないか
    const ch = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'c_19_-33.json')));
    const near = ch.trees.filter((t) => Math.hypot(t[0] - lm.x, t[2] - lm.z) < 120);
    const gs = await page.evaluate((ts) => ts.map((t) => window.__g.world.groundAt(t[0], t[2], -40)), near);
    let floating = 0, onring = 0, buried = 0; const bad = [];
    near.forEach((t, i) => {
      const dx = t[0] - lm.x, dz = t[2] - lm.z, s = fs_[0] * dx + fs_[1] * dz, tt = ft[0] * dx + ft[1] * dz;
      const oct = (a) => { const r = Math.max(Math.abs(s), Math.abs(tt), (Math.abs(s) + Math.abs(tt)) / Math.SQRT2); return r <= a; };   // 正八角形 (面が +s・+t・斜め)
      const d = t[1] - gs[i];
      if (d > 0.5) floating++; if (d < -1.5) buried++;
      if (oct(63) && !oct(53.5)) { onring++; bad.push(`(${s.toFixed(0)}, ${tt.toFixed(0)}) 石畳の上`); }
    });
    console.log(`木 ${near.length} 本 (120 m 以内): 地面より 0.5 m 以上浮く ${floating}、1.5 m 以上埋まる ${buried}、石畳の上 ${onring}`);
    if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  }
  await browser.close(); server.close();
})();
