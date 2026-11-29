"""作り込みの範囲の建物 (地図の外) の壁の色を、Mapillary の路上写真から読む。地図の中の tools/mapillary_walls.py の仕組みをそのまま使う
(写真の位置・向きから壁の点の写る所を計算 → 隠れを除いて色を読む → 明るさを外壁らしい範囲へ。写真そのものは貼らない・git に入れない)。

使い方 (rail_ext.py を 1 回通した後。壁の色は結果を data/detail_walls_<名前>.json に置き、rail_ext.py が読む):
  python tools/detail_walls.py fetch <名前>    写真の情報を集め、使う写真を選んで縮小画像を取り、色を読んで data/detail_walls_<名前>.json に書く
  (--refresh で写真の情報を取り直す。点群・航空写真は tools/detail_data.py のもの)
入力: data/raw/ext/<名前>/walls_input.json (rail_ext.py が書く: 作り込みの建物と、隠れの判定に使う箱・木)
出力 (git に入れる): data/detail_walls_<名前>.json = {"source", "colors": {建物の id: [色, 中心 x, 中心 z]}}
  建物の id は rail_ext.py が並び順で付ける (d0, d1, ...)。中心が 1 m 以上ずれていたら rail_ext.py は使わない (建物の並びが変わったとき)。
出典: Mapillary (CC BY-SA 4.0)。
"""
import json
import pathlib
import sys
import types

import numpy as np

import config as C
import mapillary_walls as MW

ROOT = pathlib.Path(__file__).resolve().parent.parent


def out_path(look):
    return ROOT / "data" / f"detail_walls_{look}.json"


def main(look, refresh=False):
    import rail_ext as RE
    raw = ROOT / "data" / "raw" / "ext" / look
    inp = json.loads((raw / "walls_input.json").read_text(encoding="utf-8"))
    blds = inp["buildings"]
    for b in blds:
        b.pop("color", None)   # 前の結果は使わない (mapillary_walls.targets は色の付いた建物を飛ばす)
    # 範囲 = 建物の外接矩形 + 60 m (写真はそのまわりのものも使う)
    xs = [p[0] for b in blds for p in b["outer"]]
    zs = [p[1] for b in blds for p in b["outer"]]
    MW.C = types.SimpleNamespace(ORIGIN_LAT=C.ORIGIN_LAT, ORIGIN_LON=C.ORIGIN_LON,
                                 BOUNDS={"minX": min(xs) - 60, "maxX": max(xs) + 60, "minZ": min(zs) - 60, "maxZ": max(zs) + 60})
    mly = raw / "mly"
    MW.RAW, MW.META, MW.PLAN, MW.THUMBS = mly, mly / "meta.json", mly / "plan.json", mly / "thumb"
    # 木 (隠れの判定): props.json の木 [x, z, y, 大きさ] の形に直す。大きさは枝の広がり (railext の木の葉 2.6 m ÷ 1.7 m)
    PR = mly / "trees.json"
    mly.mkdir(parents=True, exist_ok=True)
    PR.write_text(json.dumps({"trees": [[t[0], t[2], t[1], t[3] * 1.5] for t in inp["trees"]]}))
    MW.PROPS = PR

    Hv = np.vectorize(lambda x, z: RE.dem0(float(x), float(z)), otypes=[float])
    if refresh or not MW.META.exists():
        MW.fetch_meta()
    cams = MW.load_cams(Hv)

    class Surf:   # 点群の表面 (範囲の DSM)。mapillary_walls.Surface と同じ使い方
        def __init__(self):
            m = json.loads((raw / "lidar_dsm.json").read_text(encoding="utf-8"))
            self.res, self.x0, self.z0, self.nx, self.nz = m["res"], m["minX"], m["minZ"], m["nx"], m["nz"]
            a = np.fromfile(raw / "lidar_dsm.bin", dtype="<i2").reshape(self.nz, self.nx).astype(np.float32)
            a[a == m["nodata"]] = np.nan
            self.y = a / 100 - RE.REF

        def __call__(self, x, z):
            i = np.clip(((np.asarray(x) - self.x0) / self.res).astype(int), 0, self.nx - 1)
            j = np.clip(((np.asarray(z) - self.z0) / self.res).astype(int), 0, self.nz - 1)
            return self.y[j, i]
    MW.Surface = Surf
    MW.DSM_BIN = raw / "lidar_dsm.bin"
    MW.load_terrain = lambda: Hv

    city = {"buildings": blds + [dict(b, look=1) for b in inp["boxes"]]}
    plan = MW.make_plan(city, cams)
    MW.PLAN.write_text(json.dumps(plan))
    print(f"plan: 写真が付いた建物 {len(plan)}")
    MW.download(plan, cams)
    MW.apply(city)
    byid = {b["id"]: b for b in blds if not b.get("part")}
    colors = {}
    for bid, b in byid.items():
        if b.get("color") and b.get("mly"):
            cx = sum(p[0] for p in b["outer"]) / len(b["outer"])
            cz = sum(p[1] for p in b["outer"]) / len(b["outer"])
            colors[bid] = [b["color"], round(cx, 1), round(cz, 1)]
    out_path(look).write_text(json.dumps({"source": "Mapillary (CC BY-SA 4.0)", "colors": colors}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"壁の色: {len(colors)} / {len(byid)} 棟 -> {out_path(look)}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 2 or a[0] != "fetch":
        raise SystemExit(__doc__)
    main(a[1], "--refresh" in a)
