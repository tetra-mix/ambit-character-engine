# Ambit Character Engine

アプリの中に、生きているように動く 3D キャラクターを置くためのエンジンです。

アプリが「考え中」と伝えると、キャラクターは首を傾け、間を置いて周りを見回します。終わったと伝えれば、正面に戻って軽く跳ねます。まばたきや呼吸、仕草の順番は Ambit が決めるので、アプリが動きを 1 つずつ指示する必要はありません。

*Ambit is a 3D character engine for apps. Tell it what your app is doing, and the character acts it out. Rust + wgpu, for the web (WebGPU / WebGL2) and native apps (C API). The documentation is in Japanese.*

![髪、目、顔の形、色を組み合わせた 16 人のキャラクター](3Dmodels/human/Preview.png)

## できること

- **状態を渡すだけで動く。** 考え中、検索中、作業中などの状態に合わせて、55 種類の動作から選んで動きます。
- **見た目を組み合わせられる。** 102 個のパーツ、色、顔の形、帽子やメガネなどの小物を選び、JSON に保存できます。
- **触ると反応する。** クリックやホバーに反応し、ポインターを目で追います。
- **Web でもデスクトップでも使える。** ブラウザでは WebGPU で、使えなければ WebGL2 で描きます。デスクトップアプリからは C ライブラリで、透過した窓にも描けます。

使い方は[ドキュメントサイト](https://tetra-mix.github.io/ambit-character-engine/)にあります。ページの中で、キャラクターを動かして試せます。

## 試す

Node.js 22 と Rust（[rustup](https://rustup.rs/)）が必要です。

```sh
git clone https://github.com/tetra-mix/ambit-character-engine.git
cd ambit-character-engine/runtime
rustup target add wasm32-unknown-unknown
npm ci
npm run build
npm run example
```

表示された URL をブラウザで開くと、すべての動作と状態を試せます。

見た目を編集する画面は [Ambit Creator](creator/)、チャットに組み込んだ例は [Ambit Chat](examples/chat/) にあります。デスクトップの例も含めた一覧は [examples/](examples/) にあります。

## アプリに組み込む

```ts
import { Character } from "ambit-character"

const boy = await Character.create({ canvas, package: "/3Dmodels/boy/character.json" })
boy.setActivity("Thinking")
boy.play("Wink")
```

React では、コンポーネントを置くだけです。

```tsx
import { AmbitCharacter } from "ambit-character-react"

<AmbitCharacter package="/3Dmodels/boy/character.json" activity="Thinking" size={200} />
```

`character.json` と `model.glb` は、アプリの公開フォルダに同じ並びで置いてください。

npm にある `ambit-character` 0.4.0 は古い版で、ここに書いた機能の一部がなく、MIT ライセンスでもありません。新しい版を出すまでは、上の手順でビルドしたフォルダを `npm install <このリポジトリ>/runtime` で入れてください。

## 中を見る

| 場所 | 中身 |
|---|---|
| [runtime/](runtime/) | エンジン本体（Rust）と TypeScript の SDK。使い方、ビルド、テスト |
| [runtime/native/](runtime/native/) | デスクトップアプリなどから使う C ライブラリ |
| [react/](react/) | React のコンポーネント |
| [creator/](creator/) | 見た目を編集する画面 |
| [examples/](examples/) | 動かして見る例。ブラウザ、チャットアプリ、デスクトップ |
| [3Dmodels/](3Dmodels/) | キャラクター、パーツ、小物 |
| [generation/](generation/) | 自分のキャラクターを、外部の AI を使って作る手順 |
| [site/](site/) | ドキュメントサイト |
| [docs/](docs/) | 設計資料 |

まだ 1.0 の前で、API は変わることがあります。動作は、ヘッドレスの Chrome と、Linux・macOS・Windows の自動テストで確かめています。ほかのブラウザでは確かめていません。

## ライセンス

[MIT](LICENSE) です。3D モデルには CC0-1.0 のものもあります（[一覧](3Dmodels/README.md)）。依存ライブラリの表記は [THIRD_PARTY_LICENSES.md](runtime/THIRD_PARTY_LICENSES.md) にあります。
