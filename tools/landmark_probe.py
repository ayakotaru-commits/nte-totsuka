"""ランドマークの工程 0 の調査を 1 コマンドで数値にする (landmark-extension の工程 0)。

使い方:
  python tools/landmark_probe.py 大船観音                                   (設定 data/rail_ext_config.json の landmarks にある名前。lat/lon・route・detail_r・route_w を使う)
  python tools/landmark_probe.py 新ランドマーク --lat 35.3 --lon 139.47 --station 35.31,139.48 [--r 150] [--w 40] [--route "lat,lon;lat,lon;..."]
  python tools/landmark_probe.py 名前 --json out.json                       (数値を JSON でも書く)

出すもの (ローカル座標 x = 東・z = 南):
  - ランドマークと駅の位置、駅との差、`rail_ext` の線路 (国土地理院の鉄道中心線・軌道) からの最短距離と BAND (350 m) の内か外か
  - 道筋 (route。無ければ駅 → ランドマークの直線) の標高の断面: 長さ・最小/最大・上りの合計・勾配の最大 (10 m の窓)・急な所 (勾配 25 % 超) の数
  - 水域 (国土地理院 WA) を横切る所: 数・横切る長さ・岸との標高差 (標高タイルの水面は海面なので、差が数 m 以上なら深い溝 #121)
  - 道筋が道路中心線 (RdCL) からはずれる所 (15 m 超の連続する長さ) = 道路を使わず横切る所
  - 範囲 (周り detail_r + 道筋の両側 route_w) の建物の輪郭の数 (BldA)・水域の数・標高の最小/最大・点群が使える県か (目安)
  - やめる条件・仕組みが要る項目の目安 (数値で。判断はこの出力を見て自分で下す)
データ: 国土地理院のベクトルタイル z16 (data/raw/gsi_ext に保存)・標高タイル (data/raw/dem)。新しい環境でも 1〜2 分。PLATEAU・点群は取らない。
出力はこの数値だけ (地図・画像は作らない)。
"""
import argparse
import json
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import rail_ext as R  # noqa: E402
import fetch_dem  # noqa: E402
from fetch_gsi import to_latlon  # noqa: E402
from mvt import decode  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CFG = ROOT / "data" / "rail_ext_config.json"
KANAGAWA = (35.12, 138.90, 35.68, 139.80)   # 神奈川県の目安の箱 (南, 西, 北, 東)。点群 (県のオープンデータ) が使えるかの目安だけ
STEP = 10.0        # 断面の間隔 m
STEEP = 0.25       # 急な勾配 (25 % = 約 14 度)
OFF_ROAD = 15.0    # 道路中心線からこれ以上離れたら「道路を使わない」


def seg_dist(px, pz, ax, az, bx, bz):
    dx, dz = bx - ax, bz - az
    L2 = dx * dx + dz * dz
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / L2))
    return math.hypot(px - (ax + t * dx), pz - (az + t * dz))


def resample(P, step=STEP):
    out, carry = [P[0]], 0.0
    for a, b in zip(P, P[1:]):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        d = step - carry
        while d <= L:
            out.append((a[0] + (b[0] - a[0]) * d / L, a[1] + (b[1] - a[1]) * d / L))
            d += step
        carry = L - (d - step)
    if out[-1] != P[-1]:
        out.append(P[-1])
    return out


def tiles_for(pts, pad):
    xs, zs = [p[0] for p in pts], [p[1] for p in pts]
    la0, lo0 = R.to_ll(max(xs) + pad, max(zs) + pad)   # 南西
    la1, lo1 = R.to_ll(min(xs) - pad, min(zs) - pad)   # 北東
    return R.bbox_tiles((min(la0, la1), min(lo0, lo1), max(la0, la1), max(lo0, lo1)))


def read_layers(tiles, names):
    """タイルの指定の層から {名前: [(型, [[(x, z), ...]...], props), ...]} (ローカル座標)"""
    R.CACHE.mkdir(parents=True, exist_ok=True)
    R.load_gsi(tiles=tiles)   # タイルを取ってキャッシュに置く
    out = {n: [] for n in names}
    for tx, ty in sorted(tiles):
        p = R.CACHE / f"16_{tx}_{ty}.pbf"
        raw = p.read_bytes() if p.exists() else b""
        L = decode(raw) if raw else {}
        for n in names:
            lay = L.get(n)
            if not lay:
                continue
            ext = lay["extent"]
            for f in lay["features"]:
                rings = [[R.to_local(*to_latlon(tx + a / ext, ty + b / ext, 16)) for a, b in g] for g in f["geom"] if g]
                if rings:
                    out[n].append((f["type"], rings, f["props"]))
    return out


