"""作り込みの範囲 (地図の外) の道沿いの小物。地図の中と同じ規則 (build_props.build_street_props) を、
道路中心線 (国土地理院。幅つき) にかける: 電柱・電線・街灯・横断歩道・停止線と「止まれ」・ガードパイプ・自販機・カーブミラー。

rail_ext.py から呼ぶ。道は [幅, x, z, x, z, ...] なので、幅から道の種類 (kind) を決める (推定):
  13 m 以上 = secondary、8〜13 m = tertiary、5.5〜8 m = unclassified、それ未満 = residential。
  5.5 m 以上は detail_walks が両側に歩道 (WALK_W) を作るので sw = 歩道の幅 (電柱は歩道の外側に立つ)。
信号機は作らない: 地図の中は OSM の「信号」の点 (city.json の pois) から置いており、OSM はこの環境から取れない。
マンホール・側溝は出さない (重さのわりに見えない)。
出力: {poles, wires, paint, tomare, guardRails, vending, mirrors, cols}。cols = 当たり判定 {circle, box, line} (build_props.Colliders と同じ形)。
"""
import math

import build_props as BP

KEEP = ("poles", "wires", "paint", "tomare", "guardRails", "vending", "mirrors")


def kind_of(w):
    return "secondary" if w >= 13 else "tertiary" if w >= 8 else "unclassified" if w >= 5.5 else "residential"


def build(roads, buildings, zones, H, in_zone, walk_w=2.0, walk_min=5.5, gaps=()):
    """roads = [[幅, x, z, ...]]、buildings = [{id, outer, holes, y, h, minH}] (範囲の外も含めてよい)、
    zones = 作り込みの範囲、in_zone(zone, x, z) → 範囲の中か、H(x, z) = 地面の高さ。
    gaps = [(x, z, r)] この半径の中を通るガードパイプ (と当たり判定) は作らない (駅の出口の前など、道筋が道路の外から車道へ出る所。小田原駅東口で止められた)"""
    city_roads = []
    for n, rd in enumerate(roads):
        w = rd[0]
        pts = [[rd[k], rd[k + 1]] for k in range(1, len(rd) - 1, 2)]
        if len(pts) < 2:
            continue
        city_roads.append({"kind": kind_of(w), "w": w, "pts": pts, "sw": walk_w if w >= walk_min else 0, "id": n})
    world = BP.World(buildings)
    col = BP.Colliders()
    big = 1e7
    def ok(x, z):
        return any(in_zone(zn, x, z) for zn in zones)

    p = BP.build_street_props({"roads": city_roads, "sites": []}, world, H, 0.0, 0.0, big, col, mirror_ok=ok)   # カーブミラーの上限 150 は範囲の中だけで数える (#145)

    def in_gap(pts):
        return any(math.hypot(x - gx, z - gz) < gr for x, z in pts for gx, gz, gr in gaps)

    out = {
        "poles": [q for q in p["poles"] if ok(q["x"], q["z"])],
        "wires": [q for q in p["wires"] if ok(q[0], q[2]) or ok(q[3], q[5])],
        "paint": [q for q in p["paint"] if ok(q[0], q[1])],
        "tomare": [q for q in p["tomare"] if ok(q[0], q[1])],
        "guardRails": [g for g in p["guardRails"] if all(ok(q[0], q[1]) for q in g[:1]) and not (gaps and in_gap([(q[0], q[1]) for q in g]))],
        "vending": [q for q in p["vending"] if ok(q["x"], q["z"])],
        "mirrors": [q for q in p["mirrors"] if ok(q["x"], q["z"])],
    }
    cols = {"circle": [c for c in col.circle if ok(c[0], c[1])], "box": [c for c in col.box if ok(c[0], c[1])],
            "line": [c for c in col.line if ok(c[2], c[3]) and not (gaps and in_gap([(c[k], c[k + 1]) for k in range(2, len(c) - 2, 3)]))]}
    out["cols"] = cols
    return out
