"""作り込みの範囲の地面の種類と木 (地図の外)。点群の高さ (DSM) と航空写真の色を数値で読む (写真は貼らない)。

rail_ext.py から呼ぶ。
  cover(...)  → 2 m 升目の種類の文字列 (地図の中の cover.json と同じ種類: 0 = 元の色, 1 = 草, 2 = 舗装, 3 = 土, 4 = 木の下, 5 = 明るい舗装, 6 = 水 (濠・池。国土地理院の水域))
  trees(...)  → 点群の高さの極大から木の位置と大きさ [x, y, z, 大きさ]
地面の高さ (DEM) と点群の高さの差から、木 (3 m 以上高く、建物の輪郭の外) を決める。DEM と点群の高さの系統的なずれは、差の下位 20% で補正する。
"""
import math

import lidar_shape as LS

STEP = 2.0        # 種類の升目 (m)
TREE_MIN = 3.0    # 地面からこれ以上高い、建物でない点 = 木 (m)
TREE_NMS = 3.2    # 木どうしの最短の間隔 (m)
BASE_H = 6.8      # railext.js の木 (大きさ 1) の高さ (m)


def classify(c):
    """航空写真の色 (r, g, b) → 種類 (1 草・2 舗装・3 土・5 明るい舗装)"""
    r, g, b = c
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    # 大船の航空写真は色の幅が狭い (緑 − (赤 + 青) / 2 の 90% 点で 6.5)。草は「緑が赤と青の平均より 4.5 以上強い」所
    if g - (r + b) / 2 > 4.5 and lum < 190:
        return 1
    if r > g + 3 and r - b > 22:
        return 3
    if lum > 165 and max(c) - min(c) < 28:
        return 5
    return 2


