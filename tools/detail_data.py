"""ランドマークの作り込み用に、範囲だけ点群の高さ格子 (DSM) と航空写真の色の格子を作る (神奈川県)。

使い方: python tools/detail_data.py --bbox 南,西,北,東 --out data/raw/ext/<名前>/   (Pillow・numpy が要る)
        python tools/detail_data.py --landmark 大船観音     (設定 data/rail_ext_config.json の landmarks から範囲と置き場を決める。範囲 = detail_bbox [南,西,北,東]。無ければ作り込みの範囲 + 20 m)
出力:   <out>/lidar_dsm.bin・.json (fetch_lidar.py と同じ形)、<out>/ortho_rgb.bin・.json (fetch_ortho.py と同じ形)
        lidar_shape.DSM(bin, meta)・Ortho(bin, meta) でそのまま読める。図郭の zip は data/raw/lidar・ortho に控える (地図の中と共用)。
座標: ローカル座標 (x = 東, z = 南) との変換は、地図の範囲ではなく**この範囲のまわり**で最小二乗に取り直す (遠いと縮みが出るため)。
写真はゲームには貼らない (色を数値で読むだけ)。
"""
import argparse
import array
import json
import pathlib
import sys
import zipfile

import fetch_lidar as FL
import fetch_ortho as FO
from config import ORIGIN_LAT, ORIGIN_LON, _M_LAT, _M_LON
from PIL import Image

NODATA = FL.NODATA


def local_fit(bbox, step=60.0):
    """範囲のまわりで 平面直角 (E, N) → ローカル (x, z) のアフィン変換を最小二乗で取る。戻り値 (6 つの係数, 最大誤差 m)"""
    s, w, n, e = bbox
    pts = []
    la = s
    while la <= n + 1e-9:
        lo = w
        while lo <= e + 1e-9:
            E, N = FL.latlon_to_plane(la, lo)
            pts.append((E, N, (lo - ORIGIN_LON) * _M_LON, (ORIGIN_LAT - la) * _M_LAT))
            lo += step / _M_LON
        la += step / _M_LAT
    e0, n0 = pts[0][0], pts[0][1]
    rows = [(E - e0, N - n0, 1.0) for E, N, _, _ in pts]
    ata = [[sum(r[i] * r[j] for r in rows) for j in range(3)] for i in range(3)]
    out = []
    for k in (2, 3):
        a, b, c = FL.solve3(ata, [sum(r[i] * p[k] for r, p in zip(rows, pts)) for i in range(3)])
        out += [a, b, c - a * e0 - b * n0]
    err = max(max(abs(out[0] * E + out[1] * N + out[2] - x), abs(out[3] * E + out[4] * N + out[5] - z)) for E, N, x, z in pts)
    return out, err


def grid_for(bbox, margin):
    s, w, n, e = bbox
    x0, z0 = (w - ORIGIN_LON) * _M_LON - margin, (ORIGIN_LAT - n) * _M_LAT - margin
    x1, z1 = (e - ORIGIN_LON) * _M_LON + margin, (ORIGIN_LAT - s) * _M_LAT + margin
    res = FL.RES
    return int((x1 - x0) / res) + 1, int((z1 - z0) / res) + 1, x0, z0


def make_dsm(bbox, out, T, nx, nz, gx0, gz0):
    grid = {"nx": nx, "nz": nz, "minX": gx0, "minZ": gz0,
            "single": array.array("h", [NODATA]) * (nx * nz), "last": array.array("h", [NODATA]) * (nx * nz)}
    FL.CACHE.mkdir(parents=True, exist_ok=True)
    meshes = []
    s, w, n, e = bbox
    old = FL.BBOX
    FL.BBOX = bbox
    try:
        meshes = FL.mesh_list()
    finally:
        FL.BBOX = old
    print(f"点群の図郭 {len(meshes)} 個: {' '.join(m for m, _ in meshes)}")
    for name, url in meshes:
        z = FL.CACHE / f"{name}.zip"
        FL.download(url, z)
        with zipfile.ZipFile(z) as zf:
            las = next(i for i in zf.namelist() if i.lower().endswith(".las"))
            with zf.open(las) as f:
                npts, used = FL.rasterize(f, grid, T)
        print(f"  {name}: 点 {npts:,} 個 (範囲内 {used:,})")
    single, last = grid["single"], grid["last"]
    filled = 0
    for k in range(nx * nz):
        if single[k] == NODATA:
            single[k] = last[k]
        if single[k] != NODATA:
            filled += 1
    if sys.byteorder != "little":
        single.byteswap()
    (out / "lidar_dsm.bin").write_bytes(single.tobytes())
    (out / "lidar_dsm.json").write_text(json.dumps({"source": "神奈川県 令和3年度 3次元点群データ (CC BY 4.0)", "res": FL.RES, "minX": gx0, "minZ": gz0,
                                                    "nx": nx, "nz": nz, "unit": "cm", "nodata": NODATA}, ensure_ascii=False), encoding="utf-8")
    print(f"DSM {nx}x{nz}: データのあるマス {100 * filled / (nx * nz):.1f}%")


