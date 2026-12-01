"""ランドマークの確認 (landmark-extension の工程 1〜4) を 1 コマンドにまとめる。

使い方:
  python tools/landmark_check.py map                          (地図の中の人・車の確認。ブラウザ無し。数秒)
  python tools/landmark_check.py step2 --landmark 大船観音      (map + 印とワープ。1〜2 分)
  python tools/landmark_check.py step1 --station 大船 --line tokaido   (電車・駅の出口: ridecheck --quick + sitecheck。20〜30 分)
  python tools/landmark_check.py step4 --station 大船 --landmark 大船観音   (全部。長い)
  python tools/landmark_check.py crowd traffic warp           (個別。名前は下の一覧)
  python tools/landmark_check.py map --diff <基準フォルダ>       (public/data/rail_ext と基準の違うファイルも出す)
  python tools/landmark_check.py overlay --landmark 小田原城 --ref 35.2510,139.1534 --ref 35.2511,139.1535   (工程 0: 座標を航空写真・標準地図に重ねた画像。--ref = 独立した出典 2 つ以上)
  python tools/landmark_check.py geo --landmark 小田原城      (工程 2 の最後・工程 4: 軌道・行き止まり・門・勾配・土台の浮きの数値検査。--config で別の設定も)
  python tools/landmark_check.py --list                       (名前と、まとめの一覧)

出力は 1 件 1 行 (OK/NG の数・時間) と、NG の行 (最大 8 行) だけ。全部の出力は tools/dev/.cache/landmark_check/<名前>.log に残る。
終了コード: 1 つでも NG・失敗・実行できなければ 1。**同時に 2 つ動かさない** (ブラウザの確認は順に走る)。
ブラウザを使う確認には、three.js のローカルコピーが要る (無ければ、その旨と 1 行の準備を出して飛ばす = 失敗扱い)。
"""
import argparse
import filecmp
import os
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOGS = ROOT / "tools" / "dev" / ".cache" / "landmark_check"
THREE = ROOT / "tools" / "dev" / ".cache" / "package" / "build" / "three.module.js"
PREP = "mkdir -p tools/dev/.cache && cd tools/dev/.cache && npm pack three@0.170.0 -q && tar xzf three-0.170.0.tgz"

# 名前 -> (ブラウザが要るか, 説明, コマンドを作る関数 (引数) -> [str] か None (必要な引数が無い))
def _node(script, *extra):
    return lambda a: ["node", f"tools/dev/{script}", *extra]


def _warp(a):
    c = ["node", "tools/dev/landmarkwarp.js", "--size", "640x360"]
    return c + (["--name", a.landmark] if a.landmark else [])


def _geo(mode):
    def f(a):
        if not a.landmark:
            return None
        c = ["python", "tools/landmark_geo.py", mode, "--landmark", a.landmark]
        for r in a.ref or []:
            c += ["--ref", r]
        return c + (["--config", a.config] if a.config else [])
    return f


def _ride(a):
    if not a.station:
        return None
    out = str(LOGS / "ride_out")
    c = ["node", "tools/dev/ridecheck.js", out, "--quick", "--size", "640x360", "--station", a.station]
    return c + (["--line", a.line] if a.line else [])


def _site(script):
    def f(a):
        return ["node", f"tools/dev/{script}"] + (["--station", a.station] if a.station else [])
    return f


CHECKS = {
    "crowd": (False, "歩く人の動き (地図の中。32 項目)", _node("crowdcheck.mjs")),
    "traffic": (False, "走る車の動き (地図の中。31 項目)", _node("trafficcheck.mjs")),
    "overlay": (False, "座標の独立照合 (航空写真・標準地図に重ねた画像。--landmark・--ref 2 つ以上)。工程 0 の必須", _geo("overlay")),
    "geo": (False, "位置の異常 (軌道・行き止まり・門・勾配・土台の浮き。--landmark。--config で別の設定)。工程 2 の最後・工程 4 の必須", _geo("geo")),
    "warp": (True, "印とワープ (--landmark で 1 つに絞る)", _warp),
    "ride": (True, "電車に乗る・降りる (--station 必須・--line)。ridecheck --quick", _ride),
    "site": (True, "駅の出口 (--station)。sitecheck", _site("sitecheck.js")),
    "bridge": (True, "橋上駅舎 (--station 大船)。bridgecheck", _site("bridgecheck.js")),
    "underground": (True, "地下駅の出口 (--station 九段下)。undergroundcheck", _site("undergroundcheck.js")),
    "enoshima": (True, "江の島の道筋を歩く。enoshimacheck", _node("enoshimacheck.js")),
}
GROUPS = {
    "map": ["crowd", "traffic"],
    "step1": ["ride", "site"],
    "step0": ["overlay"],
    "step2": ["geo", "crowd", "traffic", "warp"],
    "step4": ["geo", "crowd", "traffic", "warp", "ride"],
}
RESULT = re.compile(r"^(OK|NG)\b")


