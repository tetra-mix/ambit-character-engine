# 猫のアバター

![正面・斜め・右側面](Preview.png)

[GLB モデル](SoftCat.glb) · [Blender 編集用データ](SoftCat.blend) · [生成コード](generator/) · [表情設定例](../../docs/v0.1/cat.json)

SoftCat.blend は照明込みの編集用、SoftCat.glb は PBR と頂点カラー対応のビューア用です。Blink がまばたきです。頭と両耳を同じメッシュにしたため、耳を独立して動かすには頂点グループなどを設定してください。

## 再生成

リポジトリのルートから実行してください。出力先は generator 内です。配布用のファイルは上書きしません。

Debian 13 x86_64、G++ 14、libopenvdb10.0t64、libtbb12、libimath-3-1-29、Blender 4.3.2、Python 3、curl の環境で以下を順に実行します。

    cd 3Dmodels/cat/generator
    bash setup.sh
    bash build.sh
    python3 topology.py
    bash render.sh

cat.cpp で頭部と耳の形状を滑らかにつなぎ、OpenVDB と libigl でメッシュを書き出します。topology.py は頂点数・三角形数・連結成分数を表示します。finish.py で色・顔パーツ・照明・まばたきを作り、merge.py でアニメーションを統合し、verify.py で GLB を読み直します。

目の中心と正面の幅・高さは前版と同じです。finish.py の surface と eye_z で左右の目の奥行きを定義し、まばたき中も同じ曲面に沿わせています。正面幅は88、側面幅は74.8、高さは226（モデルを縮小する前の座標）。Glint.L / Glint.R が反射、Eye.L / Eye.R が黒目です。

## 配布モデルの検証

この README があるディレクトリで以下を実行すると、同梱の GLB を Blender に読み込み、左右の目と反射のモーフが開閉して元に戻ることを確認できます。

    blender -b --python-exit-code 1 -P generator/verify.py
