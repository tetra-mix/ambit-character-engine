# v0.3 実装 RFC のセルフレビュー

対象は提供された「Ambit Character Engine v0.3 実装仕様書（Engineering RFC、2026-12-19 Draft）」。実装する人と使う人の立場で、曖昧さ、矛盾、壊れ方、v0.1・v0.2 の実際のコードとのずれを探した。3 回まわし、各回の指摘を [Design.md](Design.md) に反映した。重さは、実装が決まらない・利用者に見える不具合になるものを「重大」、挙動が人によって割れるものを「中」、文書の整理を「軽」とした。

## 1 回目　提供案に対して（コードとの突き合わせを含む）

| # | 重さ | 指摘 | 直した箇所 |
|---|---|---|---|
| 1 | 重大 | 案は v0.2 の設計書を取得できない前提で書かれていた。実際の v0.2 は main にあり、`behaviors.override`・`accessories.preload/equip/unequip`・Source の列挙など名前が具体的に決まっている | v0.2 の実際の API と型に合わせて全体を書き直した（§3・付録 A） |
| 2 | 重大 | 優先度の「Interaction 2.5 相当（内部整数では 25）」が、他の段（1〜4）と単位が違い、比較の実装が決まらない | 順序だけを持つ 5 段に振り直した。番号は公開しない（§6） |
| 3 | 重大 | Interaction の既定が書かれていない。既定で有効なら、v0.2 のアプリが更新しただけでクリックで跳ね、ホバーで首をかしげる | 既定は無効。`enabled: true` で有効にする（§3・§8） |
| 4 | 重大 | click の 300 ms 保留が常に掛かる。doubleClick を使わないアプリでもクリックの反応が遅れる | doubleClick に反応があるときだけ保留する（§8） |
| 5 | 重大 | 追従・ドラッグを「身体チャンネルの連続入力」とだけ書き、Behavior の動作と取り合うのか重なるのかが決まらない。取り合うと追従中は仕草が出なくなる | 身体の出力の上に掛ける回転とし、Behavior とは重ね、明示再生と Interaction の反応の間は 120 ms で外す（§6・§8） |
| 6 | 重大 | 「タッチスクロールを既定で妨げない」とドラッグが両立しない。タッチでドラッグするには `touch-action: none` が要る | ドラッグが有効な間だけ `none` にし、無効化で元の値に戻す（§8） |
| 7 | 重大 | 宙返りの高さ 0.18 が `jumpHeight`（既定 0.15）を超え、枠の上で切れる。横移動 ±0.09 も縦長の Canvas で切れる | 宙返りの高さを `jumpHeight` に比例させ、枠に上 0.10・横 0.09 の余白を足した。全動作で外接球が枠に入るテストを足した（§4） |
| 8 | 重大 | 「回転・移動・伸縮の最大値から描画範囲を事前計算」を動作ごとに行うと、再生中に枠が変わり、キャラクターが急に縮んで見える | 全動作の最大を先に見込んだ固定の余白にした（§4） |
| 9 | 重大 | Profile の強さを `clamp(…, 0, 1)` にすると、範囲 0〜1.5 の上半分が意味を持たないように読める | 1.5 は控えめな要求を持ち上げるためと明記し、1 を超えない理由（枠と目の重み）を書いた（§7） |
| 10 | 重大 | パッケージに Behavior を含める規則が、どの層（既定・アプリの上書き）に入るのか、`reset` で何に戻るのかを決めていない | Behavior はアプリの体験の設計なのでパッケージに含めない。性格である Profile だけを含める（§9） |
| 11 | 重大 | アクセサリーの manifest が、v0.2 にすでにある Asset 定義の JSON（`preload(url)`）と別の形式・別の API（`preloadPackage`）になり、同じことを 2 通りで書ける | v0.2 の Asset 定義の項目に配布用の項目を足した形にし、`preload(url)` で両方を受ける（§9・§10） |
| 12 | 重大 | manifest の参照の制限（同一 origin・同一ディレクトリ）の判定方法がない。`..`、エンコードした `%2e%2e`、同じ接頭辞の兄弟ディレクトリ（`cat-evil/`）、`//host` で抜けられる | URL を解決してから origin とディレクトリの接頭辞で判定する。抜け道を unit テストで確かめた（§10） |
| 13 | 中 | 眉の割り当てを `CharacterConfig` に足すとあるが、どこに書くか、`setExpression` で眉を固定できるかが決まらない | `expressions` に `browLeft`・`browRight` を足し、目と同じ規則で固定できる。version 3 で導入（§4・§7） |
| 14 | 中 | RaiseABrow の時間配分（0.3 秒で上げて 0.8 秒保持）だと、下げに 0.1 秒しか残らず急に落ちる | 0.25 秒で上げ、0.85 秒まで保持、0.35 秒で下げる（§4） |
| 15 | 中 | 追加 15 動作の一部が「交互に 4 回」「3 段」など、時刻が決まらない | 区間の時刻を表に書いた（§4） |
| 16 | 中 | BusyTwoLaneDash の「roll ±10°」の向きと時刻が決まらない | 進む向きへ、区間の速さに比例して傾ける（§4） |
| 17 | 中 | 「Profile 変更時に予約済み Idle の残時間を換算」とあるが、自動まばたきの予約が抜けている | まばたきの残り時間も同じく換算する（§7） |
| 18 | 中 | Profile の未知の項目の扱いがない | `TypeError` で何も変えない（§7） |
| 19 | 中 | v3 の設定で何が増えるのかがない。v2 に `profile` を書いたときの扱いもない | version 3 = v2 + `profile` + 眉。v1・v2 に書けば `INVALID_CONFIG`（§7） |
| 20 | 中 | Interaction の結果をアプリが知る方法がない。React の `onClick` ではダブルクリックや長押しと区別できない | イベント `{ type: "interaction" }` を足した（§8・§13） |
| 21 | 中 | 前の Interaction の反応がまだ動いているときに次の入力が来た場合が書かれていない | 新しい反応が前を取り消す（§8） |
| 22 | 中 | reduced motion の「目の動作など低振幅の代替」が、アプリが指定した反応を勝手に差し替えるのか決まらない | v0.2 の Behavior と同じく、身体の動作を飛ばし目の動作だけを動かす（§8） |
| 23 | 中 | `MotionSpec` の乱数種が「開始時に確定」とあるが、追加 19 動作に乱数を使うものがない | 評価は時刻・強さ・ミラー・モデル設定だけで決まると書き、乱数種を除いた（§4） |
| 24 | 中 | `getMotionCatalog` の返り値の形が「能力・時間・チャンネル」としか書かれていない | `MotionInfo` の型を決めた（§4） |
| 25 | 中 | `package` と `model` を同時に渡したときの例外の種類がない | `TypeError`（§10） |
| 26 | 中 | React の `accessories` のキーと `AttachmentOptions.slot` のどちらが Slot か決まらない | キーを Slot とし `equip(slot, options)` を呼ぶ（§11） |
| 27 | 中 | React の `fps` を後から変えたときの扱いがない | マウント時の値で決まる（§11） |
| 28 | 軽 | 「36 件を実装開始時に確認」とある | 実装は 36 件（`kMotionCount` = 36）。変更前後の全 36 件の値を比べ、違いは #32 の Pirouette（強さ 1 未満）だけ |
| 29 | 軽 | 例のアンカー `{ "node": "Anchor.Face" }` は猫の GLB に無いノード | v0.2 の猫の設定（Head 相対の位置）に合わせた（§9） |
| 30 | 軽 | `packages/react` とあるが、core は `runtime/` にある。パッケージが 1 つのために `packages/` を作ると配置が揃わない | `react/` を `runtime/` と並べた（§3） |

