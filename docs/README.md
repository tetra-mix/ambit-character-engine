# 設計資料

使い方は[ドキュメントサイト](https://tetra-mix.github.io/ambit-character-engine/)にあります。ここには、どう作ったかと、その理由を残しています。

いまの動きを知りたいときは、「いまの設計」から読んでください。版ごとの資料は、その版を作ったときの設計で、後の版で変わったところがあります。

## いまの設計

| 資料 | 中身 |
|---|---|
| [ランタイムの土台](architecture/Design.md) | Rust と wgpu の構成、状態と描画の分け方、独自の表情 |
| [外見の編集](v0.6/Appearance.md) | パーツ、色、顔の形、保存データの形式 |
| [ネイティブ描画](native/Design.md) | C ライブラリ、複数体の描画、透過した窓 |

## 版ごとの設計

| 版 | 足したもの | 資料 |
|---|---|---|
| v0.5 | あるべき状態を渡す Session、React コンポーネント、Web Component | [設計書](v0.5/Design.md)・[API](v0.5/index.d.ts) |
| v0.4 | 寸法に合わせた小物、色の変更、揺れ、装備の保存、検証 | [設計書](v0.4/Design.md)（[HTML](v0.4/Design.html)）・[レビュー](v0.4/Review.md)・[API](v0.4/index.d.ts)・[計測結果](v0.4/Bench.md) |
| v0.3 | 55 種類の動作、個性、クリックやホバーへの反応、配布形式 | [設計書](v0.3/Design.md)（[HTML](v0.3/Design.html)）・[レビュー](v0.3/Review.md)・[API](v0.3/index.d.ts) |
| v0.2 | 状態ごとの動きの上書き、小物の装着 | [設計書](v0.2/Design.md)（[HTML](v0.2/Design.html)）・[レビュー](v0.2/Review.md)・[API](v0.2/index.d.ts)・[Soft Boy の設定例](v0.2/boy.json) |
| v0.1 | 最初の版 | [設計書](v0.1/Design.md)（[HTML](v0.1/Design.html)）・[レビュー](v0.1/Review.md)・[API](v0.1/index.d.ts)・[Soft Boy の設定例](v0.1/boy.json)・[動作と活動状態の対応](v0.1/coverage.csv) |
