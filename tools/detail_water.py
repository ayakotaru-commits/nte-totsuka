"""作り込みの範囲の水辺 (濠・池・川。小田原城の工程 2。#176)。rail_ext.py から呼ぶ。

国土地理院の水域 (WA) の輪郭を、水面メッシュ (public/src/detail/railext.js が detail/water.js の材質で描く) にする。
  - 水面の高さ y = 岸の高さ (輪郭の外側のすぐ外の標高の中央値) − SURF m。標高タイルの水域は岸と同じ高さに塗られていて、
    水を描くだけでは地面と同じ面に重なるので、水域の地形を掘る (basin)。
  - 掘る深さ: 岸から d m 内側で、水面 − (0.3 + 0.3 d) (最大 BED_MAX m)。地形の格子 (5 m) の点の高さだけを下げる。範囲の外は触らない。
  - 落ちない柵: 水域の輪郭に沿った線の当たり判定 (橋の近くは空ける。railext.js が橋の位置を見て切る)。
出力 detail_water = [{"y": 水面の高さ, "outer": [[x, z], ...], "holes": [[[x, z], ...]], "bank": 岸の高さ}]
"""
import math

SURF = 1.0       # 水面は岸より低い m
BED_MAX = 2.6    # 水面から川底・濠の底までの最大の深さ m
MIN_AREA = 200.0  # これより小さい水域 (m²) は飛ばす (池のかけら・水たまり)


def _area(ring):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))) / 2


def _inside(x, z, ring):
    c = False
    for (ax, az), (bx, bz) in zip(ring, ring[1:] + ring[:1]):
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
            c = not c
    return c


def _edge_dist(x, z, ring):
    best = 1e18
    for (ax, az), (bx, bz) in zip(ring, ring[1:] + ring[:1]):
        dx, dz = bx - ax, bz - az
        L2 = dx * dx + dz * dz
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / L2))
        best = min(best, math.hypot(x - (ax + t * dx), z - (az + t * dz)))
    return best


def make(polys, dem0, in_zone):
    """polys = water_polys の戻り値 [(外周, [穴])]、dem0(x, z) = 地面の高さ、in_zone(x, z) = 作り込みの範囲か。
    範囲に 1 点でも入る水域だけ。戻り値 [{y, bank, outer, holes}]"""
    out = []
    for outer, holes in polys:
        if len(outer) < 4 or _area(outer) < MIN_AREA:
            continue
        if not any(in_zone(x, z) for x, z in outer[::2]):
            continue
        # 岸の高さ: 外周の点を 3 m 外へ押し出した所の標高の中央値 (外側の向きは、面積の符号で決める)
        sgn = 1 if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(outer, outer[1:] + outer[:1])) > 0 else -1
        hs = []
        n = len(outer)
        for k in range(0, n, 2):
            px, pz = outer[k]
            ax, az = outer[k - 1]
            bx, bz = outer[(k + 1) % n]
            tx, tz = bx - ax, bz - az
            L = math.hypot(tx, tz) or 1.0
            ox, oz = sgn * tz / L, -sgn * tx / L   # 外向き
            if _inside(px + ox * 3, pz + oz * 3, outer):
                ox, oz = -ox, -oz
            hs.append(dem0(px + ox * 3.0, pz + oz * 3.0))
        hs.sort()
        bank = hs[len(hs) // 2]
        out.append({"y": round(bank - SURF, 2), "bank": round(bank, 2),
                    "outer": [[round(x, 1), round(z, 1)] for x, z in outer],
                    "holes": [[[round(x, 1), round(z, 1)] for x, z in h] for h in holes],
                    "bb": (min(p[0] for p in outer), min(p[1] for p in outer), max(p[0] for p in outer), max(p[1] for p in outer))})
    return out


def export(ws):
    """書き出す形 (bb を除く)"""
    return [{k: v for k, v in w.items() if k != "bb"} for w in ws]


def carve_height(x, z, h, ws):
    """地形の点 (x, z) の高さ h を、水域の中なら掘って返す。ws = make の戻り値。穴 (島) の中は掘らない"""
    for w in ws:
        o = w["outer"]
        b = w["bb"]
        if x < b[0] or x > b[2] or z < b[1] or z > b[3]:
            continue
        if not _inside(x, z, o) or any(_inside(x, z, hh) for hh in w["holes"]):
            continue
        d = min([_edge_dist(x, z, o)] + [_edge_dist(x, z, hh) for hh in w["holes"]])
        bed = w["y"] - min(BED_MAX, 0.3 + 0.3 * d)
        return min(h, bed)
    return h