def run(name, cmd, timeout):
    LOGS.mkdir(parents=True, exist_ok=True)
    log = LOGS / f"{name}.log"
    t0 = time.time()
    try:
        p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
        out, code = (p.stdout or "") + (p.stderr or ""), p.returncode
    except subprocess.TimeoutExpired as e:
        out, code = (e.stdout or b"").decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or ""), -9
        out += f"\n[時間切れ {timeout} 秒]"
    log.write_text(out, encoding="utf-8")
    lines = out.splitlines()
    ok = sum(1 for l in lines if l.startswith("OK"))
    ng_lines = [l for l in lines if l.startswith("NG")]
    notes = [l for l in lines if l.startswith(("注意", "-- "))]
    return {"notes": notes, "name": name, "code": code, "ok": ok, "ng": len(ng_lines), "ng_lines": ng_lines, "sec": time.time() - t0, "log": log}


def diff_dir(base, cur):
    """基準のフォルダと違うファイル (中身が違う・片方にしか無い)。名前だけ"""
    base, cur = pathlib.Path(base), pathlib.Path(cur)
    names = {p.name for p in base.glob("*.json")} | {p.name for p in cur.glob("*.json")}
    diff = []
    for n in sorted(names):
        a, b = base / n, cur / n
        if not a.exists() or not b.exists() or not filecmp.cmp(a, b, shallow=False):
            diff.append(n)
    return diff


def main():
    ap = argparse.ArgumentParser(description="ランドマークの確認を 1 コマンドで")
    ap.add_argument("names", nargs="*", help="確認の名前かまとめ (--list)")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--landmark")
    ap.add_argument("--station")
    ap.add_argument("--line")
    ap.add_argument("--ref", action="append", help="overlay: 独立した出典の座標 緯度,経度 (出典ごとに 1 つ。2 つ以上)")
    ap.add_argument("--config", help="geo・overlay: 別の設定 (例: git show 25d78a6:data/rail_ext_config.json の保存先)")
    ap.add_argument("--diff", help="基準の public/data/rail_ext (変更前に cp -r で控えたフォルダ)")
    ap.add_argument("--timeout", type=int, default=3600, help="1 件あたりの秒 (既定 3600)")
    ap.add_argument("--stop", action="store_true", help="最初の失敗で止める")
    a = ap.parse_args()
    if a.list or not (a.names or a.diff):
        print("確認:")
        for k, (br, d, _) in CHECKS.items():
            print(f"  {k:12s} {'(ブラウザ) ' if br else ''}{d}")
        print("まとめ:", ", ".join(f"{g} = {' + '.join(v)}" for g, v in GROUPS.items()))
        return 0
    todo = []
    for n in a.names:
        for k in GROUPS.get(n, [n]):
            if k not in CHECKS:
                raise SystemExit(f"知らない名前: {k} (--list)")
            if k not in todo:
                todo.append(k)
    bad = 0
    rows = []
    for k in todo:
        br, desc, mk = CHECKS[k]
        cmd = mk(a)
        if cmd is None:
            print(f"-- {k:10s} 飛ばした: 必要な引数が無い ({desc})")
            bad += 1
            continue
        if br and not THREE.exists():
            print(f"NG {k:10s} three.js が無い。先に: {PREP}")
            bad += 1
            continue
        r = run(k, cmd, a.timeout)
        rows.append(r)
        good = r["code"] == 0 and r["ng"] == 0 and r["ok"] > 0
        if not good:
            bad += 1
        status = "OK" if good else "NG"
        why = "" if good else (f"  終了コード {r['code']}" if r["code"] else "") + ("  (OK の行が 1 つも無い)" if r["ok"] == 0 and r["code"] == 0 else "")
        print(f"{status} {k:10s} {r['ok']} OK / {r['ng']} NG  {r['sec']:.0f} 秒{why}")
        for l in r["ng_lines"][:8] + r["notes"][:6]:
            print("     ", l[:150])
        if not good:
            print(f"      全文: {r['log'].relative_to(ROOT)}")
            if a.stop:
                break
    if a.diff:
        d = diff_dir(a.diff, ROOT / "public" / "data" / "rail_ext")
        print(f"{'OK' if not d else 'NG'} diff       public/data/rail_ext と {a.diff}: 違うファイル {len(d)} 個" + (f" ({', '.join(d[:10])}{' ...' if len(d) > 10 else ''})" if d else ""))
        bad += 1 if d else 0
    print(f"=> {'すべて OK' if not bad else f'{bad} 件が NG・失敗'}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
