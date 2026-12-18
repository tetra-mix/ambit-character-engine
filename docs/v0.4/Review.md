# v0.4 案のセルフレビュー

対象は提供された「Ambit Character Engine v0.4 Character & Accessory Customization（Proposed）」。実装する人と使う人の立場で、曖昧さ、矛盾、壊れ方、v0.3 の実際のコードとのずれを探した。3 回まわし、各回の指摘を [Design.md](Design.md) に反映した。重さは、実装が決まらない・利用者に見える不具合になるものを「重大」、挙動が人によって割れるものを「中」、文書の整理を「軽」とした。節番号は案のもの。

## 1 回目　提供案に対して（コードとの突き合わせを含む）

| # | 重さ | 指摘 | 直した箇所 |
|---|---|---|---|
| 1 | 重大 | §5.3 の `referenceHeight` が「互換性確認や正規化に使う」としか書かれず、式に出てこない。`minScale`・`maxScale` も「スケール差を考慮した制限」とだけあり、単位系で結果が変わらないことを示せない | 基準のキャラクターと同じ割合で置く倍率 s0 = H / referenceHeight と、寸法の比 k を定義し、制限を k に掛けた。k は H にも単位にもよらない（§7.2） |
| 2 | 重大 | `referenceHeight` が省略できると、Fitting があっても単位の換算ができない | `fit` を書くなら必須にした（§7.1） |
| 3 | 重大 | 寸法がないとき「既存の Transform で装着」とあるが、v0.3 の扱い（アクセサリー単位 = キャラクターの GLB 単位）だと、高さ 1 のキャラクターに猫用（高さ約 1000）のメガネが 1000 倍で付く | `fit` があれば、寸法がなくても s0 で高さに比例させる（§7.2） |
| 4 | 重大 | 1 つの `Transform` 型に、GLB 単位の値（既存の `transform`）と正規化単位の値（新しい補正）が混ざる。どちらで書くかを読み手が取り違える | 単位を 3 つ（GLB・正規化・アクセサリー）に分けて定義し、項目ごとにどれかを書いた（§4） |
| 5 | 重大 | §6.2 の順序図は「Fitting」を装着の指定の後に置くが、行列のどこに倍率が入るかが決まらない。位置にも掛かるのか、補正の位置にも掛かるのかで結果が変わる | 行列の式を書いた。アクセサリー単位の置き方は倍率で伸び、キャラクターの補正は伸びない（§7.3） |
| 6 | 重大 | `AccessoryEquipOptions` が `asset` 必須で、v0.3 の `model` で直接付ける形や `id`・`slot` が書けない。「既存の Equip Options を拡張」と矛盾する | `attach`・`equip` は v0.3 の型に足す。Behavior とプリセットだけが `asset` を使う（§8.1） |
| 7 | 重大 | §10.4 で、Activity に要るアクセサリーを読み終えるまで Activity を保留すると、遅い回線や失敗で状態の表示が止まる。失敗したら永久に保留するのかも書かれていない | Activity は待たない。アセットが届いたら Behavior の装備を入れ、現在の Activity にもすぐ反映する（§12.2） |
| 8 | 重大 | v0.3 の `override` は、現在の Activity の定義を変えると再生中の動作を止めてやり直す。§9.5「変えていない動作をやり直さない」を満たさない | 動作の部分が同じなら、装備と構えだけを変える。`override` も同じ扱いになる（§9、§3 の互換性） |
| 9 | 重大 | §11.2 のプリセットはスロットをキーにするので、スロットのない装着と `model` で付けた装着は書き出せない。どう扱うかがない | 書き出さないと決め、`apply` でも触らないとした（§13） |
| 10 | 重大 | §11.5「全体を検証してから変える」が、`equip` が非同期なので途中で失敗すると半分だけ変わる | 先に全部を調べ（登録済みの Asset、アンカー、Material、上限）、通れば同期で置き換える。登録済みの Asset だけを使うので読み込みは起きない（§13） |
| 11 | 重大 | §12.5 の Node.js の検証コマンドは、GLB を読む処理（Wasm）を使わないとランタイムと同じ規則にならない。Wasm は Web 用にしかビルドしていない | WebGL を使わない GLB の一覧を Wasm に足し、ブラウザでも Node.js でも同じ `validateAsset` を通す（§14） |
| 12 | 重大 | Material の「色」が、glTF の `baseColorFactor` を置き換えるのか、頂点カラーに掛けるのかが決まらない。テストの GLB は頂点カラーを使う | `baseColorFactor` を置き換え、頂点カラーには掛かると決めた。色を変えたい部分は白で作ると書いた（§10.1） |
| 13 | 重大 | 同じ名前の Material を「検証エラー」とすると、名前の重なった GLB（書き出しツールでよく起きる）は読み込めなくなる | 指定した名前が重なっているときだけ `AMBIGUOUS_MATERIAL`。検証では警告（§10.1、§14.3） |
| 14 | 重大 | Dynamics の「目標」が何か書かれていない（アンカーか、装備の原点か、どの空間か）。軸の指定も、どの空間の x・y・z かが決まらない | 目標は Dynamics を掛ける前の行列、軸は装備の置き方の空間（§11） |
| 15 | 重大 | 「安定した時間分割による積分」とだけあり、刻みも上限もない。60 Hz と 144 Hz で結果が変わる | 1/240 秒の固定刻み、1 フレーム 0.25 秒を超えたらやり直し（§11.2・§11.3） |
| 16 | 中 | `frequency`・`dampingRatio` などの範囲がない。0 や負の値で発散する | 範囲を表にした（§11.1） |
| 17 | 中 | Dynamics をアセットの側で決められない。揺れ方は帽子を作る人が一番分かっているのに、毎回アプリが渡すことになる | Package v2 に `dynamics` を足し、装着の `null` で消せる（§6.2・§11.1） |
| 18 | 中 | §9.4 で `onEnter` などを消す方法がない（未指定は維持なので） | `null` で消す（§9） |
| 19 | 中 | §9.4 で、`accessories` のスロットの指定を消す方法がない。`null` は「隠す」の意味で使われている | `override` で消すと書いた（§9） |
| 20 | 中 | `patch` を続けて呼んだときに、前の patch に重なるのか、既定に対して毎回当てるのかが決まらない | `override(merge(get(), p))` と定義したので前に重なる（§9） |
| 21 | 中 | Behavior の装備の `visible` の意味がない | `false` は `null` と同じ（§8.3） |
| 22 | 中 | Behavior の装備の出入りの `transition` が書けるようになるが、既定が書かれていない | v0.2 と同じ `scale`（§8.3） |
| 23 | 中 | `setMaterial` が項目を置き換えるのか混ぜるのか、`resetMaterial` で全部を戻せるのかがない | 書いた項目だけ変える。名前を省けば全部戻す（§10.2） |
| 24 | 中 | 色の書式（`#RGB` か、`rgb()` か、名前か）がない | `#RRGGBB` と `#RGB` だけ（§10.1） |
| 25 | 中 | 透明度を変えて半透明になった装備と、もともと半透明のレンズの描画の順が決まらない | 物の原点の奥行きで奥から描く（§10.3） |
| 26 | 中 | エラーコード 8 個の「追加候補」が既存と重なり、どこで何が出るのか決まらない。`MISSING_MEASUREMENT` は装着を止めないのにエラーの一覧にある | 新しいエラーは 3 個、警告は 2 個。他は書いた場所の既存コードにまとめた（§14.3） |
| 27 | 中 | 「非表示キャラクターの描画」を減らすとあるが、v0.3 が止めるのはタブが隠れたときだけ。スクロールで画面外に出た Canvas は描き続ける | 画面外でも止める（§15） |
| 28 | 中 | `accessoryOverrides` のキーが何の ID か（Asset か Attachment か）書かれていない | Asset ID（§5.3） |
| 29 | 中 | 補正の `position` の範囲・`scale` の範囲がない | 範囲を書いた（§5.3） |
| 30 | 中 | 寸法の上限・個数の上限がない | 0 より大きく 4 以下、最大 32 個（§5.2） |
| 31 | 中 | React の props と命令的 API が同じスロットを触ったとき、「上書きされる場合がある」では、いつ上書きされるのか分からない | その props が次に変わったとき。props に書いていないスロットは触らない（§12.3） |
| 32 | 中 | React で失敗した装備を「再試行可能」とあるが、いつ再試行するのかがない | 次に props が変わったとき、または `assets` が変わったとき（§12.2） |
| 33 | 中 | 互換性の判定で、登録していない ID や、モデルを読み込む前の扱いがない | `UNKNOWN_ASSET`。Character は作られた時点でモデルがあるので、判定は今のモデルについて（§7.4） |
| 34 | 軽 | 案の Package の例に `id` が `round-glasses` とあり、`accessoryOverrides` の例も同じ ID で書かれているが、アプリが別の ID で登録すると補正が効かない | キーは登録した ID であることを書いた（§5.3） |
| 35 | 軽 | §15.5「既存の猫モデルは配布に含めない」とあるが、npm のパッケージにはもともとモデルが入っていない | 猫は内部のテストと例だけに使うと書いた（§17） |

