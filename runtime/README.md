# @character/runtime

[設計書 v0.1](../docs/v0.1/Design.md) と [v0.2](../docs/v0.2/Design.md) の実装です。Canvas と GLB を渡すと、活動状態に合わせてキャラクターが動きます。パッケージ名は仮称です。

```ts
import { Character } from "@character/runtime"

const cat = await Character.create({ canvas, model: "/cat.glb", config: "/cat.json" })
cat.setActivity("Thinking")
cat.play("Wink")

await cat.accessories.preload({ id: "hat", model: "/hat.glb", anchor: "head", slot: "headwear" })
await cat.accessories.equip("headwear", { asset: "hat" })
cat.behaviors.override("Searching", { onEnter: { mode: "sequence", animations: [{ animation: "CuriousTilt" }] } })
```

## 構成

| 場所 | 中身 |
|---|---|
| `cpp/core` | 活動状態・チャンネル・割り込み・動作曲線・Pose の合成（v0.1 §2）、Behavior の定義と実行（v0.2 §5〜§8）。WebGL に依存しない |
| `cpp/attachment` | Asset の寿命、Base と Behavior の 2 層、Rigid・Deform の変換、出現の演出（v0.2 §12〜§16）。WebGL に依存しない |
| `cpp/model` | cgltf による GLB の検査と解析、モーフの割り当て、Anchor の解決、境界箱 |
| `cpp/render` | WebGL2 への転送と描画。不透明の後に半透明を描く |
| `cpp/wasm` | TypeScript から呼ぶ C 関数 |
| `src` | TypeScript SDK。引数と設定の検証、Canvas・可視性・reduced motion の監視、フレームループ、イベント配信 |
| `examples/basic` | 全動作・全状態・表情を試せるページ |
| `examples/accessories` | 帽子・メガネ・ヘッドホンの着せ替えと、Activity 連動の一時装着 |
| `examples/behavior-customization` | 状態ごとの定義を JSON で編集して上書きするページ |
| `test` | ネイティブ・単体・ブラウザのテスト、球体とアクセサリーの GLB |

## ビルドとテスト

Emscripten（`emcc` が PATH にあること）、CMake 3.24 以上、C++20 コンパイラ、Node.js 22、Chrome が必要です。glm と cgltf は CMake がコミットを固定して取得します。

    npm install
    npm run build          # dist/ に ESM・型定義・Wasm を出力
    npm test               # ネイティブ → 設定の単体 → ブラウザの順に実行

`npm run example` でローカルサーバーを起動し、表示された URL を開くとサンプルが動きます。

| テスト | 対象 |
|---|---|
| `npm run test:native` | v0.1 §6 の段階 2・3（36 動作の極値と終了、状態の切り替え、割り込み、通知の順序、GLB の読み込み）と、v0.2 の Behavior の実行、Anchor、装着の層・変換・演出・Asset の寿命 |
| `npm run test:unit` | 設定ファイルと Behavior 定義の検査 |
| `npm run test:browser` | v0.1 の段階 1・4・5 と、v0.2 の装着・着せ替え・モデル交換・コンテキスト復旧。ヘッドレス Chrome で画素とイベントを検査し、スクリーンショットを `test/browser/output/` に保存 |

ヘッドレス Chrome は GPU を使わないため、約 95 万三角形の猫は 3 fps ほどで描かれます。1 回の更新で進む時間は最大 0.1 秒なので、時間を測るテストは球体を使います。

設計書 §6 の段階 6 のうち、確認したのはヘッドレス Chrome だけです。Safari・Firefox・Edge・iOS Safari・Android Chrome と、npm パッケージとして別アプリに導入する確認はまだ行っていません。

`tools/make_sphere.py` は `test/fixtures/sphere.glb` を、`tools/make_accessories.py test/fixtures/accessories` はアクセサリーの GLB を作り直します。

## 依存ライセンス

[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)
