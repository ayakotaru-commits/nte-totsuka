"""線路の延長部分 (神奈川県の側) の木を、点群の実測から作る (地図の外。rail_ext.py が data/ext_trees.json を読む)。

使い方: python tools/ext_trees.py                   線路から BAND (m) 以内にかかる図郭を全部 (取得 → 木の抽出。図郭ごとに控える。再開できる)
        python tools/ext_trees.py --mesh 09MD4143    図郭を 1 つだけ (確認用)
        python tools/ext_trees.py --merge            控えた図郭の結果から data/ext_trees.json だけ作り直す
        python tools/ext_trees.py --undo             data/ext_trees.json を消す (rail_ext.py は決まりで散らす昔の木に戻る)
入力:   public/data/rail_ext/index.json (道筋)、神奈川県 令和3年度 3次元点群 (CC BY 4.0。zip 約 90 MB × 約 65 図郭。数分〜数十分)
出力:   data/ext_trees.json = {"meshes": [{name, rect [x0, z0, x1, z1]}], "trees": [[x, z, 高さ m, 種類, 幅 x100], ...]}
        (data/raw/ext_trees/<図郭>.json に図郭ごとの結果。点群の zip は取り終えたら捨てる)

読み方 (点群は未分類。1 m の升目にして読む):
  升目ごとに 最高点・最低点・「反射が複数ある点の数」を取る (木の葉は光が何度も反射する。屋根・地面は 1 回)。
  地面 = まわり 4 m の最低点。高さ = 最高点 − 地面。
  木の升目 = 高さ 2.5 m 以上で、(1 升目の広がりの中に) 複数反射がある所。屋根・車・看板は 1 回しか反射しないので外れる。
  木 = 木の升目の高さ (3×3 の平均) の極大。高い順に 3.2 m より近いものを間引く。
  種類・幅 = tools/tree_traits.py と同じ読み方 (樹冠の半径と円すい度)。色は点群からは読めない (rail_ext.py の側で乱数)。
写真は貼らない・読まない (木の位置・形は点群だけ)。
"""
import argparse
import gzip
import json
import math
import pathlib
import struct
import sys
import urllib.error
import urllib.request
import zipfile

import numpy as np

import fetch_lidar as FL
import mvt
from config import ORIGIN_LAT, ORIGIN_LON, _M_LAT, _M_LON
from detail_data import local_fit

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = ROOT / "public" / "data" / "rail_ext" / "index.json"
RAW = ROOT / "data" / "raw" / "ext_trees"
OUT = ROOT / "data" / "ext_trees.json"
BAND = 400.0          # 線路からこの距離 (m) 以内にかかる図郭を取る (rail_ext.py の BAND 350 m に余裕)
RES = 1.0             # 升目 (m)
MIN_H = 2.5           # これ以上高く、複数反射のある升目 = 木
TREE_MIN = 3.0        # 木の高さ (3×3 の平均) がこれ未満は木にしない
NMS = 3.2             # 木どうしの最短の間隔 (m)
GROUND_R = 4          # 地面 = この半径 (升目) の最低点
NOISE = (7, 18)       # LAS の分類: 低い・高いノイズ
SHRUB_H, SLENDER_W, CONIFER_POINT, CONIFER_W = 3.2, 0.20, 0.62, 0.30   # tree_traits.py と同じ


def in_kanagawa_ll(la, lo):
    return la < 35.67 and not (35.60 < la and lo > 139.65)


def route_points():
    """道筋の点 [(緯度, 経度)] (神奈川県の側だけ)"""
    d = json.loads(INDEX.read_text(encoding="utf-8"))
    out = []
    for r in d["routes"]:
        for p in r["p"][::3]:
            la, lo = ORIGIN_LAT - p[2] / _M_LAT, ORIGIN_LON + p[0] / _M_LON
            if in_kanagawa_ll(la, lo):
                out.append((la, lo))
    return out


