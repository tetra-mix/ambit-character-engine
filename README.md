# Ambit Character Engine

Web アプリから 3D キャラクターの動作や表情を制御する TypeScript ライブラリです。C++ / WebAssembly と WebGL2 を使い、アプリの活動状態に合わせてキャラクターが自律的に振る舞います。

## 実装

[runtime/](runtime/) に TypeScript SDK と C++ / Wasm のランタイムがあります。ビルドとテストの方法は [runtime/README.md](runtime/README.md) を参照してください。

## v0.1 設計資料

- [設計書](docs/v0.1/Design.md)
- [セルフレビューの指摘と反映箇所](docs/v0.1/Review.md)
- [TypeScript 公開 API](docs/v0.1/index.d.ts)
- [猫モデルの表情設定例](docs/v0.1/cat.json)
- [全 55 動作・11 活動状態の対応計画](docs/v0.1/coverage.csv)
- [オフライン閲覧用 HTML](docs/v0.1/Design.html)（ダウンロードしてブラウザで開けます）

パッケージ名と API は仮称です。

## 3D モデル

[猫のアバターと生成コード](3Dmodels/cat/)を収録しています。設計書の表情設定例に対応するモデルです。

![猫の正面・斜め・右側面](3Dmodels/cat/Preview.png)
