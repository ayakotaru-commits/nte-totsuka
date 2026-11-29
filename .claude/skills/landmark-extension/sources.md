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

## 設定の書き方・駅の出口の作り (SKILL.md の工程 1・3 から移した)
- **置き方 (地図の外・工程 3)**: 設定 `landmarks` に `name`・`look`・`lat`/`lon`・`toward` (向く先)・`clear` (建物を除く半径 m)・`clear_trees`・`clear_extra` (半径の外で除く建物の緯度経度の列)。`rail_ext.py` の `landmark_frames` が位置・向きを決めて建物・木を除く。形は `public/src/detail/landmark.js` の `LOOKS` に 1 つ足す (例 `ofuna_kannon`)。当たり判定は `world.addColliders`。地図の中 (戸塚) は `data/appearance.json` の `landmarks` と `tools/landmarks.py`。
- **駅の出口 (工程 1)** (#134。詳細は設計書の 5): 設定の駅に `site` を書き、ホーム → 階段 → 改札 → 駅前 → 道筋の始まりまで歩けるようにする (`rail-extension` の「駅舎と駅前」)。改札・出口の位置は航空写真と Mapillary で決める (舞浜と同じ)。`stationsite.js` は高架の島式 (舞浜) の作りしか無いので、ほかの形の駅は初めて当たった回にその作りを足す。床・階段・壁・手すりの当たり判定も入れ、`sitecheck.js` で確かめる。

## 工程 0 の調べ方 (SKILL.md から移した)
- **最寄り駅**: 路線図・検索で調べ、1 つに絞る (理由: 徒歩の距離、乗り換え、地図に載るか)。位置は `python tools/rail_ext.py --find <駅名> <緯度>,<経度>`。延長の向き・新しい線か・高架か地下かを `rail-extension` の「次の駅の下調べ」「いまの作りでできないこと」と照らす。**ホームの設定 (`island`/`outer`/`inner`/`only`) の案は書かない** (工程 1 で断面を測って決める)。
- **ランドマークの位置**: ローカル座標 (`rail_ext.py` の `to_local`。x = 東、z = 南) に直し、**駅との差を数値で書く** (東西と南北の m、線路からの最短距離、`BAND` の内か外か)。
- **駅の形と出口**: 高架・地上・橋上駅舎・地下のどれか、使う改札と出口 (検索・駅の構内図) を記録に書く。
- **道筋**: 駅の出口からランドマークまで歩く道 (国土地理院の道路中心線をたどる) を点の列 (緯度経度) で決める。設定 `landmarks[].route` と、工程 2 の「歩いて行けるか」に使う。
- **データと資料**: 調べ方は `sources.md` (このスキルの横)。PLATEAU (LOD2 の有無も)・国土地理院タイル・点群と航空写真 (神奈川県だけ。県外は `seamlessphoto` と推定)・**道筋が川を横切るか** (深い溝になる。#121)・写真 (Mapillary を主に、Commons、不動産サイト)。写真は形・色を読むだけで、保存せず、ゲームに貼らず、git に入れない。
