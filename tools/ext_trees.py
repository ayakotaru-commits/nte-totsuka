"""線路の延長部分の木を、実測・地図データから作る (地図の外。rail_ext.py が data/ext_trees.json を読む)。
  神奈川県・東京都区部 (高架の区間) = 点群の実測 (位置・高さ・種類・幅)。千葉県 = OpenStreetMap (位置は実物。高さ・種類・幅は乱数)。
  それ以外 (東京の地下区間・多摩・埼玉・静岡など) は何も作らない (rail_ext.py が決まりで散らす)。

使い方: python tools/ext_trees.py                   線路から BAND (m) 以内にかかる図郭を全部 (取得 → 木の抽出。図郭ごとに控える。再開できる)
        python tools/ext_trees.py --mesh 09MD4143    図郭を 1 つだけ (確認用)
        python tools/ext_trees.py --osm-only        千葉県側 (OSM) だけ
        python tools/ext_trees.py --merge            控えた図郭の結果から data/ext_trees.json だけ作り直す
        python tools/ext_trees.py --undo             data/ext_trees.json を消す (rail_ext.py は決まりで散らす昔の木に戻る)
入力:   public/data/rail_ext/index.json (道筋)、神奈川県 令和3年度 3次元点群 (CC BY 4.0。zip 約 90 MB × 約 65 図郭)、
        東京都デジタルツイン 区部点群 令和6年度 (CC BY。zip 約 115 MB × 約 86 図郭)、千葉県は OpenStreetMap の API (ODbL。1 km 角ごと)
出力:   data/ext_trees.json = {"meshes": [{name, rect [x0, z0, x1, z1]}], "trees": [[x, z, 高さ m, 種類, 幅 x100], ...]}
        (data/raw/ext_trees/<図郭>.json に図郭ごとの結果、data/raw/ext_trees/osm/ に OSM の 1 km 角ごとの結果。点群の zip は取り終えたら捨てる)
        "meshes" の矩形の中は、rail_ext.py が決まりで木を散らさない (実測・OSM のある範囲)

読み方 (点群は未分類。1 m の升目にして読む):
  升目ごとに 最高点・最低点・「反射が複数ある点の数」を取る (木の葉は光が何度も反射する。屋根・地面は 1 回)。
  地面 = まわり 4 m の最低点。高さ = 最高点 − 地面。
  木の升目 = 高さ 2.5 m 以上で、(1 升目の広がりの中に) 複数反射がある所。屋根・車・看板は 1 回しか反射しないので外れる。
  木 = 木の升目の高さ (3×3 の平均) の極大。高い順に 3.2 m より近いものを間引く。
  種類・幅 = tools/tree_traits.py と同じ読み方 (樹冠の半径と円すい度)。色は点群からは読めない (rail_ext.py の側で乱数)。
写真は貼らない・読まない (木の位置・形は点群だけ)。

OSM (千葉県側。点群が無い): natural=tree の点 = そのまま 1 本。natural=tree_row の線 = 7 m おきに。
  natural=wood / landuse=forest / natural=scrub の面 = 約 45 m² に 1 本、公園・庭・墓地・緑地 (leisure=park など) = 約 400 m² に 1 本 (点が別にあるので少なめ)。
  高さ・種類・幅は点から読めないので、位置から決めた乱数 (決まりで散らす木と同じ扱い)。重なる木は NMS (3.2 m) で間引く (実際の点が優先)。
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
SRC_MAX_H = {"tokyo": 25.0}   # 点群の出どころごとの、木の高さの上限 (m)。区部は高層ビルの縁・ガラス面が木と読まれるので、これより高い「木」は捨てる (神奈川県は従来どおり)
NOISE = (7, 18)       # LAS の分類: 低い・高いノイズ
SHRUB_H, SLENDER_W, CONIFER_POINT, CONIFER_W = 3.2, 0.20, 0.62, 0.30   # tree_traits.py と同じ


# 点群・OSM を使う範囲 (緯度経度)。道筋の点がこの中にある所だけ作る
TOKYO_LIDAR_URL = "https://gic-tokyo.s3.ap-northeast-1.amazonaws.com/2024/dig/Vectortile/23ku/lp/{z}/{x}/{y}.pbf"
TOKYO_LIDAR_Z = 14
TOKYO_ELEVATED = (35.60, 35.67, 139.81, 139.875)   # 区部の高架区間 (京葉線の潮見より東 〜 旧江戸川)。地下区間 (東京〜潮見) と山手線・東西線は作らない
CHIBA = (35.55, 35.72, 139.865, 140.0)             # 千葉県 (OSM)。区部の点群のある所は点群が優先


def in_kanagawa_ll(la, lo):
    return la < 35.67 and not (35.60 < la and lo > 139.65)


def in_tokyo_ll(la, lo):
    return TOKYO_ELEVATED[0] <= la <= TOKYO_ELEVATED[1] and TOKYO_ELEVATED[2] <= lo <= TOKYO_ELEVATED[3]


def in_chiba_ll(la, lo):
    return CHIBA[0] <= la <= CHIBA[1] and CHIBA[2] <= lo <= CHIBA[3]


def route_points(pred):
    """道筋の点 [(緯度, 経度)] (pred(緯度, 経度) が真の所だけ)"""
    d = json.loads(INDEX.read_text(encoding="utf-8"))
    out = []
    for r in d["routes"]:
        for p in r["p"][::3]:
            la, lo = ORIGIN_LAT - p[2] / _M_LAT, ORIGIN_LON + p[0] / _M_LON
            if pred(la, lo):
                out.append((la, lo))
    return out


def needed_meshes(pts, index_url=None, z=None):
    """線路の BAND m 以内にかかる図郭 → {名前: (南, 北, 西, 東, URL)}。index_url・z は点群の索引 (既定は神奈川県)"""
    index_url, z = index_url or FL.INDEX_URL, z or FL.INDEX_Z
    k = 2 ** z

    def txy(lat, lon):
        return int((lon + 180) / 360 * k), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k)

    feats = {}
    for x, y in sorted({txy(*p) for p in pts}):
        try:
            data = urllib.request.urlopen(urllib.request.Request(index_url.format(z=z, x=x, y=y), headers=FL.UA), timeout=60).read()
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


def process(name, info, keep=False, src="kanagawa"):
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
    for attempt in range(3):   # 取得が途中で壊れた zip は捨てて取り直す
        FL.download(url, zp)
        try:
            with zipfile.ZipFile(zp) as zf:
                las = next(i for i in zf.namelist() if i.lower().endswith(".las"))
                with zf.open(las) as f:
                    zmax, zmin, multi = read_las(f, T, nx, nz, gx0, gz0)
            break
        except zipfile.BadZipFile:
            zp.unlink(missing_ok=True)
            if attempt == 2:
                raise
    trees = extract(zmax, zmin, multi)
    rows = []
    for ci, cj, top, kind, wr in trees:
        x, z = gx0 + (ci + 0.5) * RES, gz0 + (cj + 0.5) * RES
        if x0 <= x < x1 and z0 <= z < z1:
            rows.append([round(x, 1), round(z, 1), top, kind, wr])
    rows = [t for t in rows if t[2] <= SRC_MAX_H.get(src, 1e9)]
    res = {"name": name, "src": src, "rect": [round(x0, 1), round(z0, 1), round(x1, 1), round(z1, 1)], "fit_err": round(err, 2),
           "cells": int((zmax > -1e8).sum()), "trees": rows}
    RAW.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, separators=(",", ":")), encoding="utf-8")
    if not keep:
        zp.unlink(missing_ok=True)
    return res


# ---- OpenStreetMap (千葉県側) ----
OSM_API = "https://www.openstreetmap.org/api/0.6/map?bbox={w:.4f},{s:.4f},{e:.4f},{n:.4f}"
OSM_TILE = 0.01                      # 1 回に取る範囲 (度。約 1 km 角)
AREA_DENSITY = {"wood": 45.0, "scrub": 30.0, "park": 400.0}   # 面の中に 1 本置く広さ (m²)
WOOD_TAGS = {("natural", "wood"), ("landuse", "forest"), ("natural", "scrub")}
PARK_TAGS = {("leisure", "park"), ("leisure", "garden"), ("landuse", "cemetery"), ("landuse", "village_green"), ("landuse", "recreation_ground"), ("leisure", "nature_reserve")}
ROW_SPACING = 7.0
OSM_RAW = RAW / "osm"


def osm_tiles(pts):
    """道筋の点の BAND m 以内にかかる OSM の取得範囲 → [(南, 西)] (OSM_TILE 度の升目)"""
    ds, do = BAND / _M_LAT, BAND / _M_LON
    tiles = set()
    for la, lo in pts:
        for i in range(math.floor((la - ds) / OSM_TILE), math.floor((la + ds) / OSM_TILE) + 1):
            for j in range(math.floor((lo - do) / OSM_TILE), math.floor((lo + do) / OSM_TILE) + 1):
                tiles.add((i, j))
    return sorted(tiles)


def fetch_osm(w, s, e, n, depth=0):
    """OSM の API で範囲の XML を取る。ノードが多すぎる (400) ときは 4 分割して足す。Element の列を返す"""
    import time
    import xml.etree.ElementTree as ET
    url = OSM_API.format(w=w, s=s, e=e, n=n)
    for attempt in range(5):
        try:
            data = urllib.request.urlopen(urllib.request.Request(url, headers=FL.UA), timeout=180).read()
            return [ET.fromstring(data)]
        except urllib.error.HTTPError as ex:
            if ex.code == 400 and depth < 3:
                mw, ms = (w + e) / 2, (s + n) / 2
                out = []
                for (a, b, c, d) in ((w, s, mw, ms), (mw, s, e, ms), (w, ms, mw, n), (mw, ms, e, n)):
                    out += fetch_osm(a, b, c, d, depth + 1)
                return out
            if ex.code in (429, 502, 503, 504):
                time.sleep(20 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(10 * (attempt + 1))
    raise SystemExit(f"OSM が取れません: {url}")


def parse_osm(roots):
    """OSM の XML → 木の点 [(緯度, 経度)]・並木の線 [[(緯度, 経度)]]・面 [(種類, [外周の輪], [穴の輪])] (座標は緯度経度)"""
    nodes, ways, rels = {}, {}, {}
    pts = {}
    for root in roots:
        for el in root:
            if el.tag == "node":
                nid = el.get("id")
                la, lo = float(el.get("lat")), float(el.get("lon"))
                nodes[nid] = (la, lo)
                if any(t.get("k") == "natural" and t.get("v") == "tree" for t in el.findall("tag")):
                    pts[nid] = (la, lo)
            elif el.tag == "way":
                ways[el.get("id")] = ([nd.get("ref") for nd in el.findall("nd")], {t.get("k"): t.get("v") for t in el.findall("tag")})
            elif el.tag == "relation":
                rels[el.get("id")] = ([(m.get("ref"), m.get("role")) for m in el.findall("member") if m.get("type") == "way"], {t.get("k"): t.get("v") for t in el.findall("tag")})

    def kind_of(tags):
        for k, v in tags.items():
            if (k, v) == ("natural", "scrub"):
                return "scrub"
            if (k, v) in WOOD_TAGS:
                return "wood"
        for k, v in tags.items():
            if (k, v) in PARK_TAGS:
                return "park"
        return None

    rows, areas = [], []
    used = set()
    for wid, (refs, tags) in ways.items():
        ll = [nodes[r] for r in refs if r in nodes]
        if tags.get("natural") == "tree_row" and len(ll) >= 2:
            rows.append(ll)
        k = kind_of(tags)
        if k and len(ll) >= 4 and refs[0] == refs[-1] and tags.get("type") != "multipolygon":
            areas.append((k, ll, []))
    for rid, (mem, tags) in rels.items():
        k = kind_of(tags)
        if not k or tags.get("type") != "multipolygon":
            continue
        outers, inners = _stitch([ways[r][0] for r, role in mem if role != "inner" and r in ways], nodes), _stitch([ways[r][0] for r, role in mem if role == "inner" and r in ways], nodes)
        for o in outers:
            areas.append((k, o, [h for h in inners]))
    return list(pts.values()), rows, areas


def _stitch(seqs, nodes):
    """way の node の並びをつないで閉じた輪にする (閉じられないものは捨てる) → [[(緯度, 経度)]]"""
    seqs = [list(q) for q in seqs if len(q) >= 2]
    rings = []
    while seqs:
        cur = seqs.pop()
        grown = True
        while cur[0] != cur[-1] and grown:
            grown = False
            for i, q in enumerate(seqs):
                if q[0] == cur[-1]:
                    cur += q[1:]
                elif q[-1] == cur[-1]:
                    cur += q[::-1][1:]
                elif q[-1] == cur[0]:
                    cur = q[:-1] + cur
                elif q[0] == cur[0]:
                    cur = q[::-1][:-1] + cur
                else:
                    continue
                seqs.pop(i)
                grown = True
                break
        if cur[0] == cur[-1] and len(cur) >= 4 and all(r in nodes for r in cur):
            rings.append([nodes[r] for r in cur])
    return rings


def _hash(x, z):
    return (int(x * 73856093) ^ int(z * 19349663)) & 0xFFFF


def _attrs(x, z, kind):
    """OSM の木の高さ・種類・幅 (位置から決めた乱数。決まりで散らす木と同じ扱い)"""
    h = _hash(x, z)
    u, v = (h % 97) / 97, (h % 53) / 53
    if kind == "scrub":
        return 3.0 + 1.0 * u, 3, 100
    if kind == "wood" and v > 0.88:
        return round(8 + 6 * u, 1), 1, int(80 + 30 * v)
    return round(5.5 + 6.5 * u, 1), 0, int(85 + 45 * v)


def local_xz(la, lo):
    return (lo - ORIGIN_LON) * _M_LON, (ORIGIN_LAT - la) * _M_LAT


def osm_trees(pts, rows, areas):
    """OSM の点・並木・面 → 木 [[x, z, 高さ, 種類, 幅 x100]] (ローカル座標。重なりは NMS で、点 → 並木 → 面の順に残す)"""
    cand = []
    for la, lo in pts:
        x, z = local_xz(la, lo)
        cand.append((x, z, "tree"))
    for line in rows:
        xz = [local_xz(*p) for p in line]
        carry = 0.0
        for (ax, az), (bx, bz) in zip(xz, xz[1:]):
            L = math.hypot(bx - ax, bz - az)
            d = carry
            while d < L:
                t = d / L if L else 0
                cand.append((ax + (bx - ax) * t, az + (bz - az) * t, "tree"))
                d += ROW_SPACING
            carry = d - L
    for kind, outer, holes in areas:
        o = [local_xz(*p) for p in outer]
        hs = [[local_xz(*p) for p in h] for h in holes]
        xs, zs = [q[0] for q in o], [q[1] for q in o]
        step = math.sqrt(AREA_DENSITY[kind])
        nx0, nz0 = math.floor(min(xs) / step), math.floor(min(zs) / step)
        for i in range(nx0, math.floor(max(xs) / step) + 1):
            for j in range(nz0, math.floor(max(zs) / step) + 1):
                h = _hash(i * 7919, j * 104729)
                x = (i + 0.15 + 0.7 * (h % 97) / 97) * step
                z = (j + 0.15 + 0.7 * (h % 89) / 89) * step
                if pip(x, z, o) and not any(pip(x, z, hh) for hh in hs):
                    cand.append((x, z, kind))
    out, taken = [], {}
    for x, z, kind in cand:
        key = (int(x // 4), int(z // 4))
        if any((x - qx) ** 2 + (z - qz) ** 2 < NMS ** 2 for a in (-1, 0, 1) for b in (-1, 0, 1) for qx, qz in taken.get((key[0] + a, key[1] + b), ())):
            continue
        taken.setdefault(key, []).append((x, z))
        h, k, w = _attrs(x, z, kind)
        out.append([round(x, 1), round(z, 1), round(h, 1), k, w])
    return out


def pip(x, z, ring):
    ins = False
    for i in range(len(ring)):
        (xi, zi), (xj, zj) = ring[i], ring[i - 1]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            ins = not ins
    return ins


def process_osm(tile):
    """OSM の 1 升目 (南, 西 の番号) → OSM_RAW/<番号>.json = {"rect": [x0, z0, x1, z1], "trees": [...]}"""
    i, j = tile
    out = OSM_RAW / f"{i}_{j}.json"
    if out.exists():
        return json.loads(out.read_text(encoding="utf-8"))
    s, w = i * OSM_TILE, j * OSM_TILE
    n, e = s + OSM_TILE, w + OSM_TILE
    roots = fetch_osm(round(w, 4), round(s, 4), round(e, 4), round(n, 4))
    pts, rows, areas = parse_osm(roots)
    x0, z0 = local_xz(n, w)
    x1, z1 = local_xz(s, e)
    allt = osm_trees(pts, rows, areas)
    res = {"name": f"osm_{i}_{j}", "rect": [round(x0, 1), round(z0, 1), round(x1, 1), round(z1, 1)],
           "counts": {"点": len(pts), "並木": len(rows), "面": len(areas)}, "trees": [t for t in allt if x0 <= t[0] < x1 and z0 <= t[1] < z1]}
    OSM_RAW.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, separators=(",", ":")), encoding="utf-8")
    return res


def merge():
    meshes, trees, seen = [], [], {}

    def add(t):   # 隣の図郭との境で重なった木を 1.6 m 以内で 1 本に
        k = (int(t[0] // 2), int(t[1] // 2))
        if any((t[0] - q[0]) ** 2 + (t[1] - q[1]) ** 2 < 1.6 ** 2 for a in (-1, 0, 1) for b in (-1, 0, 1) for q in seen.get((k[0] + a, k[1] + b), ())):
            return
        seen.setdefault(k, []).append(t)
        trees.append(t)

    for f in sorted(RAW.glob("*.json")):
        r = json.loads(f.read_text(encoding="utf-8"))
        meshes.append({"name": r["name"], "rect": r["rect"]})
        for t in r["trees"]:
            add(t)
    lidar_rects = [m["rect"] for m in meshes]
    n_lidar, n_osm = len(trees), 0
    for f in sorted(OSM_RAW.glob("*.json")) if OSM_RAW.exists() else []:
        r = json.loads(f.read_text(encoding="utf-8"))
        meshes.append({"name": r["name"], "rect": r["rect"]})
        for t in r["trees"]:
            if not any(q[0] <= t[0] < q[2] and q[1] <= t[1] < q[3] for q in lidar_rects):   # 点群のある所は点群が優先
                add(t)
    n_osm = len(trees) - n_lidar
    kinds = np.bincount([t[3] for t in trees], minlength=4) if trees else [0] * 4
    OUT.write_text(json.dumps({"source": "tools/ext_trees.py (神奈川県 令和3年度 3次元点群 CC BY 4.0・東京都デジタルツイン実現プロジェクト 区部点群 令和6年度 CC BY から読んだ木 = 位置・高さ・種類・幅。千葉県側は OpenStreetMap contributors (ODbL) の木・林・並木から = 位置だけ実物、高さ・種類・幅は乱数)",
                               "meshes": meshes, "trees": trees}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"書き出し: {OUT} (範囲 {len(meshes)}、木 {len(trees)} 本 = 点群 {n_lidar}・OSM {n_osm} / 広葉樹 {kinds[0]}・針葉樹 {kinds[1]}・細い木 {kinds[2]}・低木 {kinds[3]})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mesh")
    ap.add_argument("--merge", action="store_true")
    ap.add_argument("--osm-only", action="store_true", help="OSM (千葉県側) だけ")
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
    need = needed_meshes(route_points(in_kanagawa_ll))
    tokyo = needed_meshes(route_points(in_tokyo_ll), TOKYO_LIDAR_URL, TOKYO_LIDAR_Z)
    need.update(tokyo)
    tiles = osm_tiles(route_points(in_chiba_ll))
    print(f"図郭 {len(need)} 個 (点群)、OSM {len(tiles)} 升目")
    for k, (name, info) in enumerate(sorted(need.items())):
        if a.mesh and name != a.mesh:
            continue
        if a.osm_only:
            break
        r = process(name, info, a.keep, "tokyo" if name in tokyo else "kanagawa")
        print(f"[{k + 1}/{len(need)}] {name}: 木 {len(r['trees'])} 本 (升目 {r['cells']:,}、座標のずれ {r['fit_err']} m)", flush=True)
    for k, t in enumerate(tiles):
        if a.mesh and not a.osm_only:
            break
        r = process_osm(t)
        print(f"[OSM {k + 1}/{len(tiles)}] {r['name']}: 木 {len(r['trees'])} 本 (点 {r['counts']['点']}・並木 {r['counts']['並木']}・面 {r['counts']['面']})", flush=True)
    merge()


if __name__ == "__main__":
    main()
