# 工程 0 の調べ方 (landmark-extension の参照。SKILL.md から移した)

工程 0 のセッションだけ読む。

- **データがあるか**:
  - PLATEAU: `curl -s https://www.geospatial.jp/ckan/api/3/action/package_list` の `plateau-<市区町村コード>-...` (全文検索は当てにしない)。zip の URL は `package_show?id=<名前>`。`PLATEAU_SRC` に無ければ足す。**無い市は国土地理院の輪郭と推定の高さ (`gsi_buildings`)** (やめない)。LOD2 (屋根の形) があるかも書く。
  - 国土地理院タイル (道路 `RdCL`・建物 `BldA`): z16 を 1 枚取り `tools/mvt.py` で読む。道路の名前は無い。
  - 点群と航空写真 (屋根の形と色・地面): 神奈川県だけ。県外は航空写真を国土地理院 `seamlessphoto` z18 の色で読み、屋根の形は LOD2 か推定 (やめない)。
  - **川・谷**: 道筋が川 (`RvrCL`・`WA`・`WL`) を横切るか。標高タイルの水面は海面の高さ (`dem0`) なので、岸との差が数 m 以上なら深い溝になる (柏尾川 約 10 m、#121)。直し方 (水面を岸 -2〜3 m に / 橋) を工程 1 の前に決める。
- **資料** (写真は形・色・窓割りを読むだけ。保存せず、ゲームに貼らず、git に入れない):
  1. 公式サイト・検索: 高さ、階数、開業年、外壁の色・素材、境内・敷地の配置図。
  2. Mapillary (主に使う。`graph.mapillary.com` は認証が自動): `tools/mapillary_walls.py`・`mapillary_check.py`。位置と向き (`compass_angle`) から工程 3 で同じ構図を撮れる。
  3. Wikimedia Commons: `docs/env-notes.md` の取り方 (1 枚ごとに 25 秒)。429 が続いたら待たずに 2・4 へ。
  4. 不動産サイト (マンション。`www.rehouse.co.jp`・`www.nomu.com`・`www.livable.co.jp`・`image.nomu.com`・`pict-app.net`。許可が要る環境もある)。
  5. 形の測定: PLATEAU の位置と高さ、点群の輪郭と屋根、航空写真は位置合わせと色を数値で読むだけ。
