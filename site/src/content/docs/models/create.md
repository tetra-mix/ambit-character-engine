---
title: モデルを作る
description: Blender などで作るモデルの条件と、確かめ方です。
---

Blender などで作れます。AI に頼むための[依頼文](https://github.com/tetra-mix/ambit-character-engine/tree/main/generation)もあります。

## モデルの条件

| 項目 | 条件 |
|---|---|
| 形式 | glTF 2.0 のバイナリ（`.glb`）。256 MiB まで |
| 向き | 上が +Y、正面が +Z。大きさの単位は自由 |
| 面 | 三角形だけ。`POSITION` と `NORMAL` が要る |
| 色 | Material の `baseColorFactor` か、頂点カラー |
| 使えないもの | テクスチャ、骨（スキン）、圧縮などの必須の拡張、sparse accessor |

GLB のアニメーションは再生しません。三角形の数は自由で、Soft Boy は約 49,000 です。

## まばたきを付ける

1. 目に、閉じた形のモーフターゲット（Blender ではシェイプキー）を作る。0 が開、1 が閉。
2. [`character.json`](../package/#expressions) の `blinkLeft` と `blinkRight` に、ノードとターゲットの名前を書く。左右は本人から見た向き。

ハイライトも忘れずに。目を閉じても光だけが残ります。

眉は、上げた形を `browLeft` と `browRight` に。なくても動きます。1 つのノードにターゲットは 4 つまで。

## 確かめる

まず[検証コマンド](../../reference/validate/)で。

```sh
node ambit-character-engine/runtime/bin/validate.mjs character.json
```

エラーが消えたら、目で見ます。

```ts
const mine = await Character.create({ canvas, package: "/characters/my-character/character.json" })
console.log(mine.getExpressions(), mine.getAnchors())

mine.setExpression("blinkLeft", 1) // 左目だけが、きれいに閉じるか
mine.setExpression("blinkLeft", null)
mine.setView({ yaw: 60 }) // 横から見て、めり込みがないか
mine.setActivity("Creating")
```

素材の権利は検証では分かりません。自分で確かめます。