def needed_meshes(pts):
    """線路の BAND m 以内にかかる図郭 → {名前: (南, 北, 西, 東, URL)}"""
    k = 2 ** FL.INDEX_Z

    def txy(lat, lon):
        return int((lon + 180) / 360 * k), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k)

    feats = {}
    for x, y in sorted({txy(*p) for p in pts}):
        try:
            data = urllib.request.urlopen(urllib.request.Request(FL.INDEX_URL.format(z=FL.INDEX_Z, x=x, y=y), headers=FL.UA), timeout=60).read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):   # 点群の無いタイル (東京・海)
                continue
            raise
        if data[:2] == b"\x1f\x8b":
            data = gzip.decompress(data)
        for layer in mvt.decode(data).values():
            ext = layer["extent"]
            for f in layer["features"]:
                lons = [(x + px / ext) / k * 360 - 180 for px, _ in f["geom"][0]]
                lats = [math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + py / ext) / k)))) for _, py in f["geom"][0]]
                feats[f["props"]["MESH_NO"]] = (min(lats), max(lats), min(lons), max(lons), f["props"]["URL"])
    ds, do = BAND / _M_LAT, BAND / _M_LON
    return {n: v for n, v in feats.items() if any(v[0] - ds <= la <= v[1] + ds and v[2] - do <= lo <= v[3] + do for la, lo in pts)}


def read_las(f, T, nx, nz, gx0, gz0):
    """LAS → 1 m の升目ごとの (最高点 m, 最低点 m, 複数反射の点の数)。座標は T (平面直角 → ローカル) で升目に入れる"""
    h = f.read(227)
    if h[:4] != b"LASF":
        raise SystemExit("LAS ではありません")
    offset, = struct.unpack_from("<I", h, 96)
    fmt, reclen, npts = struct.unpack_from("<BHI", h, 104)
    sx, sy, sz, ox, oy, oz = struct.unpack_from("<6d", h, 131)
    if fmt > 5 or reclen < 20:
        raise SystemExit(f"未対応の LAS 点形式 {fmt}")
    f.read(offset - 227)
    a, b, c, d, e, ff = T
    inv = 1 / RES
    kxx, kxy, kx0 = a * sx * inv, b * sy * inv, (a * ox + b * oy + c - gx0) * inv
    kzx, kzy, kz0 = d * sx * inv, e * sy * inv, (d * ox + e * oy + ff - gz0) * inv
    zmax = np.full(nx * nz, -1e9, np.float32)
    zmin = np.full(nx * nz, 1e9, np.float32)
    multi = np.zeros(nx * nz, np.uint16)
    dt = np.dtype({"names": ["X", "Y", "Z", "fl", "cl"], "formats": ["<i4", "<i4", "<i4", "u1", "u1"], "offsets": [0, 4, 8, 14, 15], "itemsize": reclen})
    left = npts
    while left > 0:
        n = min(left, 2_000_000)
        buf = f.read(n * reclen)
        n = len(buf) // reclen
        if n == 0:
            break
        left -= n
        rec = np.frombuffer(buf, dtype=dt, count=n)
        i = np.floor(rec["X"] * kxx + rec["Y"] * kxy + kx0).astype(np.int64)
        j = np.floor(rec["X"] * kzx + rec["Y"] * kzy + kz0).astype(np.int64)
        ok = (i >= 0) & (i < nx) & (j >= 0) & (j < nz) & ~np.isin(rec["cl"] & 31, NOISE)
        idx = (j * nx + i)[ok]
        z = (rec["Z"][ok] * sz + oz).astype(np.float32)
        nr = (rec["fl"][ok] >> 3) & 7
        np.maximum.at(zmax, idx, z)
        np.minimum.at(zmin, idx, z)
        np.add.at(multi, idx[nr > 1], 1)
    sh = (nz, nx)
    return zmax.reshape(sh), zmin.reshape(sh), multi.reshape(sh)


def _shift_stack(a, r, fn, fill):
    """a を (2r+1)^2 通りにずらして fn で重ねる (最小・最大・合計)。端は fill"""
    nz, nx = a.shape
    p = np.pad(a, r, constant_values=fill)
    out = None
    for dj in range(2 * r + 1):
        for di in range(2 * r + 1):
            s = p[dj:dj + nz, di:di + nx]
            out = s.copy() if out is None else fn(out, s)
    return out