def _near_roads(roads, x0, z0, nx, nz):
    """道の中心線から幅の半分 (+0.3 m) 以内の升目 → 集合"""
    out = set()
    for rd in roads:
        hw = rd[0] / 2 + 0.3
        pts = list(zip(rd[1::2], rd[2::2]))
        for (ax, az), (bx, bz) in zip(pts, pts[1:]):
            L = math.hypot(bx - ax, bz - az)
            n = max(1, int(L / (STEP * 0.5)))
            for t in range(n + 1):
                px, pz = ax + (bx - ax) * t / n, az + (bz - az) * t / n
                for i in range(int((px - hw - x0) // STEP), int((px + hw - x0) // STEP) + 1):
                    for j in range(int((pz - hw - z0) // STEP), int((pz + hw - z0) // STEP) + 1):
                        if 0 <= i < nx and 0 <= j < nz and math.hypot(x0 + (i + 0.5) * STEP - px, z0 + (j + 0.5) * STEP - pz) <= hw:
                            out.add((i, j))
    return out


def _bld_cells(rings, x0, z0, nx, nz, pad=0.0):
    out = set()
    for ring in rings:
        xs, zs = [p[0] for p in ring], [p[1] for p in ring]
        for i in range(max(0, int((min(xs) - pad - x0) // STEP)), min(nx, int((max(xs) + pad - x0) // STEP) + 1)):
            for j in range(max(0, int((min(zs) - pad - z0) // STEP)), min(nz, int((max(zs) + pad - z0) // STEP) + 1)):
                if (i, j) not in out and LS.point_in((x0 + (i + 0.5) * STEP, z0 + (j + 0.5) * STEP), ring):
                    out.add((i, j))
    return out


def _water_cells(water, x0, z0, nx, nz):
    """水域の多角形 [(外周, [穴])] → 升目の集合 (升目の中心が外周の中で、穴の外)"""
    out = set()
    for outer, holes in water or []:
        xs, zs = [p[0] for p in outer], [p[1] for p in outer]
        for i in range(max(0, int((min(xs) - x0) // STEP)), min(nx, int((max(xs) - x0) // STEP) + 1)):
            for j in range(max(0, int((min(zs) - z0) // STEP)), min(nz, int((max(zs) - z0) // STEP) + 1)):
                c = (x0 + (i + 0.5) * STEP, z0 + (j + 0.5) * STEP)
                if LS.point_in(c, outer) and not any(LS.point_in(c, h) for h in holes):
                    out.add((i, j))
    return out


def is_canopy(c):
    """航空写真の色が木の葉 (暗い緑) か。点群の無い所 (東京) の木の推定に使う。草 (明るい緑) と水面 (青みの灰緑) は除く"""
    r, g, b = c
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    return g - (r + b) / 2 > 4.5 and lum < 100


NOSDM_TREE_H = 9.0   # 点群が無いときの木の高さ (m。推定)


def run(box, dsm, ortho, dem, rings, roads, in_zone, ref=0.0, water=None):
    """box = (x0, z0, x1, z1) 範囲の外接矩形、rings = 建物の輪郭 (作り込みと箱の両方)、in_zone(x, z) = 作り込みの範囲の中か。
    戻り値 (cover = {x0, z0, step, nx, nz, s}, trees = [[x, y, z, 大きさ]], 統計)"""
    x0, z0, x1, z1 = box
    nx, nz = int((x1 - x0) / STEP) + 1, int((z1 - z0) / STEP) + 1
    bld = _bld_cells(rings, x0, z0, nx, nz)
    road = _near_roads(roads, x0, z0, nx, nz)
    wat = _water_cells(water, x0, z0, nx, nz)
    nodsm = dsm.a.count(dsm.nodata) == len(dsm.a)   # 点群が全く無い範囲 (東京)。神奈川県の中の欠けた所では使わない
    cells = {}
    diffs = []
    for j in range(nz):
        for i in range(nx):
            x, z = x0 + (i + 0.5) * STEP, z0 + (j + 0.5) * STEP
            if not in_zone(x, z):
                continue
            g, d = dem(x, z), dsm.get(x, z)
            d = None if d is None else d - ref   # 点群は標高、dem はローカルの高さ
            col = ortho.get(x, z)
            cells[(i, j)] = (g, d, col)
            if g is not None and d is not None and (i, j) not in bld:
                diffs.append(d - g)
    diffs.sort()
    bias = diffs[int(len(diffs) * 0.2)] if diffs else 0.0
    chars = []
    st = {"cells": len(cells), "bias": round(bias, 2), "tree_cells": 0, "n": [0] * 7}
    treecell = {}
    for j in range(nz):
        for i in range(nx):
            v = cells.get((i, j))
            if v is None:
                chars.append("0")
                continue
            g, d, col = v
            k = 0
            if (i, j) in bld:
                k = 0
            elif g is not None and d is not None and d - g - bias > TREE_MIN:
                k = 4
                treecell[(i, j)] = d - g - bias
                st["tree_cells"] += 1
            elif (i, j) in road:
                k = 2
            elif (i, j) in wat:
                k = 6
            elif nodsm and col and is_canopy(col):   # 点群が無い (東京): 暗い緑 = 木の葉と推定
                k = 4
                treecell[(i, j)] = NOSDM_TREE_H
                st["tree_cells"] += 1
            elif col:
                k = classify(col)
            st["n"][k] += 1
            chars.append(str(k))
    # 木: 高さの極大から、高い順に間引く
    cand = sorted(treecell.items(), key=lambda kv: -kv[1])
    trees, taken = [], {}
    for (i, j), h in cand:
        x, z = x0 + (i + 0.5) * STEP, z0 + (j + 0.5) * STEP
        near = [q for a in (-1, 0, 1) for b in (-1, 0, 1) for q in taken.get((i // 3 + a, j // 3 + b), ())]
        if any((x - tx) ** 2 + (z - tz) ** 2 < TREE_NMS ** 2 for tx, tz in near):
            continue
        taken.setdefault((i // 3, j // 3), []).append((x, z))
        y = dem(x, z)
        s = max(0.6, min(2.6, h / BASE_H))
        trees.append([round(x, 1), round(y or 0, 1), round(z, 1), round(s, 2)])
    cover = {"x0": x0, "z0": z0, "step": STEP, "nx": nx, "nz": nz, "s": "".join(chars)}
    st["trees"] = len(trees)
    return cover, trees, st
