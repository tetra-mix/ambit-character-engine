# アクセサリー

猫のモデル（[SoftCat.glb](../cat/SoftCat.glb)）を基準に作ったアクセサリーです。フォルダごとに [v0.4 の Package v2](../../docs/v0.4/Design.md#62-package-v2) の形（`accessory.json` と `model.glb`）になっています。`fit` があるので、ほかのキャラクターにも寸法に合わせた大きさで付きます。

| フォルダ | アンカー | スロット | Fitting の寸法 | Material |
|---|---|---|---|---|
| glasses | face | eyewear | eyeDistance | Frame・Lens |
| sunglasses | face | eyewear | eyeDistance | Frame・Lens |
| hat | head | headwear | headWidth | Hat・Band |
| headphones | head | headwear | headWidth | Band・Cup |

基準の値は猫の Head ノードの空間で測ったものです（高さ 968.946、目の間 342、頭の幅 800）。各 GLB の原点は [cat.json](../../docs/v0.2/cat.json) のアンカーに重なる位置にあります。

[round-glasses.json](round-glasses.json) は v0.2 形式の設定ファイルの例です（glasses/model.glb を使う）。

## 再生成

[runtime/tools/make_accessories.py](../../runtime/tools/make_accessories.py) が単純な図形（輪・円柱・円盤）から各フォルダの `model.glb` を書き出します。同じ Material 名の部品は 1 つの Material を共有します。`accessory.json` は手で管理しています。リポジトリのルートから実行します。

    python3 runtime/tools/make_accessories.py 3Dmodels/accessories