## 2 回目　直した設計に対して

| # | 重さ | 指摘 | 直した箇所 |
|---|---|---|---|
| 31 | 重大 | React で `config`・`profile`・`behaviors` をインラインのオブジェクトで渡すと、描画のたびに別のオブジェクトになり、参照で比べると毎回モデルを読み直す | 値（JSON）で比べる。`ArrayBuffer` だけは同じものかどうかで比べる（§11） |
| 32 | 重大 | 一周する回転を強さで縮めると、強さ 0.5 の Pirouette が半回転で終わり、終了時に正面へ跳ぶ（v0.2 からある不具合） | 一周の角度は強さで縮めず、高さと横移動だけに掛ける（§4）。強さ 1 の出力は変わらない |
| 33 | 中 | doubleClick に反応がないとき、2 回目の押下を doubleClick として出すのか click として出すのかが決まらない | doubleClick を判定せず click 2 回にする（§8） |
| 34 | 中 | 片方の眉だけ固定されているときに RaiseABrow が反対の眉へ移ると、アプリが固定した意図とずれる | 決めた眉が固定されていれば `blocked`（§4） |
| 35 | 中 | Expression の型が広がると、型を網羅しているアプリのビルドが通らなくなる | 互換性の注意として書いた（§4） |

## 3 回目　実装しながら見つけたもの

