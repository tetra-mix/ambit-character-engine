# human-v1

![パーツと色の組み合わせの例](Preview.png)

髪・目・眉・鼻・口・ほおを交換でき、顔の形と色を変えられる人間型の頭部です。頭・耳・ほお・既定の目と髪は [Soft Boy](../boy/) と同じ形で、ほかのパーツも同じ絵柄にそろえています。素体は `model.glb`、交換パーツは [../parts/](../parts/) にあります。写真は、パーツを 1 つの GLB にまとめて Ambit 0.4.0 で描画しました。

| ファイル | 中身 |
|---|---|
| `character.json` | 素体のパッケージ（Package v2）。独自の表情、装備の接続点と寸法 |
| `customization.json` | スロット、顔の変形、色の見本、顔の形のプリセット 14 種 |
| `looks/*.json` | 組み合わせの例 16 体（外見プリセット v2） |

`character.json` の Package v2 とパーツを読めるのは、外見編集に対応した版だけです。対応していない版で使うときは、`generator/compose.py` で 1 つの GLB にまとめます。

## パーツの約束

- 単位は Soft Boy の彫刻の 160 が 1 で、頭の幅は約 1.7。+Y が上、+Z が正面、原点は頭の中心。パーツは素体と同じ座標で作り、位置合わせはしない。左右は本人から見た向き（`.L` が +X）。
- 目の中心は (±0.366, -0.356)、ほおは (±0.5, -0.606)、口は y = -0.62、鼻は y = -0.5。頭の形は `../boy/generator/features.py` の `head`。
- 顔の変形はモーフターゲット `FaceWidth`・`FaceLength`・`JawWidth`・`ChinPoint`・`CheekFull`・`CrownHeight`。重みは -1〜1 で、0 が元の形。どのパーツも `shape.py` の同じ式から差分を作るので、一緒に動く。ターゲットがないパーツは、その変形で動かない。
- `EarSize`・`EarPoint` は耳だけ、`EyeSize` は目だけ、`EyeSpacing`・`EyeHeight` は目と眉だけにある。
- まばたきは目の全ノードの `Blink`、眉上げは眉の `BrowUp`。`part.json` の `expressions` に書く。
- 目が決めるのは、ふだんの形だけ。独自の表情（下の表）は、どの目・眉でも同じ形になる。線の目も、開く表情では開く。
- 目の形が変わる表情は一度に 1 つだけ使う。その間は、`character.json` の `overrideBlink` でまばたきを弱めている。`blush` と `munch` は目を変えないので、ほかの表情に重ねられる。
- `smile`・`surprise`・`worry` のほかの表情の口は、素体が持つ。ふだんは肌の下に隠れ、表情が出るときだけ表に出る。だから口のパーツがない顔でも同じ表情になる。口のパーツは、その間は頭の中へ引っ込む（ターゲットの中身は全部同じで、GLB では 1 つを共有する）。涙と、赤くなったほおも素体が持つ。

| 表情 | 見た目 |
|---|---|
| `smile` `surprise` `worry` | 笑顔、おどろき、困り顔 |
| `sparkle` `proud` `scared` `sly` | わくわく、得意げ、びくびく、いたずら顔 |
| `drowsy` `pout` `flat` `teary` `yawn` | 眠そう、むすっと、ジト目、涙目、あくび |
| `blush` `munch` | ほおが赤い、もぐもぐ（重みを上げ下げすると噛む） |

ターゲットの名前は、頭文字を大文字にしたもの。
- 色はマテリアル名で決まる: `Skin` `Hair` `Brow` `Iris` `Cheek` `Mouth`（変えられる色）、`EyeWhite` `EyeLine` `Glint` `MouthInner` `Tongue` `Teeth` `Tear`。頂点カラーは陰影だけで、肌には少し赤みを付ける。色が目立つ目は、GLB に自分の `Iris` の初期色を持つ。
- 髪は y = 0.08 で `Hair` と `HairTop` に分かれる。`covers` に `scalp` を持つ装備（帽子）を付けると `under` の指定で `HairTop` を隠し、代わりに、頭に沿わせた `HairTucked` を出す。
- 髪の `raise` の `top` は、髪のない頭から髪の表面までの高さ。王冠やリボンが、どの髪型でも髪の上に載る。

## 作り直す

Python 3.13 で動きます。形はすべてコードから作り、外部の素材は使っていません。

```sh
cd 3Dmodels/human/generator
pip install -r requirements.txt
python3 build.py                 # 全部（4 コアで約 40 秒。`catalog.json` の一覧も作る）
python3 build.py hair:bob eyes   # 一部だけ
python3 check.py ../../../runtime/bin/validate.mjs   # runtime を先にビルドする
PLAYWRIGHT=<playwright を入れたフォルダ> python3 preview.py ../../../runtime/dist /tmp/sheets <日本語フォント.ttf>
```

`check.py` は、名前と表情の割り当て、それぞれの変形を -1 と 1 にしたときと全プリセットで、どの表情でも目や口が頭に埋まらないことを確かめます。検証器を渡すと、全パーツと組み合わせの例も検証します。

- 髪型を足す: `hair.py` に関数を書き、`STYLES` に足す。
- 目・眉・口・鼻・ほおを足す: `face.py` の各関数の辞書に足す。
- 小物を足す: `wear.py` に関数を書き、`THINGS` に足す。`python3 build.py wear:beanie` で 1 つだけ作れる。
- 顔の形・色・組み合わせの例を足す: `looks.py`。
