"""ランドマークの座標の独立照合と、位置の異常の検査 (landmark-extension の工程 0・2・4)。

小田原城で、設定の座標が実物から 150 m 級ずれ (門・橋は約 300 m)、線路が天守に突っ込む出来になった再発防止。
工程 0 の座標は「地図から読んだ概算」。この道具で、国土地理院の航空写真・標準地図に重ねて**自分の目で**確かめる。

使い方 (landmark_check.py の `overlay` / `geo` から呼ばれる。直接でもよい):
  python tools/landmark_geo.py overlay --landmark 小田原城 [--ref 35.2510,139.1534 ...] [--config 設定.json]
      航空写真 (seamlessphoto) | 標準地図 (std) を並べた画像を tools/dev/.cache/landmark_check/overlay_<名前>_{core,all}.png に書く。
      印: 赤 = ランドマーク (円 = clear・点線 = clear + 余白)、水色 = extras (門・橋)、黄 = 道筋 (route)、緑 = 軌道、白 x = 電車の行き止まり。
      --ref = 検索・地図の記号で調べた座標 (出典ごとに 1 つ)。設定との距離を数値で出す (30 m 超は NG)。
  python tools/landmark_geo.py geo --landmark 小田原城 [--config 設定.json] [--data public/data/rail_ext]
      数値の検査 (OK/NG を 1 行ずつ):
      (a) clear + 余白の中を軌道 (RailTrCL・RailCL) の中心線が通る  (b) 電車の行き止まりが 100 m 以内
      (c) extras が route から 25 m 超離れる (道路から 25 m 超離れる extras も)
      (d) 周り 20 m の地面が急 (勾配・高低差。注意だけ)・周りが住宅密集 (建物の輪郭の面積比)
      (e) 土台 (clear の円) が地面から浮く・埋まる割合、作り込み範囲の木・建物と地形の差の割合 (生成物があるとき)
  しきい値は定数 (下)。小田原城の旧座標 (git の 25d78a6 の設定) で NG、新座標で OK になるように合わせた (記録: docs/history/plans/odawara-castle.md)。
データ: 国土地理院のベクトルタイル・標高タイル・ラスタータイル (data/raw に保存)。新しい環境でも 1〜2 分。"""
import argparse
import io
import json
import math
import pathlib
import sys
import time
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import rail_ext as R  # noqa: E402
import landmark_probe as P  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CFG = ROOT / "data" / "rail_ext_config.json"
DATA = ROOT / "public" / "data" / "rail_ext"
OUT = ROOT / "tools" / "dev" / ".cache" / "landmark_check"
TILES = ROOT / "data" / "raw" / "gsi_raster"
UA = {"User-Agent": "personal-city-viewer/0.1"}

# --- しきい値 (小田原城の旧座標 NG・新座標 OK。他の 3 ランドマークも OK) ---
REF_TOL = 30.0        # 独立した出典との差 (m)
RAIL_MARGIN = 10.0    # (a) clear の外側の余白 (m)。新座標は clear 24 に対し軌道まで 40 m (余白 30 だと NG になる)
END_NEAR = 100.0      # (b) 電車の行き止まりまで (m)
EXTRA_ROUTE = 25.0    # (c) extras と route の距離 (m)。武道館の田安門は 18 m (道路の上)
EXTRA_ROAD = 25.0     # (c) extras と道路中心線の距離 (m)
SLOPE_MAX = 0.25      # (d) 周り 20 m の 8 方向の勾配の最大 (旧 0.30・新 0.22・大船観音 0.39 = 丘の上は正常なので、注意だけで NG にしない)
RANGE_MAX = 7.0       # (d) 周り 20 m の標高差 (m) (旧 9.0・新 5.3・大船観音 8.9)
DENSE_MAX = 0.10      # (d) 周り 60 m の、建物の輪郭 (ランドマーク自身を除く) の面積比 (旧 0.11・新 0.01・他 0.05〜0.09。余裕は小さい)
BASE_TOL = 1.5        # (e) 土台の円の地面とランドマークの足元 gy の差 (m)
BASE_FRAC = 0.50      # (e) その差を超える点の割合 (旧 94 %・新 28 %・他 9〜22 %)
FLOAT_TOL = 1.0       # (e) 木・建物の足元と地形の差 (m)
FLOAT_FRAC = 0.10     # (e) その差を超える割合