def extract(zmax, zmin, multi):
    """升目の格子 → 木 [[ci, cj, 高さ, 種類, 幅 x100], ...] (升目の番号)"""
    has = zmax > -1e8
    zmin_f = np.where(has, zmin, np.float32(1e9))
    ground = _shift_stack(zmin_f, GROUND_R, np.minimum, np.float32(1e9))
    H = np.where(has & (ground < 1e8), zmax - ground, 0).astype(np.float32)
    H = np.clip(H, 0, 60)
    veg = _shift_stack((multi > 0).astype(np.uint8), 1, np.maximum, 0).astype(bool)   # 複数反射のある升目とその隣
    canopy = (H >= MIN_H) & veg
    solid = (H >= MIN_H) & ~veg                    # 建物・車・看板など (樹形を読むとき、輪から外す)
    hc = np.where(canopy, H, 0).astype(np.float32)
    blob = _shift_stack(canopy.astype(np.uint8), 2, np.add, 0)                          # 5×5 の中の木の升目の数 (電線・柱を外す)
    hs = _shift_stack(hc, 1, np.add, np.float32(0)) / 9
    mx = _shift_stack(hs, 2, np.maximum, np.float32(0))
    cand = np.argwhere((hs >= TREE_MIN) & (hs >= mx) & (blob >= 8))
    order = np.argsort(-hs[cand[:, 0], cand[:, 1]], kind="stable")
    taken, trees = {}, []
    for jj, ii in cand[order]:
        near = [q for a in (-1, 0, 1) for b in (-1, 0, 1) for q in taken.get(((ii) // 4 + a, (jj) // 4 + b), ())]
        if any((ii - qi) ** 2 + (jj - qj) ** 2 < NMS ** 2 for qi, qj in near):
            continue
        taken.setdefault((ii // 4, jj // 4), []).append((ii, jj))
        top0, rings = profile(H, solid, int(ii), int(jj), int(min(5, max(3, 0.45 * H[jj, ii]))))
        top = max(top0, float(H[max(0, jj - 1):jj + 2, max(0, ii - 1):ii + 2].max()))
        rc, point = read_shape(top, rings)
        kind, w = classify(top, rc, point)
        trees.append([int(ii), int(jj), round(top, 1), kind, int(round(100 * float(np.clip(w / 0.35, 0.6, 1.5))))])
    return trees


# ---- 樹形 (tree_traits.py と同じ読み方) ----
def profile(hgt, solid, ci, cj, R):
    nz, nx = hgt.shape
    j0, j1, i0, i1 = max(0, cj - R - 1), min(nz, cj + R + 2), max(0, ci - R - 1), min(nx, ci + R + 2)
    sub, bsub = hgt[j0:j1, i0:i1], solid[j0:j1, i0:i1]
    ys, xs = np.mgrid[j0:j1, i0:i1]
    d = np.hypot(xs - ci, ys - cj)
    near = (d <= 1.5) & ~bsub
    top = float(np.max(sub[near])) if near.any() else float(hgt[cj, ci])
    rings = []
    for k in range(R + 1):
        sel = (d >= k - 0.5) & (d < k + 0.5) & ~bsub
        rings.append(float(sub[sel].mean()) if sel.any() else None)
    return top, rings


def read_shape(top, rings):
    rc = 0.0
    for k, v in enumerate(rings):
        if v is None or v < 0.4 * top:
            break
        rc = k + 0.5
    rc = max(rc, 1.0)
    half = min(len(rings) - 1, max(1, int(round(rc / 2))))
    v = rings[half] if rings[half] is not None else rings[0]
    return rc, ((v or 0) / top if top > 0 else 1.0)


def classify(top, rc, point):
    w = rc / max(top, 1.0)
    if top < SHRUB_H:
        return 3, w
    if w < SLENDER_W and 7.0 <= top <= 16.0:
        return 2, w
    if point < CONIFER_POINT and w < CONIFER_W and 5.0 <= top <= 25.0:
        return 1, w
    return 0, w


def process(name, info, keep=False):
    """図郭 1 つ: 取得 → 木 → RAW/<名前>.json"""
    out = RAW / f"{name}.json"
    if out.exists():
        return json.loads(out.read_text(encoding="utf-8"))
    s, n, w, e, url = info
    bbox = (s, w, n, e)
    T, err = local_fit(bbox)
    x0, z0 = (w - ORIGIN_LON) * _M_LON, (ORIGIN_LAT - n) * _M_LAT
    x1, z1 = (e - ORIGIN_LON) * _M_LON, (ORIGIN_LAT - s) * _M_LAT
    m = 10.0   # 図郭の縁の外に少し取る (縁の木の樹形・地面のため。木は図郭の中だけ採る)
    gx0, gz0 = x0 - m, z0 - m
    nx, nz = int((x1 - x0 + 2 * m) / RES) + 1, int((z1 - z0 + 2 * m) / RES) + 1
    zp = FL.CACHE / f"{name}.zip"
    FL.CACHE.mkdir(parents=True, exist_ok=True)
    FL.download(url, zp)
    with zipfile.ZipFile(zp) as zf:
        las = next(i for i in zf.namelist() if i.lower().endswith(".las"))
        with zf.open(las) as f:
            zmax, zmin, multi = read_las(f, T, nx, nz, gx0, gz0)
    trees = extract(zmax, zmin, multi)
    rows = []
    for ci, cj, top, kind, wr in trees:
        x, z = gx0 + (ci + 0.5) * RES, gz0 + (cj + 0.5) * RES
        if x0 <= x < x1 and z0 <= z < z1:
            rows.append([round(x, 1), round(z, 1), top, kind, wr])
    res = {"name": name, "rect": [round(x0, 1), round(z0, 1), round(x1, 1), round(z1, 1)], "fit_err": round(err, 2),
           "cells": int((zmax > -1e8).sum()), "trees": rows}
    RAW.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, separators=(",", ":")), encoding="utf-8")
    if not keep:
        zp.unlink(missing_ok=True)
    return res


def merge():
    meshes, trees, seen = [], [], {}
    for f in sorted(RAW.glob("*.json")):
        r = json.loads(f.read_text(encoding="utf-8"))
        meshes.append({"name": r["name"], "rect": r["rect"]})
        for t in r["trees"]:   # 隣の図郭との境で重なった木を 1.6 m 以内で 1 本に
            k = (int(t[0] // 2), int(t[1] // 2))
            if any((t[0] - q[0]) ** 2 + (t[1] - q[1]) ** 2 < 1.6 ** 2 for a in (-1, 0, 1) for b in (-1, 0, 1) for q in seen.get((k[0] + a, k[1] + b), ())):
                continue
            seen.setdefault(k, []).append(t)
            trees.append(t)
    kinds = np.bincount([t[3] for t in trees], minlength=4) if trees else [0] * 4
    OUT.write_text(json.dumps({"source": "tools/ext_trees.py (神奈川県 令和3年度 3次元点群 CC BY 4.0 から読んだ木。位置・高さ・種類・幅)", "meshes": meshes, "trees": trees},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"書き出し: {OUT} (図郭 {len(meshes)}、木 {len(trees)} 本 / 広葉樹 {kinds[0]}・針葉樹 {kinds[1]}・細い木 {kinds[2]}・低木 {kinds[3]})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mesh")
    ap.add_argument("--merge", action="store_true")
    ap.add_argument("--undo", action="store_true")
    ap.add_argument("--keep", action="store_true", help="点群の zip を捨てない")
    a = ap.parse_args()
    if a.undo:
        OUT.unlink(missing_ok=True)
        print("削除:", OUT)
        return
    if a.merge:
        merge()
        return
    need = needed_meshes(route_points())
    print(f"図郭 {len(need)} 個")
    for k, (name, info) in enumerate(sorted(need.items())):
        if a.mesh and name != a.mesh:
            continue
        r = process(name, info, a.keep)
        print(f"[{k + 1}/{len(need)}] {name}: 木 {len(r['trees'])} 本 (升目 {r['cells']:,}、座標のずれ {r['fit_err']} m)", flush=True)
    merge()


if __name__ == "__main__":
    main()
