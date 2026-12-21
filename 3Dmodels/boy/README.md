# Soft Boy

![正面・斜め・右側面](Preview.png)

[キャラクター設定](character.json) · [GLB](model.glb) · [Blender](SoftBoy.blend) · [生成コード](generator/)

髪と両耳を含む頭部アバターです。+Y が上、+Z が正面で、12 メッシュ、49,032 三角形です。髪と耳の陰影に頂点カラーを使っています。プレビューは Blender で描画したもので、Ambit の照明とは異なります。

## Ambit で使う

`character.json` と `model.glb` を同じディレクトリで配信します。リポジトリのサンプルは次のパスを使います。

```ts
import { Character } from "ambit-character"

const boy = await Character.create({ canvas, package: "/3Dmodels/boy/character.json" })
boy.play("Wink")
```

- 左右の `Eye` と `Glint` の `Blink` を連動させています。左右は本人から見た向きです。
- 帽子とヘッドホンは `head`、メガネとサングラスは `face` に装着します。ほかに `ear.left`、`ear.right`、`neck`、`front`、`back` があります。
- `measurements` の長さはモデルの高さを 1 とした比です。`Head` は旧形式のアクセサリーのための座標系で、メッシュは持ちません。[v0.1 の表情設定](../../docs/v0.1/boy.json) と [v0.2 のアンカー設定](../../docs/v0.2/boy.json) もあります。

[ランタイムのビルド](../../runtime/README.md) 後、リポジトリのルートで配布モデルを検証できます。

```sh
node runtime/bin/validate.mjs 3Dmodels/boy/character.json
cd 3Dmodels/boy
blender -b --python-exit-code 1 -P generator/verify.py
```

## 再生成

Debian 13 x86_64、G++ 14、Python 3.12、Blender 4.3.2、curl、dpkg-deb、libopenvdb10.0t64、libtbb12、libimath-3-1-29 を使用します。リポジトリのルートから実行すると、配布モデルを残したまま `generator/boy/` に出力します。

```sh
cd 3Dmodels/boy/generator
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements.txt
bash setup.sh
bash build.sh
blender -b --python-exit-code 1 -P verify.py
bash render.sh
```

`sculpt.cpp` と `surface.cpp` は髪の形状を作り、OpenVDB と libigl でメッシュにします。`features.py` と `mesh.py` が顔の形とパーツ、`package.py` がまばたきと装着位置、`shade.py` が頂点カラーを生成します。形状を変えた後は、必要に応じて v0.2 のアンカー座標も更新してください。

生成した各メッシュの閉じた形状と、まばたきの途中を含む自己交差は次の手順で確認できます。

```sh
python3 -m pip install pymeshlab==2025.7.post1
python3 check.py
```
