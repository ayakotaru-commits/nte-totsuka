"""作り込みの範囲の建物 (地図の外。ランドマークの周りと道筋の両側) を、地図の中 (city.json) と同じ形に直す。

rail_ext.py から呼ぶ。入力は PLATEAU の箱 ([輪郭, 地面の高さ, 高さ, lift])。出力は city.json の建物と同じキー
(outer・holes・y・h・minH・roof・roofs・rc・floors・plain・style) の辞書の並び。区間ファイルの detail_buildings に入る。
屋根の形 = lidar_shape.shape_building (点群)、屋根の色 = lidar_shape.roof_color (航空写真)。点群の無い所は箱のまま (平らな屋根)。
壁の色 (Mapillary) は未対応 (#133 の続き)。
"""
import math

import lidar_shape as LS

KEEP = ("id", "part", "style", "y", "h", "minH", "outer", "holes", "roof", "roofs", "rc", "floors", "plain", "color")


def style_of(ring, h):
    """city.js の既定と同じ: 低くて小さければ家、でなければマンション (種類は壁の窓の形と材質に効く)"""
    return "house" if h < 9.5 and abs(LS.area2([tuple(p) for p in ring])) / 2 < 180 else "apartment"


def shape(buildings, dsm, ortho, ref):
    """buildings = [[輪郭, 地面の高さ y, 高さ h, lift], ...] → (建物の辞書の並び, 統計)"""
    out, st = [], {"in": len(buildings), "shaped": 0, "parts": 0, "pitched": 0, "flat": 0, "rc": 0, "nodsm": 0}
    for n, (ring, y, h, _lift) in enumerate(buildings):
        ring = [tuple(p) for p in ring]
        b = {"id": f"d{n}", "style": style_of(ring, h), "y": y, "h": h, "outer": [list(p) for p in ring]}
        b["floors"] = LS.default_floors(b["style"], h)
        try:
            new = LS.shape_building(b, dsm, ref)
        except Exception as ex:   # noqa: BLE001  1棟の失敗で全体を止めない
            print(f"  detail: {b['id']} skipped ({ex})")
            new = None
        if new is None:
            b.pop("lidar", None)
            new = []
            st["flat"] += 1
        else:
            st["shaped"] += 1
            st["parts"] += len(new)
        group = [b] + new
        kids = [k["outer"] for k in new if k.get("minH")]
        for g in group:
            top = g["h"]
            ch = [k["outer"] for k in new if k is not g and k.get("minH", 0) >= top - 0.05]
            rc = LS.roof_color(g, ortho, ch)
            if rc:
                g["rc"] = rc
                st["rc"] += 1
            if g.get("roof") or g.get("roofs"):
                st["pitched"] += 1
        for g in group:
            o = {k: g[k] for k in KEEP if k in g}
            if "part" not in o and g is not b:
                o["part"] = b["id"]
            out.append(o)
    return out, st