def make_ortho(bbox, out, T, nx, nz, gx0, gz0):
    a, b, c, d, e, f = T
    det = a * e - b * d
    ia, ib, id_, ie = e / det, -b / det, -d / det, a / det
    ic, if_ = -(ia * c + ib * f), -(id_ * c + ie * f)
    FO.CACHE.mkdir(parents=True, exist_ok=True)
    old = FL.BBOX
    FL.BBOX = bbox
    try:
        meshes = FL.mesh_list(FO.INDEX_URL)
    finally:
        FL.BBOX = old
    print(f"航空写真の図郭 {len(meshes)} 個: {' '.join(m for m, _ in meshes)}")
    canvas = Image.new("RGB", (nx, nz))
    RES = FL.RES
    for name, url in meshes:
        zp = FO.CACHE / f"{name}.zip"
        FL.download(url, zp)
        with zipfile.ZipFile(zp) as zf:
            jpg = next(i for i in zf.namelist() if i.lower().endswith((".jpg", ".jpeg")))
            jgw = next(i for i in zf.namelist() if i.lower().endswith((".jgw", ".jpgw", ".wld")))
            A, D, B, E, C, F = (float(v) for v in zf.read(jgw).split()[:6])
            with zf.open(jpg) as fh:
                im = Image.open(fh)
                im.load()
        im = im.convert("RGB")
        kx = (ia * RES / A, ib * RES / A, (ia * gx0 + ib * gz0 + ic - C) / A + 0.5)
        ky = (id_ * RES / E, ie * RES / E, (id_ * gx0 + ie * gz0 + if_ - F) / E + 0.5)
        part = im.transform((nx, nz), Image.AFFINE, kx + ky, resample=Image.BILINEAR)
        mask = Image.new("L", im.size, 255).transform((nx, nz), Image.AFFINE, kx + ky, resample=Image.NEAREST)
        canvas.paste(part, (0, 0), mask)
    (out / "ortho_rgb.bin").write_bytes(canvas.tobytes())
    (out / "ortho_rgb.json").write_text(json.dumps({"res": RES, "minX": gx0, "minZ": gz0, "nx": nx, "nz": nz, "unit": "RGB (0,0,0 = データ無し)"}), encoding="utf-8")
    print(f"航空写真 {nx}x{nz}")


def in_kanagawa(bbox):
    """範囲の中心が神奈川県の点群の配布範囲か (県の北端は約 35.67°N。東京は外)。外なら点群は無く、航空写真は国土地理院のタイルから読む"""
    s, w, n, e = bbox
    return (s + n) / 2 < 35.67 and 139.0 < (w + e) / 2 < 139.8 and not (35.60 < (s + n) / 2 and (w + e) / 2 > 139.65)


GSI_PHOTO = "https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg"
PHOTO_Z = 18


def make_empty_dsm(out, nx, nz, gx0, gz0, why):
    """点群が無い所 (神奈川県の外): データ無しだけの格子を置く (屋根は箱のまま、木は航空写真の色から推定する)"""
    (out / "lidar_dsm.bin").write_bytes(array.array("h", [NODATA]) * (nx * nz))
    (out / "lidar_dsm.json").write_text(json.dumps({"source": why, "res": FL.RES, "minX": gx0, "minZ": gz0, "nx": nx, "nz": nz, "unit": "cm", "nodata": NODATA}, ensure_ascii=False), encoding="utf-8")
    print(f"点群なし ({why}): 空の DSM {nx}x{nz}")


