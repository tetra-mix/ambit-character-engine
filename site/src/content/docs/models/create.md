---
title: 自分のキャラクターを作る
description: Ambit で動く 3D モデルの条件と、確かめ方です。
---

Ambit で動くモデルは、Blender などで作れます。リポジトリには、Claude や ChatGPT などの AI に頼んで作るための[依頼文と手順](https://github.com/tetra-mix/ambit-character-engine/tree/main/generation)もあります。

## モデルの条件

| 項目 | 条件 |
|---|---|
| 形式 | glTF 2.0 のバイナリ（`.glb`）。256 MiB まで |
| 向き | 上が +Y、正面が +Z。大きさの単位は自由 |
| 面 | 三角形だけ。`POSITION` と `NORMAL` が要る |
| 色 | Material の `baseColorFactor` か、頂点カラー |
| 使えないもの | テクスチャ、骨（スキン）、圧縮などの必須の拡張、sparse accessor |

GLB に入れたアニメーションは再生されません。体の動きは Ambit が作ります。

三角形の数に決まりはありません。参考に、Soft Boy は約 49,000 です。

## まばたきを付ける

1. 目のモデルに、閉じた形のモーフターゲット（Blender ではシェイプキー）を作ります。0 が開いた目、1 が閉じた目です。
2. [`character.json`](../package/#expressions) の `blinkLeft` と `blinkRight` に、ノードとターゲットの名前を書きます。左右は、キャラクター本人から見た向きです。

目にハイライトの部品があるなら、それも一緒に書きます。書き忘れると、目を閉じてもハイライトだけが残ります。

眉があれば、上げた形を作って `browLeft` と `browRight` に書きます。なければ、書かなくて構いません。1 つのノードに結び付けられるターゲットは 4 つまでです。

## 確かめる

[検証コマンド](../../reference/validate/)は、読み込むときと同じ規則でファイルを調べます。

```sh
node ambit-character-engine/runtime/bin/validate.mjs character.json
```

エラーがなくなったら、表示して目で確かめます。

```ts
const mine = await Character.create({ canvas, package: "/characters/my-character/character.json" })
console.log(mine.getExpressions(), mine.getAnchors())

mine.setExpression("blinkLeft", 1) // 左目だけが、きれいに閉じるか
mine.setExpression("blinkLeft", null)
mine.setView({ yaw: 60 }) // 横から見て、めり込みがないか
mine.setActivity("Creating")
```

検証で分かるのは、ファイルの書き方だけです。見た目の良し悪しや、素材の権利は分かりません。
