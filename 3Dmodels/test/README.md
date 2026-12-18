# テスト用キャラクター

アクセサリーの Fitting を確かめるための、形と寸法の違う 2 体です（[v0.4 設計書 §17](../../docs/v0.4/Design.md#17-テストモデル)）。どちらも Character Package（`character.json`）で、Config v4 の `measurements` とアンカーを持ちます。

| | round | wide |
|---|---|---|
| 形 | 球に近い頭と胴 | 横に広い頭 |
| GLB の高さ | 1 | 240 |
| eyeDistance | 0.32 | 0.5 |
| headWidth | 0.62 | 0.98 |
| アンカー | head・face・ear.left・ear.right | head・face・neck |

## 再生成

リポジトリのルートから実行します。

    python3 runtime/tools/make_test_characters.py 3Dmodels/test
