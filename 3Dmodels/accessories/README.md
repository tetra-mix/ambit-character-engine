# アクセサリー

[Soft Boy](../boy/) などに装着できるアクセサリーです。フォルダごとに [v0.4 の Package v2](../../docs/v0.4/Design.md#62-package-v2) の形（`accessory.json` と `model.glb`）になっています。`fit` があるので、ほかのキャラクターにも寸法に合わせた大きさで付きます。

| フォルダ | アンカー | スロット | Fitting の寸法 | Material |
|---|---|---|---|---|
| glasses | face | eyewear | eyeDistance | Frame・Lens |
| sunglasses | face | eyewear | eyeDistance | Frame・Lens |
| hat | head | headwear | headWidth | Hat・Band |
| headphones | head | headwear | headWidth | Band・Cup |

アクセサリーの基準寸法は高さ 968.946、目の間 342、頭の幅 800 です。Soft Boy は [character.json](../boy/character.json) で高さに対する寸法の比と、帽子・ヘッドホン用の補正を指定しています。v0.2 の [boy.json](../../docs/v0.2/boy.json) は `Head` ノードの座標系を使います。

[round-glasses.json](round-glasses.json) は v0.2 形式の設定ファイルの例です（glasses/model.glb を使う）。

帽子の `accessory.json` は `packageVersion` 2 で、`"covers": ["scalp"]` を持ちます。髪のパーツは、これを見て帽子の下になる部分を隠します（[外見の編集の設計](../../docs/v0.6/Appearance.md)）。

## 再生成

[runtime/tools/make_accessories.py](../../runtime/tools/make_accessories.py) が単純な図形（輪・円柱・円盤）から各フォルダの `model.glb` を書き出します。同じ Material 名の部品は 1 つの Material を共有します。`accessory.json` は手で管理しています。リポジトリのルートから実行します。

    python3 runtime/tools/make_accessories.py 3Dmodels/accessories