def make_ortho_gsi(out, nx, nz, gx0, gz0):
    """国土地理院 seamlessphoto (z18) のタイルから、DSM と同じ格子 (FL.RES m) の色の格子を作る。写真は貼らず、色を数値で読むだけ"""
    import math
    import urllib.request
    import numpy as np
    from rail_ext import to_ll
    cache = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "gsi_photo"
    cache.mkdir(parents=True, exist_ok=True)
    RES = FL.RES
    xs = gx0 + (np.arange(nx) + 0.5) * RES
    zs = gz0 + (np.arange(nz) + 0.5) * RES
    X, Z = np.meshgrid(xs, zs)
    lat = ORIGIN_LAT - Z / _M_LAT
    lon = ORIGIN_LON + X / _M_LON
    n = 2 ** PHOTO_Z
    px = (lon + 180.0) / 360.0 * n * 256
    py = (1 - np.log(np.tan(np.radians(lat)) + 1 / np.cos(np.radians(lat))) / math.pi) / 2 * n * 256
    canvas = np.zeros((nz, nx, 3), np.uint8)
    for tx in range(int(px.min() // 256), int(px.max() // 256) + 1):
        for ty in range(int(py.min() // 256), int(py.max() // 256) + 1):
            f = cache / f"{PHOTO_Z}_{tx}_{ty}.jpg"
            if not f.exists():
                for k in range(4):
                    try:
                        req = urllib.request.Request(GSI_PHOTO.format(z=PHOTO_Z, x=tx, y=ty))
                        f.write_bytes(urllib.request.urlopen(req, timeout=60).read())
                        break
                    except Exception as ex:   # noqa: BLE001
                        if k == 3:
                            print(f"  タイル {tx},{ty} が取れない ({ex})")
            if not f.exists():
                continue
            im = np.asarray(Image.open(f).convert("RGB"))
            m = (px >= tx * 256) & (px < tx * 256 + 256) & (py >= ty * 256) & (py < ty * 256 + 256)
            canvas[m] = im[(py[m] - ty * 256).astype(int), (px[m] - tx * 256).astype(int)]
    canvas[(canvas == 0).all(axis=2)] = 1   # (0,0,0) はデータ無しの印なので、真っ黒は 1 に
    covered = (px.min(), px.max())
    (out / "ortho_rgb.bin").write_bytes(canvas.tobytes())
    (out / "ortho_rgb.json").write_text(json.dumps({"res": RES, "minX": gx0, "minZ": gz0, "nx": nx, "nz": nz, "unit": "RGB (0,0,0 = データ無し)", "source": "国土地理院 seamlessphoto z18 (色を数値で読むだけ)"}), encoding="utf-8")
    print(f"航空写真 (国土地理院 z18) {nx}x{nz}")


def lidar_indexed(bbox):
    """神奈川県の箱の中でも、点群の索引 (県の配布元) に無い所がある (小田原。索引のタイルが 403)。取れなければ県外と同じ扱い (空の DSM と国土地理院の写真)"""
    old = FL.BBOX
    FL.BBOX = bbox
    try:
        return bool(FL.mesh_list())
    except Exception as ex:   # noqa: BLE001  (HTTP 403 など)
        print(f"点群の索引が取れない ({ex}) → 点群なしで作る")
        return False
    finally:
        FL.BBOX = old


def landmark_args(name):
    """設定の landmarks[name] → (bbox 文字列, 置き場)。detail_bbox があればそれ、無ければ作り込みの範囲 (周り detail_r・道筋の両側 route_w) + 20 m"""
    root = pathlib.Path(__file__).resolve().parent.parent
    lm = next(m for m in json.loads((root / "data" / "rail_ext_config.json").read_text(encoding="utf-8"))["landmarks"] if name in (m["name"], m["look"]))
    if "detail_bbox" in lm:
        bb = lm["detail_bbox"]
    else:
        r, w = lm.get("detail_r", 150.0), lm.get("route_w", 40.0)
        pts = [(lm["lat"], lm["lon"])] + [tuple(q) for q in lm.get("route", [])]
        pad = max(r, w) + 20.0
        bb = [min(p[0] for p in pts) - pad / _M_LAT, min(p[1] for p in pts) - pad / _M_LON, max(p[0] for p in pts) + pad / _M_LAT, max(p[1] for p in pts) + pad / _M_LON]
    return ",".join(str(round(v, 6)) for v in bb), str(root / "data" / "raw" / "ext" / lm["look"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bbox", help="南,西,北,東 (緯度経度)")
    ap.add_argument("--out")
    ap.add_argument("--landmark", help="設定の landmarks の名前 (範囲と --out を設定から決める)")
    ap.add_argument("--margin", type=float, default=20.0)
    ap.add_argument("--only", choices=("dsm", "ortho"))
    a = ap.parse_args()
    if a.landmark:
        a.bbox, a.out = landmark_args(a.landmark)
    if not a.bbox or not a.out:
        ap.error("--bbox と --out (または --landmark) が要る")
    bbox = tuple(float(v) for v in a.bbox.split(","))
    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    T, err = local_fit(bbox)
    print(f"座標変換の最大誤差 {err:.2f} m")
    nx, nz, gx0, gz0 = grid_for(bbox, a.margin)
    kana = in_kanagawa(bbox) and lidar_indexed(bbox)
    if a.only != "ortho":
        if kana:
            make_dsm(bbox, out, T, nx, nz, gx0, gz0)
        else:
            make_empty_dsm(out, nx, nz, gx0, gz0, "点群なし (神奈川県の外)")
    if a.only != "dsm":
        if kana:
            make_ortho(bbox, out, T, nx, nz, gx0, gz0)
        else:
            make_ortho_gsi(out, nx, nz, gx0, gz0)


if __name__ == "__main__":
    main()