## 2 回目　直した設計に対して

| # | 重さ | 指摘 | 直した箇所 |
|---|---|---|---|
| 36 | 重大 | アンカーを GLB のノードで指定すると、アンカーの行列にノードの拡大が入る。その空間で Fitting の倍率と正規化単位の補正を掛けると、ノードの拡大の分だけ大きさがずれる | Fitting を使うときは、アンカーの行列の拡大（行列式の 3 乗根）で割って打ち消す。Fitting がないものは v0.3 のまま（§7.3） |
| 37 | 重大 | Node.js では `fetch(new URL("./runtime.wasm", import.meta.url))` が `file:` を読めない。検証コマンドが動かない | コマンドは Wasm をファイルから読んで渡す。ブラウザ向けの読み込みは変えない（§14.2） |
| 38 | 中 | Dynamics で揺れた分は描画範囲に入っていないので、`maxOffset` を大きくすると枠の外に出る | 描画範囲に `maxOffset` を足す（§11.3） |
| 39 | 中 | プリセットの `apply` が `transition` をどう扱うか（書き出すと、戻すたびにポンと出る）が決まらない | 書き出さない。`apply` では各項目の値、なければ `instant`（§13） |

## 3 回目　実装しながら見つけたもの

| # | 重さ | 指摘 | 直した箇所 |
|---|---|---|---|
| 40 | 中 | 猫のアクセサリーは Head ノード（拡大 0.002）の空間の単位で作られていた。#36 の打ち消しがないと Fitting で 500 倍になる。打ち消しても、`referenceHeight` を丸めた値（969）にすると倍率が 1 からわずかにずれ、描画範囲が動いて輪郭の画素が変わる | 実測の 968.946 を使い、v0.3 の描画と画素で比べるテストを足した（[accessories](../../3Dmodels/accessories/README.md)） |
| 41 | 中 | 半透明を「描画のたびに選ぶ」だけだと、`opacity: 0` にした不透明の部品が深度を書き、後ろのものを隠す | 実効の `opacity < 1` のものは半透明の描画（深度を書かない）に回す。`opacity: 0` で何も隠さないことをテストで確かめる |
| 42 | 中 | `apply` が置き換えるスロットを先に外すと、外れる装備の縮む切り替えと新しい装備が重なって見える | プリセットにあるスロットは付け替え（新しい項目の `transition` で入れ替わる）、ないスロットだけ外す |
| 43 | 中 | `assets` に URL を書くと Asset ID はマニフェストの中にあり、React からは `unload` に渡す ID が分からない | `preload` が Asset ID を返す（`Promise<void>` から `Promise<string>`、既存の呼び出しはそのまま動く） |
| 44 | 中 | パッケージの内側かどうかを `origin + pathname` で比べていたため、`file:` の URL（origin が `null`）ではモデルの参照がすべて外側と判定され、検証コマンドが使えない | 検索部分と断片を除いた URL 全体で比べる。http(s) の判定は変わらない |
| 45 | 低 | 半透明や画面外のように、CPU 描画の計測で 1 刻み（16.7 ミリ秒）の差が出る項目は、偶然の揺れと区別しにくい | Bench.md に刻みの性質と、推測で書いた理由を分けて書いた |