| # | 重さ | 指摘 | 直した箇所 |
|---|---|---|---|
| 36 | 重大 | React で `profile` を `create` にも渡すと、`create` の層は `resetProfile` で消えないので、props から項目を外しても元に戻らない | `profile` は実行時の層だけで扱う。テストを足した（§11） |
| 37 | 中 | `accessories.preload(url)` は JSON を読むまで manifest か v0.2 の定義か分からず、構文エラーのコードが決まらない | v0.2 と同じ `INVALID_ATTACHMENT`。上限 1 MiB は両方に掛ける（§10） |
| 38 | 中 | 呼吸の速さを Profile で 0.5 秒かけて寄せると、`play("Breathe", { speed })` の切り替えも同じ経路を通り、v0.2 のすぐ切り替わる動きと変わる | 同じく 0.5 秒で寄せると明記した（§7） |
| 39 | 中 | esbuild は `new URL("./runtime.wasm", import.meta.url)` の Wasm を出力に含めないので、npm から入れたアプリで Wasm が 404 になる | バンドルの隣に置くよう書き、npm 導入テストで確かめた（§12） |
| 40 | 軽 | JS ヒープが 20 回の交換で 1.3 → 2.2 MB に増え、漏れに見える | 50 回ごとに測ると増え続けないことを確かめ、表の下に書いた（§14） |

## テストとの対応

| 受け入れテスト（§14） | テスト |
|---|---|
| 動作・枠 | `runtime/cpp/tests/core_test.cpp`「every motion ends neutral and stays inside the frame」（55 動作 × 強さ 2 × ミラー 2 × 縦横比 2） |
| 眉 | `profile_interaction_test.cpp`「RaiseABrow needs a brow…」「brows lock like eyes…」、`model_test.cpp`「brow morphs bind…」、browser「the motion catalog and brows follow the model」 |
| 遷移 | `profile_interaction_test.cpp`「interrupting twice keeps the pose continuous」、`core_test.cpp` の既存の割り込みテスト |
| Profile | `profile_interaction_test.cpp` の Profile 3 件、browser「profile layers resolve in order…」、unit `config.test.mjs` |
| Interaction の判定 | browser「clicks, double clicks, long presses and drags are told apart」「without a double-click reaction…」 |
| Interaction の合成 | `profile_interaction_test.cpp`「an interaction takes the body…」「a sequence of reactions…」「following the pointer…」 |
| Package | unit `package.test.mjs`、browser「packages resolve relative paths…」「an accessory package preloads…」 |
| React | `react/test/ssr.test.mjs`、`react/test/browser.mjs`（StrictMode・props の差分・アンマウント） |
| 装着の追従 | `profile_interaction_test.cpp`「an attachment turns over with the body during a backflip」 |
| 導入 | `react/test/pack.mjs` |
| 性能 | `runtime/test/browser/bench.mjs`（結果は §14） |
| 後方互換 | v0.1・v0.2 の native・unit・browser テストがそのまま通る（動作数と無効な version の値だけ更新） |
