# アクセサリー

猫のモデル（[SoftCat.glb](../cat/SoftCat.glb)）に合わせた大きさのアクセサリーです。各 GLB の原点は [cat.json](../../docs/v0.2/cat.json) のアンカーに重なる位置にあります。

| ファイル | アンカー | スロット |
|---|---|---|
| glasses.glb | face | eyewear |
| sunglasses.glb | face | eyewear |
| hat.glb | head | headwear |
| headphones.glb | head | headwear |

[round-glasses.json](round-glasses.json) は glasses.glb を使う設定ファイルの例です。

## 再生成

[runtime/tools/make_accessories.py](../../runtime/tools/make_accessories.py) が単純な図形（輪・円柱・円盤）から GLB を書き出します。リポジトリのルートから実行します。

    python3 runtime/tools/make_accessories.py 3Dmodels/accessories
