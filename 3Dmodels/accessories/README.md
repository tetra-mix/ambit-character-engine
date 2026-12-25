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

## human-v1 の小物

[human-v1](../human/) の絵柄に合わせた 19 種です。寸法は `human-v1` に合わせてあり、`Main` が色を選ぶための Material です。`top` に付くものは、髪の高さに合わせて上下します。

| フォルダ | 名前 | アンカー | スロット | Material |
|---|---|---|---|---|
| beanie | ニットぼう | head | headwear | Main・Trim |
| beret | ベレーぼう | head | headwear | Main |
| cap | キャップ | head | headwear | Main・Trim |
| straw-hat | むぎわらぼうし | head | headwear | Main・Trim |
| santa-hat | サンタぼうし | head | headwear | Main・Trim |
| party-hat | とんがりぼうし | top | headwear | Main・Trim |
| crown | おうかん | top | headwear | Main・Trim |
| flower-crown | はなかんむり | head | headwear | Main・Trim・Leaf |
| ribbon | リボン | top | headwear | Main |
| cat-ears | ねこみみ | top | headwear | Main・Trim |
| sprout | ふたば | top | headwear | Main |
| soft-headphones | ヘッドホン | head | headwear | Main・Trim・Pad |
| round-glasses | まるめがね | face | eyewear | Main |
| square-glasses | しかくめがね | face | eyewear | Main |
| soft-sunglasses | サングラス | face | eyewear | Main・Lens |
| star-glasses | ほしめがね | face | eyewear | Main |
| scarf | マフラー | neck | neckwear | Main・Trim |
| bow-tie | ちょうネクタイ | neck | neckwear | Main |
| bell | すず | neck | neckwear | Main・Gold |

形は [../human/generator/wear.py](../human/generator/wear.py) のコードから作ります。`accessory.json` も書き出すので、手で直しません。

    cd 3Dmodels/human/generator && python3 build.py wear

## 再生成

[runtime/tools/make_accessories.py](../../runtime/tools/make_accessories.py) が単純な図形（輪・円柱・円盤）から各フォルダの `model.glb` を書き出します。同じ Material 名の部品は 1 つの Material を共有します。`accessory.json` は手で管理しています。リポジトリのルートから実行します。

    python3 runtime/tools/make_accessories.py 3Dmodels/accessories