def main():
    ap = argparse.ArgumentParser(description="ランドマークの工程 0 の調査")
    ap.add_argument("name")
    ap.add_argument("--lat", type=float)
    ap.add_argument("--lon", type=float)
    ap.add_argument("--station", help="最寄り駅の緯度,経度")
    ap.add_argument("--route", help="道筋 'lat,lon;lat,lon;...' (無ければ設定の route、それも無ければ駅 → ランドマークの直線)")
    ap.add_argument("--r", type=float)
    ap.add_argument("--w", type=float)
    ap.add_argument("--json")
    a = ap.parse_args()

    cfg = json.loads(CFG.read_text())
    lm = next((m for m in cfg.get("landmarks", []) if m["name"] == a.name or m["look"] == a.name), None)
    lat = a.lat if a.lat is not None else (lm or {}).get("lat")
    lon = a.lon if a.lon is not None else (lm or {}).get("lon")
    if lat is None or lon is None:
        raise SystemExit("設定に無い名前は --lat --lon を渡す")
    r = a.r or (lm or {}).get("detail_r", 150.0)
    w = a.w or (lm or {}).get("route_w", 40.0)
    L = R.to_local(lat, lon)
    route_ll = None
    if a.route:
        route_ll = [tuple(float(v) for v in s.split(",")) for s in a.route.split(";")]
    elif lm and lm.get("route"):
        route_ll = [tuple(q) for q in lm["route"]]
    S = None
    if a.station:
        S = R.to_local(*(float(v) for v in a.station.split(",")))
    if route_ll:
        route = [R.to_local(*q) for q in route_ll]
    elif S:
        route = [S, L]
    else:
        route = [L]
    res = {"name": a.name, "lat": lat, "lon": lon, "local": [round(L[0], 1), round(L[1], 1)], "r": r, "w": w}
    pts = route + [L] + ([S] if S else [])
    tiles = tiles_for(pts, max(r, w) + 100)
    if len(tiles) > 150:
        raise SystemExit(f"範囲が広すぎる (タイル {len(tiles)} 枚)。--route か --station を見直す")
    lay = read_layers(tiles, ["RailCL", "RailTrCL", "RdCL", "WA", "BldA"])
    print(f"# {a.name}: lat {lat:.6f} lon {lon:.6f} -> x {L[0]:.0f}, z {L[1]:.0f} (タイル {len(tiles)} 枚)")

    # --- 線路・駅 ---
    rail = [seg for t, rings, _ in lay["RailCL"] + lay["RailTrCL"] if t == 2 for g in rings for seg in zip(g, g[1:])]

    def rail_dist(p):
        return min((seg_dist(p[0], p[1], *s[0], *s[1]) for s in rail), default=None)

    dl = rail_dist(L)
    res["rail_dist_landmark"] = None if dl is None else round(dl)
    msg = f"ランドマークから線路 (鉄道中心線・軌道) まで {dl:.0f} m ({'BAND 350 m の内' if dl <= R.BAND else 'BAND の外 → 工程 2 で帯が要る'})" if dl is not None else "線路がタイルに無い (範囲に鉄道なし)"
    print("線路:", msg)
    if S:
        res["station_local"] = [round(S[0]), round(S[1])]
        d = math.hypot(L[0] - S[0], L[1] - S[1])
        res["station_to_landmark"] = {"dx": round(L[0] - S[0]), "dz": round(L[1] - S[1]), "dist": round(d)}
        print(f"駅 -> ランドマーク: 東 {L[0] - S[0]:+.0f} m・南 {L[1] - S[1]:+.0f} m (直線 {d:.0f} m)。駅から線路まで {rail_dist(S):.0f} m" if rail else f"駅 -> ランドマーク: 直線 {d:.0f} m")

    # --- 道筋の断面 ---
    P = resample(route) if len(route) > 1 else route
    hs = [R.dem(x, z) for x, z in P]
    missing = 0   # 水の上以外で標高タイルに値が無い点 (後で数える)
    prof = {"len": round(sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(P, P[1:]))), "points": len(P), "no_dem": missing}
    water = [pt for pt in lay["WA"] if pt[0] == 3]
    in_water = []
    for (x, z) in P:
        inw = False
        for _, rings, _p in water:
            if R.pip(x, z, rings[0]) and not any(R.pip(x, z, h) for h in rings[1:]):
                inw = True
                break
        in_water.append(inw)
    # 標高 (水の上は海面の高さ)。水の上は岸との差を見るので別に持つ
    missing = sum(1 for (x, z), iw in zip(P, in_water) if hs[P.index((x, z))] is None and not iw)
    prof['no_dem'] = missing
    hv = [R.dem0(x, z) for x, z in P]
    if len(P) > 1:
        up = sum(max(0.0, b - a) for a, b in zip(hv, hv[1:]))
        sl = [abs(b - a) / STEP for k, (a, b) in enumerate(zip(hv, hv[1:])) if not (in_water[k] or in_water[k + 1])]   # 水の縁の窓は溝として別に数える
        sl = sl or [0.0]
        mx = max(sl)
        prof.update({"min": round(min(hv), 1), "max": round(max(hv), 1), "ascent": round(up, 1), "max_slope": round(mx, 3), "steep_windows": sum(1 for v in sl if v > STEEP)})
        # 10 m の窓の勾配のうち水の上・水の縁のものは谷 (溝) として別に数える
        trough = 0.0
        for k in range(1, len(P) - 1):
            if in_water[k]:
                shore = [hv[j] for j in (k - 3, k + 3) if 0 <= j < len(P) and not in_water[j]]
                if shore:
                    trough = max(trough, max(shore) - hv[k])
        prof["water_trough_m"] = round(trough, 1)
    res["profile"] = prof
    print(f"道筋の断面: 長さ {prof['len']} m・標高 {prof.get('min')}〜{prof.get('max')} m・上りの合計 {prof.get('ascent')} m・勾配の最大 {prof.get('max_slope', 0) * 100:.0f} % ({STEP:.0f} m 窓)・急な窓 (25 % 超) {prof.get('steep_windows')} 個" + (f"・標高タイルに値の無い点 {missing} (海の上など)" if missing else ""))
    # --- 水 ---
    runs, cur = [], 0
    for v in in_water + [False]:
        if v:
            cur += 1
        elif cur:
            runs.append(cur * STEP)
            cur = 0
    wa_in = 0
    for _, rings, _p in water:
        xs = [q[0] for q in rings[0]]
        zs = [q[1] for q in rings[0]]
        if max(xs) >= L[0] - r and min(xs) <= L[0] + r and max(zs) >= L[1] - r and min(zs) <= L[1] + r:
            wa_in += 1
    res["water"] = {"crossings": len(runs), "cross_len_m": round(sum(runs)), "trough_m": prof.get("water_trough_m"), "wa_polys_near_landmark": wa_in}
    print(f"水: 道筋が水域を横切る所 {len(runs)} か所 (計 {sum(runs):.0f} m)・水域と岸の標高差の最大 {prof.get('water_trough_m', 0):.1f} m (数 m 以上なら #121 の溝 → 水の工程 (works.md の「水辺」))・ランドマークの周り {r:.0f} m に水域 {wa_in} 個")
    # --- 道路 ---
    roads = [seg for t, rings, _ in lay["RdCL"] if t == 2 for g in rings for seg in zip(g, g[1:])]
    off, run, longest = 0, 0, 0
    for k, (x, z) in enumerate(P):
        d = min((seg_dist(x, z, *s[0], *s[1]) for s in roads), default=1e9)
        if d > OFF_ROAD:
            off += 1
            run += 1
            longest = max(longest, run)
        else:
            run = 0
    res["road"] = {"off_road_pct": round(100 * off / max(1, len(P))), "longest_off_road_m": round(longest * STEP)}
    print(f"道路: 道筋の {res['road']['off_road_pct']} % が道路中心線から {OFF_ROAD:.0f} m 以上はずれる (最長 {longest * STEP:.0f} m。階段・参道・橋・私道の目安)")
    # --- 範囲 ---
    nb = 0
    for _, rings, _p in lay["BldA"]:
        cx = sum(q[0] for q in rings[0]) / len(rings[0])
        cz = sum(q[1] for q in rings[0]) / len(rings[0])
        if math.hypot(cx - L[0], cz - L[1]) <= r or any(seg_dist(cx, cz, *a_, *b_) <= w for a_, b_ in zip(route, route[1:])):
            nb += 1
    hz = [R.dem0(L[0] + dx, L[1] + dz) for dx in (-r, 0, r) for dz in (-r, 0, r)]
    inkana = KANAGAWA[0] <= lat <= KANAGAWA[2] and KANAGAWA[1] <= lon <= KANAGAWA[3]
    res["range"] = {"buildings_gsi": nb, "ground_min": round(min(hz), 1), "ground_max": round(max(hz), 1), "pointcloud_kanagawa": inkana}
    print(f"範囲 (周り {r:.0f} m + 道筋の両側 {w:.0f} m): 国土地理院の建物の輪郭 {nb} 棟・ランドマークの周りの標高 {min(hz):.0f}〜{max(hz):.0f} m・点群 {'あり (神奈川県の目安)' if inkana else 'たぶん無し (県外。航空写真は国土地理院 seamlessphoto)'}")
    # --- 目安 ---
    flags = []
    if prof.get("water_trough_m", 0) >= 3 or runs:
        flags.append("水: 水辺の項 (#176)")
    if prof.get("max_slope", 0) > STEEP or prof.get("ascent", 0) > 15 or longest * STEP >= 30:
        flags.append("高低差: 高低差の項 (#177) (勾配・上り・道路をはずれる区間)")
    flags.append("人と車: 人と車の項 (#178) (道筋に道路・歩道があるとき)")
    if missing > 0.3 * len(P):
        flags.append(f"標高タイルに値の無い点が {missing}/{len(P)} → 取れていないなら『やめる条件』 (海・川の上は値が無いのが普通)")
    res["flags"] = flags
    print("仕組みが要る項目の目安:")
    for f in flags:
        print("  -", f)
    if a.json:
        pathlib.Path(a.json).write_text(json.dumps(res, ensure_ascii=False, indent=1))
        print(f"-> {a.json}")


if __name__ == "__main__":
    main()
