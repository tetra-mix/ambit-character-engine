# ambit-character

[設計書 v0.1](../docs/v0.1/Design.md)・[v0.2](../docs/v0.2/Design.md)・[v0.3](../docs/v0.3/Design.md)・[v0.4](../docs/v0.4/Design.md)・[v0.5](../docs/v0.5/Design.md) の実装です。Canvas と GLB を渡すと、活動状態に合わせてキャラクターが動きます。パッケージ名は仮称です。

```ts
import { Character } from "ambit-character"

const boy = await Character.create({ canvas, package: "/3Dmodels/boy/character.json" })
boy.setActivity("Thinking")
boy.play("Wink")

await boy.accessories.preload("/3Dmodels/accessories/hat/accessory.json")
await boy.accessories.equip("headwear", { asset: "hat" })
boy.behaviors.override("Searching", { onEnter: { mode: "sequence", animations: [{ animation: "CuriousTilt" }] } })

boy.setProfile({ animationSpeed: 0.8 })
boy.interactions.configure({ enabled: true, followPointer: true })
await boy.loadPackage("/3Dmodels/test/round/character.json")
```

`Character.create`・`loadModel`・`loadPackage` は `signal`（`AbortSignal`）で取り消せます。描画の上限は `boy.setFps(30)` で後から変えられます。

## 外見を変える

`customization.json` を持つキャラクターは、パーツ・色・顔の形を変えられます。形式は [外見の編集の設計](../docs/v0.6/Appearance.md)、編集画面は [Creator](../creator/) にあります。

```ts
const human = await Character.create({ canvas, package: "/3Dmodels/human/character.json", catalog: "/3Dmodels/catalog.json" })
await human.appearance.setPart("hair", "hair-bob")
human.appearance.setMaterial("hair", { color: "#5a4238" })
human.appearance.setMorph("faceWidth", 0.3)
const saved = human.appearance.export({ version: 2 }) // ID と数値だけの JSON
await human.appearance.apply(saved)                   // すべて入るか、何も変わらないか
```

## 状態を渡して任せる（Session）

`createCharacterSession` は、あるべき状態をまとめて受け取り、差分だけをキャラクターに反映します。React などの UI からは、命令を順に呼ぶ代わりにこちらを使います。

```ts
import { createCharacterSession } from "ambit-character"

const session = createCharacterSession({ source: { package: "/3Dmodels/boy/character.json" }, activity: "Thinking" })
session.subscribe(() => console.log(session.getSnapshot().phase))
await session.mount(canvas)
session.update({ source: { package: "/3Dmodels/boy/character.json" }, activity: "Ready", fps: 30 })
session.dispose()
```

- `update` には毎回すべての状態を渡します。省いた項目は既定に戻ります。値が同じなら何もしません。
- `activity`・`paused`・`fps`・`profile`・`interactions` は、モデルや装備の読み込みを待たずにすぐ反映します。
- モデル・`assets`・`behaviors`・`accessories` はこの順に反映します。途中で状態が変わったら、要らなくなった読み込みをやめて最後の状態に合わせます。
- 1 つが失敗しても、ほかは続けます。失敗は `getSnapshot().failures` に並びます（`failure` はその先頭）。同じ失敗は、その項目（`assets`・`behaviors`・`accessories` はそのどれか）が変わるか `retry()` を呼ぶまで繰り返しません。
- `phase` は、最初の状態がすべて入ると `ready` になります。モデルを読めた後は、装備が失敗していても `character` を使えます。

## HTML の要素として置く（Web Component）

```html
<ambit-character src="/3Dmodels/boy/character.json" activity="Thinking" size="64"></ambit-character>
<script type="module">
  import { defineAmbitCharacter } from "ambit-character/web-component"
  defineAmbitCharacter()
</script>
```

属性は `src`・`activity`・`paused`・`fps`・`size`。`paused` は付いていれば止まります（`paused="false"` でも止まります）。`model`・`config`・`profile`・`assets`・`behaviors`・`behaviorPatches`・`accessories`・`interactions` は JavaScript のプロパティで渡します。`ambit-ready`・`ambit-error`・`ambit-statechange`・`ambit-event` を `CustomEvent` で知らせ、値は `detail` に入ります。ページから外すとキャラクターを破棄し、戻すと作り直します。

サンプルには [Soft Boy](../3Dmodels/boy/) を使っています。アプリに組み込むときは、別途 `character.json` と `model.glb` を同じ公開ディレクトリに配置してください。

React からは [`ambit-character-react`](../react/) の `AmbitCharacter` を使います。

## 構成

