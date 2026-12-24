# human-v1

![パーツと色の組み合わせの例](Preview.png)

髪・目・眉・鼻・口・ほおを交換でき、顔の形と色を変えられる人間型の頭部です。素体は `model.glb`、交換パーツは [../parts/](../parts/) にあります。写真は Ambit 0.4.0 で描画しました。

| ファイル | 中身 |
|---|---|
| `character.json` | 素体のパッケージ（Package v2）。装備の接続点と寸法 |
| `customization.json` | スロット、顔の変形、色の見本、顔の形のプリセット 14 種 |
| `looks/*.json` | 組み合わせの例 16 体（外見プリセット v2） |

`character.json` の Package v2 とパーツを読めるのは、外見編集に対応した版だけです。対応していない版で使うときは、`generator/compose.py` で 1 つの GLB にまとめます。

## パーツの約束

- 単位は頭の幅が約 2。+Y が上、+Z が正面、原点は頭の中心。パーツは素体と同じ座標で作り、位置合わせはしない。左右は本人から見た向き（`.L` が +X）。
- 目の中心は (±0.37, -0.24)、口は y = -0.575、鼻は y = -0.415。頭の表面の式は `generator/shape.py` の `head`。
- 顔の変形はモーフターゲット `FaceWidth`・`FaceLength`・`JawWidth`・`ChinPoint`・`CheekFull`・`CrownHeight`。重みは -1〜1 で、0 が元の形。どのパーツも `shape.py` の同じ式から差分を作るので、一緒に動く。ターゲットがないパーツは、その変形で動かない。
- `EarSize`・`EarPoint` は耳だけ、`EyeSize` は目だけ、`EyeSpacing`・`EyeHeight` は目と眉だけにある。
- まばたきは目の全ノードの `Blink`、眉上げは眉の `BrowUp`。`part.json` の `expressions` に書く。
- 色はマテリアル名で決まる: `Skin` `Hair` `Brow` `Iris` `Cheek` `Mouth`（変えられる色）、`EyeWhite` `EyeLine` `Glint` `MouthInner` `Tongue` `Teeth`。頂点カラーは灰色の陰影だけ。
- 髪は y = 0.52 で `Hair` と `HairTop` に分かれる。`covers` に `scalp` を持つ装備（帽子）を付けると `under` の指定で `HairTop` を隠し、切り口は帽子のつばが覆う。

## 作り直す

Python 3.13 で動きます。形はすべてコードから作り、外部の素材は使っていません。

```sh
cd 3Dmodels/human/generator
pip install -r requirements.txt
python3 build.py                 # 全部（4 コアで約 40 秒）
python3 build.py hair:bob eyes   # 一部だけ
python3 check.py ../../../runtime/bin/validate.mjs
PLAYWRIGHT=<playwright を入れたフォルダ> python3 preview.py ../../../runtime/dist /tmp/sheets <日本語フォント.ttf>
```

`check.py` は、名前と表情の割り当て、それぞれの変形を -1 と 1 にしたときと全プリセットで目や口が頭に埋まらないことを確かめます。

- 髪型を足す: `hair.py` に関数を書き、`STYLES` に足す。
- 目・眉・口・鼻・ほおを足す: `face.py` の各関数の辞書に足す。
- 顔の形・色・組み合わせの例を足す: `looks.py`。