## テストとの対応

| 内容 | テスト |
|---|---|
| 単位系によらず同じ大きさになる、制限、寸法がないとき、アンカーの拡大、補正、Fitting なしは v0.3 と同じ | native `fitting_test.cpp` |
| Config v4・Package v2 の読み込みと誤りの拒否 | unit `config.test.mjs`・`package.test.mjs` |
| 同じサングラスが 2 体の目の間に合う（画素で測る） | browser `v0.4: the same sunglasses fit…` |
| 互換性の判定と警告 | browser `v0.4: compatibility reports…` |
| Fitting 付きの帽子が猫では v0.3 と同じ位置 | browser `v0.4: a fitted package on a character without measurements…` |
| Behavior のスロットと基本の装着が同じ配置になる、付け替えだけの `setBehavior` で動きが止まらない | native `fitting_test.cpp`・`behavior_test.cpp` |
| スロットの書き方（文字列・オプション・`visible: false`）と patch のマージ | unit `behaviors.test.mjs` |
| patch が get() に反映され、誤りでは何も変わらず、実行中の活動の付け替えが描画に出る | browser `v0.4: behaviors.patch merges…` |
| 同じ GLB の 2 つの装着が別々の上書きを持つ、Behavior のスロットも持つ | native `fitting_test.cpp` |
| 色の変換（sRGB→線形、`#RGB`）、値の誤り、名前がない・重複 | unit `materials.test.mjs`・`behaviors.test.mjs` |
| 同じメガネを 2 色で同時に付ける、透明にする、戻す、Behavior の色、エラー | browser `v0.4: the same glasses are worn twice…` |
| ばねの追従と `maxOffset`・`maxAngle` の上限、軸、30・60・144 fps で同じ揺れ、reduced motion と長い間隔でのやり直し、描画範囲 | native `dynamics_test.cpp` |
| 値の範囲、`{}` は既定値で有効・`null` は無効、アセットの既定を Behavior のスロットが引き継ぐ、Package v1 の `dynamics` は拒否 | unit `dynamics.test.mjs`・`behaviors.test.mjs`・`package.test.mjs` |
| 揺れる帽子が動きに遅れ、止まると揺れない帽子と同じ位置に戻る | browser `v0.4: a hat with dynamics trails…` |
| 書き出す範囲と値、誤りのあるプリセットは `INVALID_APPEARANCE`（原因付き）で何も変えない、適用で元の見た目に戻る | browser `v0.4: appearance exports…` |
| React: `assets`・`behaviorPatches`・`accessories` の順、失敗は記録せず `assets` が変われば入れ直す、続けて変えたら最後の値、消した Asset を外す | react browser `assets, behavior patches and accessories go in order…` |
| 検証コマンド：同梱のアクセサリーは 2 体に合う、エラーと警告をすべて出す、壊れた GLB・Config・ないファイル | unit `validate.test.mjs` |
| `validateAsset` をブラウザで使う | browser `v0.4: validateAsset reports…` |
| 画面外では時計が止まり、戻ると続きから動く | browser `v0.4: a canvas scrolled out of view…` |
| プリセットを別の Character で戻せる | browser `v0.4: appearance exports…` |
| npm から新しいアプリに入れて型検査・描画・検証コマンドが動く | react `npm run test:pack` |
| 体数・装備・Dynamics・半透明・付け替え・60 秒の計測 | `test/browser/bench-v04.mjs`（[Bench.md](Bench.md)） |