| 場所 | 中身 |
|---|---|
| `cpp/core` | 活動状態・チャンネル・割り込み・55 動作の曲線・Pose の合成（v0.1 §2、v0.3 §4〜§6）、Behavior の定義と実行（v0.2 §5〜§8）、Profile と Interaction の反応・追従（v0.3 §7・§8）。WebGL に依存しない |
| `cpp/appearance` | パーツ・色・顔の形。変形の頂点への焼き込みと、小物に覆われたときに隠すノード。WebGL に依存しない |
| `cpp/attachment` | Asset の寿命、Base と Behavior の 2 層、Rigid・Deform の変換、出現の演出（v0.2 §12〜§16）。WebGL に依存しない |
| `cpp/model` | cgltf による GLB の検査と解析、モーフの割り当て、Anchor の解決、境界箱 |
| `cpp/render` | `draw_list` が、何をどの順に描くかを決める（GPU に依存しない）。`renderer` は WebGL2、`sokol_renderer` は Metal・Direct3D 11・OpenGL への転送と描画 |
| `cpp/session` | 上の 3 つをまとめた 1 体分の状態。更新の順序、Asset の台帳、画面に収める範囲、描画に渡す値。WebGL に依存しない |
| `cpp/wasm` | TypeScript から呼ぶ C 関数。`Session` に WebGL2 の資源を足したもの |
| `cpp/scene` | 複数の個体と、その間で共有するメッシュ。GPU の API に依存しない。今はネイティブだけが使う |
| `cpp/package`・`cpp/surface` | ネイティブ用。パッケージとカタログの読み込み、描画先（[設計](../docs/native/Design.md)） |
| `cpp/api` | ブラウザ以外から使う C の関数（[C ライブラリ](native/README.md)） |
| `src` | TypeScript SDK。引数と設定の検証、Canvas・可視性・reduced motion の監視、フレームループ、イベント配信、Pointer Events の判定、パッケージの検査 |
| `src/session` | あるべき状態と実際の状態の差分の反映。UI の種類によらない |
| `src/web-component.ts` | `<ambit-character>` 要素。Session の薄い包み |
| `examples/basic` | 全動作・全状態・表情を試せるページ |
| `examples/accessories` | 帽子・メガネ・ヘッドホンの着せ替えと、Activity 連動の一時装着 |
| `examples/behavior-customization` | 状態ごとの定義を JSON で編集して上書きするページ |
| `examples/interactions` | Interaction・Profile・55 動作を試せるページ |
| `test` | ネイティブ・単体・ブラウザのテスト、球体とアクセサリーの GLB、テスト用のパッケージ |

## ビルドとテスト

Emscripten（`emcc` が PATH にあること）、CMake 3.24 以上、C++20 コンパイラ、Node.js 22、Chrome が必要です。glm と cgltf は CMake がコミットを固定して取得します。

    npm install
    npm run build          # dist/ に ESM・型定義・Wasm を出力
    npm test               # ネイティブ → 設定の単体 → ブラウザの順に実行

`npm run example` でローカルサーバーを起動し、表示された URL を開くとサンプルが動きます。

| テスト | 対象 |
|---|---|
| `npm run test:native` | v0.1 §6 の段階 2・3（動作の極値と終了、状態の切り替え、割り込み、通知の順序、GLB の読み込み）、v0.2 の Behavior の実行、Anchor、装着の層・変換・演出・Asset の寿命、v0.3 の 55 動作の終了と枠、眉、Profile、Interaction の合成と追従、Session、C ライブラリの引数・イベント・ABI |
| `npm run test:parity` | 同じ 1 分間の入力で、ネイティブと Wasm の姿勢・行列・イベント・Asset の解放が一致すること（`npm run test:native` の後に実行） |
| `npm run test:unit` | 設定ファイル・Behavior 定義・パッケージの URL 規則・Material と Dynamics の値の検査、検証コマンド、Session の反映の順序・競合・失敗・破棄 |
| `npm run test:browser` | v0.1 の段階 1・4・5、v0.2 の装着・着せ替え・モデル交換・コンテキスト復旧、v0.3 のポインター入力・Profile・カタログ・パッケージ、v0.4 の Fitting・Patch・Material・Dynamics・プリセット・画面外での停止・`validateAsset`。ヘッドレス Chrome で画素とイベントを検査し、スクリーンショットを `test/browser/output/` に保存。`ONLY=v0.4` のように名前で絞れる |

モデルの表示とまばたきのテストには Soft Boy（49,032 三角形）を使います。1 回の更新で進む時間は最大 0.1 秒なので、時間を測るテストは球体を使います。

動作を確かめたブラウザはヘッドレス Chrome だけです。npm パッケージとしての導入は `react/` の `npm run test:pack` で確かめています。`node test/browser/bench.mjs` はフレーム時間とモデル交換後のメモリを測ります（v0.3 設計書 §14 の数値は旧モデルの計測結果です）。`node test/browser/bench-v04.mjs` は体数・装備・Dynamics・半透明ごとのフレーム時間を測ります（結果は [v0.4 の計測結果](../docs/v0.4/Bench.md)）。

検証コマンドは、マニフェスト・Config・GLB を読み込み時と同じ規則で調べ、見つかった問題を 1 行ずつ出します。ブラウザでは `validateAsset` で同じ検査ができます。

    npx --no-install ambit-character-validate accessory.json --against character.json

`ambit-character` を入れたプロジェクトで実行します。入れずに使うときは `npx --package=ambit-character@<版> ambit-character-validate …` のようにパッケージ名を書いてください。書かないと、npx は同じ名前の別のパッケージを探します。

結果を外部の AI に渡してキャラクターを直す手順は [generation/](../generation/) にあります。

| 指定 | 内容 |
|---|---|
| `--against <character.json>` | アクセサリーがキャラクターに合うかも調べる |
| `--format json` | `validateAsset` の結果をそのまま標準出力に 1 回だけ出す。既定は `text` |
| `--local-only` | 入力ファイルのディレクトリの外と、ネットワークからは読まない。リンクの先も調べる。npx によるパッケージの取得は止めない |

終了コードは、エラーがなければ 0（警告だけでも 0）、エラーがあれば 1、使い方の誤りや検証できなかったときは 2 です。0.4.0 では、検証できなかったときも 1 でした。

esbuild でバンドルする場合は、`dist/runtime.wasm` をバンドルの隣に置いてください（Vite などは自動で含めます）。

`tools/make_sphere.py` は `test/fixtures/sphere.glb` を（`--faces` で目と眉のモーフ付きの `face-sphere.glb` を）、`tools/make_accessories.py ../3Dmodels/accessories` は [アクセサリー](../3Dmodels/accessories/) の GLB を、`tools/make_test_characters.py ../3Dmodels/test` は [テスト用キャラクター](../3Dmodels/test/) を作り直します。

## 依存ライセンス

[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)