def sd(p, a, b):
    return P.seg_dist(p[0], p[1], a[0], a[1], b[0], b[1])


def load_cfg(path):
    return json.loads(pathlib.Path(path).read_text())


def find_lm(cfg, name):
    lm = next((m for m in cfg.get("landmarks", []) if m["name"] == name or m["look"] == name), None)
    if not lm:
        raise SystemExit(f"設定の landmarks に無い名前: {name}")
    return lm


def geometry(lm):
    L = R.to_local(lm["lat"], lm["lon"])
    route = [R.to_local(*q) for q in lm.get("route", [])]
    extras = [(e["name"], R.to_local(e["lat"], e["lon"])) for e in lm.get("extras", [])]
    return L, route, extras


def layers(lm, pad=250):
    L, route, extras = geometry(lm)
    tiles = P.tiles_for(route + [L] + [p for _, p in extras], pad)
    return P.read_layers(tiles, ["RailCL", "RailTrCL", "RdCL", "BldA"])


def polylines(lay, names):
    return [g for n in names for t, rings, _ in lay[n] if t == 2 for g in rings]


def min_dist(p, lines):
    return min((sd(p, a, b) for g in lines for a, b in zip(g, g[1:])), default=None)


def area(ring):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))) / 2


# ---------------- 数値の検査 ----------------
def checks(lm, data_dir=DATA):
    """[(OK/NG/--, 名前, 説明)] を返す"""
    out = []
    L, route, extras = geometry(lm)
    clear = lm.get("clear", 15.0)
    lay = layers(lm)

    def add(ok, name, msg):
        out.append(("OK" if ok else "NG", name, msg))

    # (a) 軌道が clear の中を通る
    rails = {n: min_dist(L, polylines(lay, [n])) for n in ("RailTrCL", "RailCL")}
    lim = clear + RAIL_MARGIN
    bad = {n: d for n, d in rails.items() if d is not None and d < lim}
    add(not bad, "(a)軌道", f"ランドマークから軌道 (RailTrCL) {_f(rails['RailTrCL'])} m・鉄道中心線 (RailCL) {_f(rails['RailCL'])} m (clear {clear:g} + 余白 {RAIL_MARGIN:g} = {lim:g} m 未満は NG)")

    # (b) 電車の行き止まり (生成された線の端。index.json の routes)
    ip = pathlib.Path(data_dir) / "index.json"
    if ip.exists():
        idx = json.loads(ip.read_text())
        ends = [(math.hypot(p[0] - L[0], p[2] - L[1]), r["line"]) for r in idx.get("routes", []) for p in (r["p"][0], r["p"][-1])]
        d, line = min(ends) if ends else (None, "")
        add(d is None or d > END_NEAR, "(b)行き止まり", f"電車の行き止まり (生成した線の端) まで {_f(d)} m ({line}。{END_NEAR:g} m 以内は NG)")
    else:
        out.append(("--", "(b)行き止まり", f"{ip} が無い (rail_ext.py の生成物が要る)。飛ばした"))

    # (c) extras と route・道路
    roads = polylines(lay, ["RdCL"])
    for name, p in extras:
        dr = min_dist(p, [route]) if len(route) > 1 else None
        dd = min_dist(p, roads)
        ok = (dr is None or dr <= EXTRA_ROUTE) and (dd is None or dd <= EXTRA_ROAD)
        add(ok, f"(c){name}", f"route まで {_f(dr)} m ({EXTRA_ROUTE:g} 超は NG)・道路中心線まで {_f(dd)} m ({EXTRA_ROAD:g} 超は NG。門・橋は道路の上にある)")

    # (d) 地面の勾配と住宅密集
    h0 = R.dem0(*L)
    ring = [R.dem0(L[0] + 20 * math.cos(k * math.pi / 4), L[1] + 20 * math.sin(k * math.pi / 4)) for k in range(8)]
    slope, rng = max(abs(h - h0) for h in ring) / 20, max(ring + [h0]) - min(ring + [h0])
    out.append(("OK" if slope <= SLOPE_MAX and rng <= RANGE_MAX else "注意", "(d)勾配", f"周り 20 m の勾配 {slope:.2f} (>{SLOPE_MAX:g})・標高差 {rng:.1f} m (>{RANGE_MAX:g})。超えたら注意 (丘の上の寺社もあるので NG にはしない。土台は (e) で見る)"))
    bsum = 0.0
    for t, rings, _ in lay["BldA"]:
        r0 = rings[0]
        if R.pip(L[0], L[1], r0):
            continue   # ランドマーク自身の輪郭
        c = (sum(q[0] for q in r0) / len(r0), sum(q[1] for q in r0) / len(r0))
        if math.hypot(c[0] - L[0], c[1] - L[1]) <= 60:
            bsum += area(r0)
    dense = bsum / (math.pi * 60 * 60)
    add(dense <= DENSE_MAX, "(d)密集", f"周り 60 m の建物の輪郭 (自身を除く) の面積比 {dense:.2f} (>{DENSE_MAX:g} は NG。天守・寺社は公園・広場の中)")

    # (e) 土台の浮き・埋まり (標高タイルだけで測る。足元 gy は rail_ext.landmark_frames と同じ = 半径 6 m の中央値)
    hs = sorted(R.dem0(L[0] + dx, L[1] + dz) for dx in range(-6, 7, 3) for dz in range(-6, 7, 3))
    gy = hs[len(hs) // 2]
    pts = [R.dem0(L[0] + r * math.cos(k * math.pi / 8), L[1] + r * math.sin(k * math.pi / 8)) for r in (clear / 2, clear) for k in range(16)]
    fr = sum(1 for h in pts if abs(h - gy) > BASE_TOL) / len(pts)
    add(fr <= BASE_FRAC, "(e)土台", f"clear {clear:g} m の円の地面が足元 {gy:.1f} m と {BASE_TOL:g} m 超ずれる点 {fr:.0%} (>{BASE_FRAC:.0%} は NG。ずれが大きいと土台が浮く・埋まる)")
    out.extend(float_check(lm, L, route, data_dir))
    return out


def _f(v):
    return "-" if v is None else f"{v:.0f}"


def float_check(lm, L, route, data_dir):
    """生成物 (public/data/rail_ext) の作り込み範囲の木・建物の足元と、生成した地形の差。生成物が設定の位置と違うときは飛ばす"""
    ip = pathlib.Path(data_dir) / "index.json"
    if not ip.exists():
        return [("--", "(e)浮き", "生成物が無い。飛ばした")]
    idx = json.loads(ip.read_text())
    m = next((q for q in idx.get("landmarks", []) if q["name"] == lm["name"]), None)
    if not m or math.hypot(m["x"] - L[0], m["z"] - L[1]) > 2:
        return [("--", "(e)浮き", f"生成物の {lm['name']} の位置が設定と違う (設定を変えたあと rail_ext.py を回していない)。作り直したあとで確かめる")]
    T = idx["terrain"]
    ch = idx["chunk"]
    r, w = lm.get("detail_r", 150.0), lm.get("route_w", 40.0)

    def inr(x, z):
        return math.hypot(x - L[0], z - L[1]) <= r or any(sd((x, z), a, b) <= w for a, b in zip(route, route[1:]))
    xs = [L[0]] + [p[0] for p in route]
    zs = [L[1]] + [p[1] for p in route]
    fine, chunks = {}, {}
    for a in range(math.floor((min(xs) - r - w) / ch), math.floor((max(xs) + r + w) / ch) + 1):
        for b in range(math.floor((min(zs) - r - w) / ch), math.floor((max(zs) + r + w) / ch) + 1):
            f = pathlib.Path(data_dir) / f"c_{a}_{b}.json"
            if f.exists():
                d = json.loads(f.read_text())
                chunks[(a, b)] = d
                for row in (d.get("fine") or {}).get("rows", []):
                    for k, h in enumerate(row[2:]):
                        fine[(row[1] + k, row[0])] = h

    def ground(x, z):
        fx, fz = (x - T["x0"]) / T["step"], (z - T["z0"]) / T["step"]
        i, j = math.floor(fx), math.floor(fz)
        u, v = fx - i, fz - j
        hh = [fine.get((i + a, j + b)) for b in (0, 1) for a in (0, 1)]
        if None in hh:
            return None
        return ((hh[0] * (1 - u) + hh[1] * u) * (1 - v) + (hh[2] * (1 - u) + hh[3] * u) * v) / 100
    td, bd = [], []
    for c in chunks.values():
        for t in c.get("trees", []):
            if inr(t[0], t[2]):
                h = ground(t[0], t[2])
                if h is not None:
                    td.append(t[1] - h)
        for d in c.get("detail_buildings", []):
            o = d["outer"]
            if inr(sum(p[0] for p in o) / len(o), sum(p[1] for p in o) / len(o)):
                hh = [ground(p[0], p[1]) for p in o]
                hh = [x for x in hh if x is not None]
                if hh:
                    bd.append(d["y"] - min(hh))
    res = []
    for lab, v in (("木", td), ("建物", bd)):
        fr = sum(1 for x in v if abs(x) > FLOAT_TOL) / len(v) if v else 0.0
        res.append(("OK" if fr <= FLOAT_FRAC else "NG", f"(e){lab}", f"作り込み範囲の{lab} {len(v)} 個のうち、足元と生成した地形の差が {FLOAT_TOL:g} m 超 {fr:.0%} (>{FLOAT_FRAC:.0%} は NG)"))
    return res


# ---------------- 重ね画像 ----------------
def tile_img(kind, z, x, y):
    from PIL import Image
    ext = "jpg" if kind == "seamlessphoto" else "png"
    path = TILES / f"{kind}_{z}_{x}_{y}.{ext}"
    if not path.exists():
        TILES.mkdir(parents=True, exist_ok=True)
        data = b""
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(f"https://cyberjapandata.gsi.go.jp/xyz/{kind}/{z}/{x}/{y}.{ext}", headers=UA), timeout=60) as r:
                    data = r.read()
                break
            except urllib.error.HTTPError:
                break
            except Exception:  # noqa: BLE001
                time.sleep(2 * (attempt + 1))
        path.write_bytes(data)
        time.sleep(0.05)
    b = path.read_bytes()
    return Image.open(io.BytesIO(b)).convert("RGB") if b else Image.new("RGB", (256, 256), (60, 60, 60))


