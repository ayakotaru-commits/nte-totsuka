# 日本武道館 格闘大会（2D 対戦格闘ミニゲーム）

## 2026-11-29（持ち主の依頼: ストリートファイター II のような 2D 格闘を、日本武道館の入口から始められるように。確認なし・マージまで）
**作ったもの**（ブランチ `claude/adoring-archimedes-ttzxqe`。`main` の最新 74f5a8f から）
- `public/src/fight/game.js` … 中身（純粋な計算）。60 コマ/秒の固定刻み。技 13 種（弱/強パンチ・キック、しゃがみ、足払い、対空アッパー、ジャンプ攻撃、波動拳、昇龍拳、投げ）、ガード（立ち/しゃがみ・下段）、コンボ、ヒットストップ、ダウン、ラウンド制（2 本先取・60 秒）、CPU（`Brain` Lv1〜3）。
- `public/src/fight/draw.js` … 画面（canvas 2D、論理座標 960x540）。武道館の中の背景・HUD・効果・**棒の骨組みに服を着せたキャラ（仮。下の「次にやること」で置き換える）**。
- `public/src/fight/sfx.js` … 効果音と BGM（WebAudio）。
- `public/src/fight/event.js` … 入口の判定（ランドマーク `budokan` の正面の庇の下。`ENTRANCE`）、聞く表示、選ぶ画面・結果、入力（キー・スマホのパッド）、3 人抜き（岩崎 鉄心 / 紅 蘭華 / 武蔵 王牙）、経験値（`EXP.fightWin` 30・`fightClear` 100、初回クリアで防御力ボーナス `BONUS_EVENTS.fight`）。
- `main.js`（`gameOn()` = 音ゲーか格闘が出ている間は街を描かない・操作を渡さない）、`index.html`（`#fg-*`）、`style.css`、`status.js`。URL: `?fight`（すぐ始める）`?fight=auto`（自動で戦う）`?fight=ask`（入口に立つだけ）`?nofight`。
- 地図の印「日本武道館 格闘大会」（赤い「闘」）。選ぶと入口の 18 m 手前（`ENTRANCE.warp.lz` 74）に立つ。入口の光の輪あり。

**確認したこと**
- `node tools/dev/fight_test.mjs`: 19 項目すべて OK（コマンド・ガード・下段・KO・時間切れ・投げ・CPU どうしの決着・値が壊れない）。
- `node tools/dev/fightshot.js <出力> "名前=scene=fight&opp=1&frames=330"`（街を読み込まない画面確認）で、背景・HUD・技の姿勢・火花・足が地面につくことを目で見た。

**未確認**（次のセッションで）
- `node tools/dev/fightcheck.js <出力フォルダ>`（街の中での通し: 印・ワープ・入口で聞く・Y/N・選ぶ画面・本物のキーで操作・Esc・やめて街に戻る・auto で最後まで・スマホ）は **書いたが一度も最後まで走らせていない**（途中で打ち切った）。まず走らせて、NG を直す。
- 入口の光の輪の高さ（`spotRings.addPolygon(..., { y: gy })` は仮。正面は地面が +1〜2 m 高いと `budokan.js` のコメントにある）、入口の区域が庇の下の石畳に合っているか、ワープ先の高さ・向き。
- スマホのパッドの配置・押しやすさ、縦向きの画面。
- 音（BGM・効果音）は耳で確かめていない。

## 次にやること（持ち主の追加の依頼）
**「操作しているキャラクターが、そのまま使えるようにしてほしい」** … 今の画面の自分は棒の骨組みの仮の絵。街で操作している 3D のキャラ（`character.js` の `makeCharacter()`。VRM・髪・服・目・肌・身長・体型の設定が反映されたもの。`player.model`）を、そのまま格闘画面に出す。
- 方針（おすすめ）: 格闘用に小さな three.js の場面（横から見る固定の平行投影カメラ）を作り、背景（canvas 2D）と HUD（canvas 2D）の間にその 3D を重ねる。自分は `makeCharacter()` を別に 1 つ作って、`player.model` と同じ設定（着せ替え・髪・体型は `wardrobe.js` / `outfit.js` / `hairstyle.js` / `skin.js` などが保存している設定を同じ手順で当てる）。相手は同じ関数で、色・髪・体型を変えて作る。
- 姿勢: `character.js` の `update(dt, speed, onGround, vy, stair, act, armed)` の `act` は決まった種類（攻撃・のけぞり・倒れる ほか）だけ。パンチ・キック・波動・昇龍・ガード・しゃがみは足りないので、骨の角度を直接与える入口（`pose()` の NAMES の形の `X`、`act.pose` のようなもの）を足す。今の棒の姿勢表 `draw.js` の `POSES`（角度の表）を、そのまま 3D の骨に写すのが近道。
- 注意: メモリ（スマホ）。VRM は 8MB。格闘に入るとき街の 3D を描かないので、同じ renderer を使い回せる。`render` 先は 2D の canvas と重ねる方法（別の透明な WebGL canvas を間に挟む、または renderer の canvas に描いてから `drawImage`）を試して、確認用の画面（`tools/dev/fightview.html` を 3D 対応に）で目で見て決める。
- 服が激しい動きで体に食い込まないか、髪・スカートの揺れは、撮って確認する（`tools/dev/charshot.js` / `charview.html` が前例）。
- 3D にしても、当たり判定・ルールは `game.js` のまま（見た目だけを置き換える）。`draw.js` の棒人間は、VRM が読めないときの代わりに残す。

## 残りの作業の順
1. `fightcheck.js` を走らせて直す（上の未確認）。
2. 操作キャラの 3D を使う（上）。
3. `docs/readme/events.md` に節を足す・`docs/unverified.md` に未確認を足す・CLAUDE.md の履歴の一覧に `docs/history/fight.md` を足す（済）。
4. プルリクエストを作ってマージ（持ち主の指示: マージまで）。作業ブランチはマージ後 `main` の最新から作り直す。
