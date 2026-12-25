# Ambit Character Engine

Web アプリから 3D キャラクターの動作や表情を制御する TypeScript ライブラリです。Rust / WebAssembly と WebGPU（使えないブラウザでは WebGL2）を使い、アプリの活動状態に合わせてキャラクターが自律的に振る舞います。

## 実装

[runtime/](runtime/) に TypeScript SDK と Rust のランタイムがあります。ビルドとテストの方法は [runtime/README.md](runtime/README.md) を参照してください。React 用のコンポーネントは [react/](react/) にあります。ブラウザ以外のアプリから使う C ライブラリ（姿勢の計算と、Metal・Direct3D 12・Vulkan などでの描画）は [runtime/native/](runtime/native/) にあります。設計は [docs/native/Design.md](docs/native/Design.md)、ランタイム全体の土台と独自の表情は [docs/architecture/Design.md](docs/architecture/Design.md) です。

## キャラクターを編集する

[Ambit Creator](creator/) は、髪や目などのパーツ、色、顔の形、小物を画面で選び、組み合わせを JSON に保存するアプリです。パーツと保存データの形は [着せ替えの設計書](docs/v0.6/Appearance.md) にあります。

## 外部の AI でキャラクターを作る

[generation/](generation/) に、Claude や ChatGPT などに渡すプロンプトと、受け取った GLB を検証して直す手順があります。

## チャットのサンプル

[Ambit Chat](examples/chat/) は assistant-ui と Ambit を組み合わせた React アプリです。男の子のモデル Soft Boy が、応答待ちや回答中に動きます。顔を押すとメガネや小物を試着して保存できます。API キーなしで動くデモと、OpenAI 互換 API に接続するモードがあります。

## v0.5 設計資料

あるべき状態を渡すだけで差分が反映される Session と、その上の React コンポーネント・Web Component を追加する版です。

- [設計書](docs/v0.5/Design.md)
- [TypeScript 公開 API](docs/v0.5/index.d.ts)

## v0.4 設計資料

アクセサリーをキャラクター間で共有できるようにし（寸法に合わせた大きさ、キャラクターごとの補正）、色の変更、揺れ、Behavior の部分変更、装備の保存と復元、検証を追加する版です。

- [設計書](docs/v0.4/Design.md)
- [セルフレビューの指摘と反映箇所](docs/v0.4/Review.md)
- [TypeScript 公開 API](docs/v0.4/index.d.ts)
- [計測結果](docs/v0.4/Bench.md)
- [オフライン閲覧用 HTML](docs/v0.4/Design.html)

## v0.3 設計資料

動作を 55 種類に増やし、キャラクターの個性（Profile）、クリックやホバーへの反応（Interaction）、配布形式（Asset Package）、React コンポーネントを追加した版です。

- [設計書](docs/v0.3/Design.md)
- [セルフレビューの指摘と反映箇所](docs/v0.3/Review.md)
- [TypeScript 公開 API](docs/v0.3/index.d.ts)
- [オフライン閲覧用 HTML](docs/v0.3/Design.html)

## v0.2 設計資料

Behavior のカスタマイズ（状態ごとの動きの上書き）と、アクセサリーの装着（Anchor・Slot・着せ替え）を追加した版です。

- [設計書](docs/v0.2/Design.md)
- [セルフレビューの指摘と反映箇所](docs/v0.2/Review.md)
- [TypeScript 公開 API](docs/v0.2/index.d.ts)
- [Soft Boy の Anchor 設定例](docs/v0.2/boy.json)
- [オフライン閲覧用 HTML](docs/v0.2/Design.html)

## v0.1 設計資料

- [設計書](docs/v0.1/Design.md)
- [セルフレビューの指摘と反映箇所](docs/v0.1/Review.md)
- [TypeScript 公開 API](docs/v0.1/index.d.ts)
- [Soft Boy の表情設定例](docs/v0.1/boy.json)
- [全 55 動作・11 活動状態の対応計画](docs/v0.1/coverage.csv)
- [オフライン閲覧用 HTML](docs/v0.1/Design.html)（ダウンロードしてブラウザで開けます）

パッケージ名と API は仮称です。

## 3D モデル

[Soft Boy](3Dmodels/boy/) は黒髪の男の子のアバターです。ランタイムの全サンプルで使用しています。[キャラクター設定](3Dmodels/boy/character.json) と [GLB](3Dmodels/boy/model.glb) を同じディレクトリに置いて読み込めます。

![Soft Boy の正面・斜め・右側面](3Dmodels/boy/Preview.png)

[Blender ファイル](3Dmodels/boy/SoftBoy.blend) · [生成コード](3Dmodels/boy/generator/) · [アクセサリー](3Dmodels/accessories/)

[human-v1](3Dmodels/human/) は、髪・目・顔の形・色を組み合わせられる人間型のモデルです。[交換パーツ](3Dmodels/parts/) は 89 種類あります。