def mosaic(kind, z, x0, y0, x1, y1):
    from PIL import Image
    im = Image.new("RGB", ((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256))
    for tx in range(x0, x1 + 1):
        for ty in range(y0, y1 + 1):
            im.paste(tile_img(kind, z, tx, ty), ((tx - x0) * 256, (ty - y0) * 256))
    return im


def px(lat, lon, z, x0, y0):
    n = 2 ** z
    return ((lon + 180) / 360 * n - x0) * 256, ((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n - y0) * 256


def overlay(lm, data_dir, refs, tag):
    from PIL import ImageDraw
    L, route, extras = geometry(lm)
    lay = layers(lm, 120)
    rails = polylines(lay, ["RailTrCL", "RailCL"])
    clear = lm.get("clear", 15.0)
    ends = []
    ip = pathlib.Path(data_dir) / "index.json"
    if ip.exists():
        ends = [p for r in json.loads(ip.read_text()).get("routes", []) for p in (r["p"][0], r["p"][-1])]
    OUT.mkdir(parents=True, exist_ok=True)
    made = []
    allpts = [L] + route + [p for _, p in extras]
    for view, pts, pad, zmax in (("core", [L], 170.0, 18), ("all", allpts, 90.0, 18)):
        xs, zs = [p[0] for p in pts], [p[1] for p in pts]
        la0, lo0 = R.to_ll(max(xs) + pad, max(zs) + pad)
        la1, lo1 = R.to_ll(min(xs) - pad, min(zs) - pad)
        z = zmax
        while True:   # 1 枚の幅を 1300 px 以内に
            ax, ay = px(la1, lo1, z, 0, 0)   # 左上 (北西)
            bx, by = px(la0, lo0, z, 0, 0)   # 右下 (南東)
            if max(abs(bx - ax), abs(by - ay)) <= 1300 or z <= 15:
                break
            z -= 1
        x0, y0 = int(ax // 256), int(ay // 256)
        x1, y1 = int(bx // 256), int(by // 256)
        panels = []
        for kind in ("seamlessphoto", "std"):
            im = mosaic(kind, z, x0, y0, x1, y1)
            d = ImageDraw.Draw(im, "RGBA")
            mpp = 156543.03 * math.cos(math.radians(lm["lat"])) / 2 ** z   # m / px
            sx = lambda p: px(*R.to_ll(p[0], p[1]), z, x0, y0)   # noqa: E731
            for g in rails:
                d.line([sx(p) for p in g], fill=(0, 230, 0, 200), width=1)
            if route:
                d.line([sx(p) for p in route], fill=(255, 220, 0, 230), width=2)
            for e in ends:
                cx, cy = sx((e[0], e[2]))
                d.line([cx - 6, cy - 6, cx + 6, cy + 6], fill=(255, 255, 255, 255), width=2)
                d.line([cx - 6, cy + 6, cx + 6, cy - 6], fill=(255, 255, 255, 255), width=2)
            for name, p in extras:
                cx, cy = sx(p)
                d.ellipse([cx - 5, cy - 5, cx + 5, cy + 5], outline=(0, 230, 255, 255), width=2)
                d.text((cx + 7, cy - 6), name, fill=(0, 230, 255, 255))
            cx, cy = sx(L)
            for rr, col in ((clear, (255, 40, 40, 255)), (clear + RAIL_MARGIN, (255, 160, 160, 200))):
                d.ellipse([cx - rr / mpp, cy - rr / mpp, cx + rr / mpp, cy + rr / mpp], outline=col, width=2)
            d.line([cx - 8, cy, cx + 8, cy], fill=(255, 40, 40, 255), width=2)
            d.line([cx, cy - 8, cx, cy + 8], fill=(255, 40, 40, 255), width=2)
            for k, (a, b) in enumerate(refs):
                rx, ry = px(a, b, z, x0, y0)
                d.rectangle([rx - 4, ry - 4, rx + 4, ry + 4], outline=(255, 0, 255, 255), width=2)
                d.text((rx + 6, ry + 2), f"ref{k + 1}", fill=(255, 0, 255, 255))
            panels.append(im)
        from PIL import Image
        W = sum(p.width for p in panels) + 8
        both = Image.new("RGB", (W, panels[0].height), (0, 0, 0))
        both.paste(panels[0], (0, 0))
        both.paste(panels[1], (panels[0].width + 8, 0))
        if both.width > 2200:
            s = 2200 / both.width
            both = both.resize((2200, int(both.height * s)))
        f = OUT / f"overlay_{tag}_{view}.png"
        both.save(f)
        made.append((view, f, z, mpp))
    return made


def main():
    ap = argparse.ArgumentParser(description="ランドマークの座標の独立照合と位置の異常の検査")
    ap.add_argument("mode", choices=["overlay", "geo"])
    ap.add_argument("--landmark", required=True)
    ap.add_argument("--config", default=str(CFG))
    ap.add_argument("--data", default=str(DATA))
    ap.add_argument("--ref", action="append", default=[], help="独立した出典の座標 緯度,経度 (出典ごとに 1 つ)")
    a = ap.parse_args()
    cfg = load_cfg(a.config)
    lm = find_lm(cfg, a.landmark)
    L = (lm["lat"], lm["lon"])
    rc = 0
    if a.mode == "overlay":
        refs = [tuple(float(v) for v in s.split(",")) for s in a.ref]
        for k, (la, lo) in enumerate(refs):
            d = math.hypot(*(q - w for q, w in zip(R.to_local(la, lo), R.to_local(*L))))
            ok = d <= REF_TOL
            rc |= not ok
            print(f"{'OK' if ok else 'NG'} ref{k + 1}  設定の座標との差 {d:.0f} m ({REF_TOL:g} m 超は NG)")
        if len(refs) < 2:
            print(f"NG ref     独立した出典の座標が {len(refs)} 個 (--ref を 2 つ以上。地図の記号・検索の座標・航空写真から読んだ座標)")
            rc = 1
        for view, f, z, mpp in overlay(lm, a.data, refs, a.landmark if a.config == str(CFG) else f"{a.landmark}_{pathlib.Path(a.config).stem}"):
            print(f"-- overlay {view}: {f.relative_to(ROOT)} (z{z}・{mpp:.2f} m/px。左 = 航空写真・右 = 標準地図)")
        print("-- 画像を自分の目で見て、赤い十字 (ランドマーク) が対象の建物・敷地の上か、水色 (門・橋) が門・橋の位置か、黄 (道筋) が道か、緑 (軌道) が天守に重ならないかを確かめる")
    else:
        for st, name, msg in checks(lm, a.data):
            print(f"{st} {name}  {msg}")
            rc |= st == "NG"
    return rc


if __name__ == "__main__":
    sys.exit(main())
