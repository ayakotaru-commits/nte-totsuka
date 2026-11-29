// 地図の外のランドマーク (rail_ext の index.json の landmarks。大船観音) の画面を撮る。視点は像の向きの座標 (s = 像の左、t = 像の前) で書く。
// 使い方: node tools/dev/landmarkshot.js <出力フォルダ> [--name 大船観音] [--only 名前,名前] [--night]   (1 枚 1〜2 分)
//   --size 640x360  画像の大きさ (既定 960x540)。自分が確かめるだけの画像は小さく、持ち主に送る比較画像だけ既定で
// 視点 (VIEWS): at = キャラの位置 [s, t] (像の足元が原点)、look = 見る向き [ds, dt]、pitch・dist = カメラ。キャラの高さは地面 (gy) に置く (地形の高さに落ちる)
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(__dirname, '.cache', 'package');
const VRM_DIR = path.join(__dirname, '.cache', 'vrm', 'package');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.vrm': 'model/gltf-binary', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };

const VIEWS = [
  { name: 'k1_front', at: [0, 40], look: [0, -1], pitch: 0.18, dist: 30 },
  { name: 'k2_face', at: [0, 16], look: [0, -1], pitch: -0.05, dist: 10 },
  { name: 'k3_side', at: [38, 5], look: [-1, 0], pitch: 0.15, dist: 26 },
  { name: 'k4_aerial', at: [0, 60], look: [0, -1], pitch: 0.55, dist: 90 },
  { name: 'k5_station_side', at: [0, 150], look: [0, -1], pitch: 0.1, dist: 120 },
  { name: 'k6_back', at: [0, -25], look: [0, 1], pitch: 0.2, dist: 18 },
];

// 日本武道館 (本体の中心が原点。+t = 正面 = 北北西の入口。田安門の渡櫓門は extras.gate の位置 (s 3.5, t 86。道が下をくぐる))
const VIEWS_BUDOKAN = [
  { name: 'b1_front', at: [0, 85], look: [0, -1], pitch: 0.1, dist: 30 },
  { name: 'b2_aerial', at: [0, 140], look: [0, -1], pitch: 0.45, dist: 120 },
  { name: 'b3_side', at: [110, 20], look: [-1, 0], pitch: 0.08, dist: 40 },
  { name: 'b4_porch', at: [0, 70], look: [0, -1], pitch: -0.02, dist: 14 },
  { name: 'b5_gate', at: [-21, 82], look: [0.988, 0.156], pitch: 0.1, dist: 14 },   // 道を通る向きから渡櫓門を
  { name: 'b8_door', at: [14, 72], look: [-0.15, -1], pitch: 0.12, dist: 9 },   // 入口の前から (利用者の指摘: 扉の前に建物が道をまたいでいた)
  { name: 'b6_east', at: [-70, 0], look: [1, 0], pitch: 0.12, dist: 40 },   // 牛ヶ淵の側の斜面から (石畳の下の石垣・浮いていないか)
  { name: 'b7_warp', at: [26, 54], look: [-0.43, -0.9], pitch: 0.08, dist: 14 },   // ミニマップの★のワープ先
];

(async () => {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : (args.splice(i, 2)[1] || true); };
  const SIZE = (flag('--size') || '960x540').split('x').map(Number);   // --size 640x360: 自分が確かめるだけの画像は小さく
  const night = args.includes('--night'); if (night) args.splice(args.indexOf('--night'), 1);
  const lmName = flag('--name') || '大船観音';
  const only = flag('--only');
  const [out] = args;
  if (!out) { console.error('usage: node tools/dev/siteshot.js <出力フォルダ> [--name 大船観音] [--only 名前,..] [--night]'); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const idx = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'rail_ext', 'index.json')));
  const lm = idx.landmarks.find((q) => q.name === lmName);
  // 像の向きの座標: s = 像の左 (+x)、t = 像の前 (+z)。yaw は像が向く向き (atan2(dx, dz))
  const fs_ = [Math.cos(lm.yaw), -Math.sin(lm.yaw)], ft = [Math.sin(lm.yaw), Math.cos(lm.yaw)];
  const XZ = (s, t) => [lm.x + fs_[0] * s + ft[0] * t, lm.z + fs_[1] * s + ft[1] * t];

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
    const t = (await (await r.fetch()).text()).replace('const qs = new URLSearchParams', 'window.__g = { player, cam, scene, world, camera };\n  const qs = new URLSearchParams');
    r.fulfill({ body: t, contentType: 'application/javascript' });
  });
  page.on('pageerror', e => console.log('ERR', e.message));
  page.on('console', m => { if (/rror/.test(m.text())) console.log('LOG', m.text()); });
  await page.goto(base + '/?shot' + (night ? '&t=2' : ''), { timeout: 300000 });
  await page.waitForFunction(() => window.__g && window.__ride, null, { timeout: 300000 });
  await page.addStyleTag({ content: '#help{display:none!important}' });
  await page.evaluate(() => { window.__trains.hold = Date.now() / 1000; });
  const frames = (n) => page.evaluate((n) => new Promise((r) => { let k = 0; const fn = () => (++k >= n ? r() : requestAnimationFrame(fn)); requestAnimationFrame(fn); }), n);
  const extIdle = async () => { for (let k = 0; k < 200; k++) { await frames(2); if (await page.evaluate(() => !window.__railext || window.__railext.stats.idle)) return; } console.log('区間の読み込みが終わらない'); };
  for (const v of (lm.look === 'budokan' ? VIEWS_BUDOKAN : VIEWS)) {
    if (only && !only.split(',').includes(v.name)) continue;
    const [x, z] = XZ(...v.at), y = lm.gy;
    const [lx, lz] = [fs_[0] * v.look[0] + ft[0] * v.look[1], fs_[1] * v.look[0] + ft[1] * v.look[1]];
    const face = Math.atan2(lx, lz);
    await page.evaluate(([x, y, z, face]) => window.__ride.place(x, y, z, face), [x, y, z, face]);
    await frames(3); await extIdle();
    await page.evaluate(([x, y, z, face, v]) => { window.__ride.place(x, y, z, face); const c = window.__g.cam; c.yaw = face + Math.PI; c.pitch = v.pitch; c.dist = v.dist; }, [x, y, z, face, v]);
    await frames(3); await page.waitForTimeout(2000);
    const py = await page.evaluate(() => window.__g.player.pos.y);
    await page.screenshot({ path: path.join(out, v.name + '.png'), timeout: 300000 });
    console.log('shot', v.name, 'player y', py.toFixed(2), 'want', y.toFixed(2));
  }
  await browser.close();
  server.close();
})();
