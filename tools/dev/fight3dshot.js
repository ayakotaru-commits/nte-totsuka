// 格闘ゲームの 3D キャラ (fight/fighter3d.js) を、街を読み込まずに撮る (確認用)。準備は shot.js と同じ (tools/dev/.cache に three と three-vrm)。
// 使い方: node tools/dev/fight3dshot.js <出力フォルダ> [名前=クエリ ...] [--size 1280x720]
//   例: node tools/dev/fight3dshot.js out "poses=scene=poses&opp=1" "fight=scene=fight&opp=2&frames=300"   (クエリは fight3dview.html の先頭の説明)
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(__dirname, '.cache', 'package');
const VRM_DIR = path.join(__dirname, '.cache', 'vrm', 'package');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.vrm': 'model/gltf-binary', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
(async () => {
  const args = process.argv.slice(2);
  const out = args[0];
  const si = args.indexOf('--size');
  const [w, h] = (si >= 0 ? args[si + 1] : '1280x720').split('x').map(Number);
  const views = args.slice(1).filter((a, i, arr) => a.includes('=') && arr[i - 1] !== '--size');
  fs.mkdirSync(out, { recursive: true });
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    const p = u === '/fight3dview.html' ? path.join(__dirname, 'fight3dview.html') : path.join(PUBLIC, u);
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const v of views) {
    const i = v.indexOf('='), name = v.slice(0, i), q = v.slice(i + 1);
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(300000);
    page.on('pageerror', e => console.log('ERR', e.message));
    page.on('console', m => { if (/rror|読め|できな|使えない/.test(m.text())) console.log('LOG', m.text()); });
    await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', r => r.fulfill({ path: path.join(THREE_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/three@0.170.0/', '')), contentType: 'application/javascript' }));
    await page.route('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.3.3/**', r => r.fulfill({ path: path.join(VRM_DIR, r.request().url().replace('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.3.3/', '')), contentType: 'application/javascript' }));
    await page.goto(`${base}/fight3dview.html?${q}`);
    await page.waitForFunction(() => window.__done, null, { timeout: 280000 });
    await page.screenshot({ path: path.join(out, name + '.png') });
    await page.close();
    console.log('撮った', name);
  }
  await browser.close(); server.close();
})();
