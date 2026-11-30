#!/usr/bin/env python3
"""橋・木の高さの数値検査 (public/data/rail_ext/ の区間ファイルを読むだけ。ブラウザ・データ取得は要らない)。
landmark-extension の工程 2・3 で、見た目を見る前に回す。1 つでも NG なら止まる (exit 1)。

  python tools/dev/bridgecheck.py                    (橋のある区間すべて)
  python tools/dev/bridgecheck.py c_-5_10 c_-5_11    (区間を選ぶ)

検査:
  1. 浮いた木: 木の根元の高さ (y) が、その場の地形 (細かい地形の格子) から 3 m 以上ずれる木が無い。(周り 3x3 升の範囲 ± 3 m)。y が 0 の木 (海面の 14 m 上) は海の上の取りこぼし
  2. 橋の路面の上の木: 橋の中心線から (半幅 + 1 m) 以内に木が無い
  3. 橋どうしの段差: 重なる (中心線の点どうしが 4 m 以内 (細い橋は半幅)) 2 本の橋の路面の高さの差が 0.8 m 以内 (岸の坂 (0.15 m/m) で 4 m ずれると 0.6 m ほど変わる)
  4. 橋と岸: 橋の端から最初に陸になる所で、路面と地形の高さのが、周りの地形の範囲 ± 1 m に入る (取り付けが段にならない)
  5. 橋の下の道路: 橋の中心線から 2.5 m 以内に、橋の路面より 2 m 以上低い所に貼られる道路の頂点が無い (橋の下に道が二重に描かれない)
"""
import glob
import json
import math
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
D = ROOT / "public" / "data" / "rail_ext"
ix = json.loads((D / "index.json").read_text(encoding="utf-8"))
T = ix["terrain"]
REF = json.loads((ROOT / "public" / "data" / "terrain.json").read_text())["ref"]


def terrain(rows):
    spans = {}
    for r in rows:
        spans.setdefault(r[0], []).append((r[1], r))

    def h(x, z):
        i, j = int((x - T["x0"]) // T["step"]), int((z - T["z0"]) // T["step"])
        for i0, r in spans.get(j, ()):
            if i0 <= i < i0 + len(r) - 2:
                return r[2 + i - i0] / 100
        return None
    def span(x, z):   # 周り 3x3 升の最小・最大 (5 m の升目の補間・斜面のずれを許す)
        v = [h(x + a * T["step"], z + b * T["step"]) for a in (-1, 0, 1) for b in (-1, 0, 1)]
        v = [q for q in v if q is not None]
        return (min(v), max(v)) if v else None
    h.span = span
    return h


def main(names):
    files = [D / f"{n}.json" for n in names] if names else sorted(pathlib.Path(p) for p in glob.glob(str(D / "c_*.json")))
    ng = {k: [] for k in range(1, 6)}
    n_br = n_tr = 0
    for f in files:
        d = json.loads(f.read_text(encoding="utf-8"))
        brs = d.get("detail_bridges", [])
        if not brs:
            continue
        h = terrain(d["fine"]["rows"])
        pts = [(p[0], p[1], p[2], b[0] / 2, bi) for bi, b in enumerate(brs) for p in b[1:]]
        n_br += len(brs)
        for x, z, y, *_ in [(t[0], t[2], t[1]) for t in d["trees"]]:
            n_tr += 1
            g = h.span(x, z)
            if y == 0 or (g is not None and not (g[0] - 3.0 <= y <= g[1] + 3.0)):
                ng[1].append((f.stem, round(x), round(z), y, g))
        for t in d["trees"]:
            for px, pz, py, hw, bi in pts:
                if math.hypot(px - t[0], pz - t[2]) < hw + 1.0:
                    ng[2].append((f.stem, round(t[0]), round(t[2]), t[1], round(py, 2)))
                    break
        for bi, b in enumerate(brs):
            P = b[1:]
            for order in (range(len(P)), range(len(P) - 1, -1, -1)):   # 両端から、最初に陸 (地形が海面 +1 m より上) になる所の高さと比べる (海の上の端は橋が先に出ているだけ)
                for k in order:
                    g = h(P[k][0], P[k][1])
                    if g is not None and g > -REF + 1.0:
                        lo, hi = h.span(P[k][0], P[k][1])   # 岸は 5 m の升目で斜めに切れるので、周りの升の範囲 ± 1 m に入ればよい
                        if not (lo - 1.0 <= P[k][2] <= hi + 1.0):
                            ng[4].append((f.stem, f"橋{bi}の岸", round(P[k][0]), round(P[k][1]), "路面", P[k][2], "地形", (lo, hi)))
                        break
            for bj in range(bi + 1, len(brs)):
                for p in P:
                    for q in brs[bj][1:]:
                        if math.hypot(p[0] - q[0], p[1] - q[1]) < min(b[0] / 2, brs[bj][0] / 2, 4.0) and abs(p[2] - q[2]) > 0.8:
                            ng[3].append((f.stem, f"橋{bi}と橋{bj}", round(p[0]), round(p[1]), round(p[2] - q[2], 2)))
                            break
                    else:
                        continue
                    break
        for rd in d.get("roads", []):
            for x, z in zip(rd[1::2], rd[2::2]):
                for px, pz, py, hw, bi in pts:
                    if math.hypot(px - x, pz - z) < 2.5:
                        g = h(x, z)
                        if g is not None and py - g > 2.0:
                            ng[5].append((f.stem, round(x), round(z), "路面", py, "道路の貼り先", g))
                        break
    names_ = {1: "浮いた木", 2: "橋の路面の上の木", 3: "橋どうしの段差", 4: "橋の端と岸の差", 5: "橋の下の道路"}
    bad = 0
    print(f"橋 {n_br} 本・木 {n_tr} 本を検査")
    for k in range(1, 6):
        print(f"{'NG' if ng[k] else 'OK'}  {k}. {names_[k]}: {len(ng[k])} 件")
        for row in ng[k][:4]:
            print("     ", row)
        bad += bool(ng[k])
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main(sys.argv[1:])
