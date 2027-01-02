---
title: モデルを作る
description: Blender などで作るモデルの条件と、確かめ方です。
---

モデルは Blender などで作れます。Claude や ChatGPT などの AI に作ってもらうための[依頼文](https://github.com/tetra-mix/ambit-character-engine/tree/main/generation)も用意しています。

## モデルの条件

| 項目 | 条件 |
|---|---|
| 形式 | glTF 2.0 のバイナリ（`.glb`）。256 MiB まで |
| 向き | 上が +Y、正面が +Z。大きさの単位は自由 |
| 面 | 三角形だけ。`POSITION` と `NORMAL` が要る |
| 色 | Material の `baseColorFactor` か、頂点カラー |
| 使えないもの | テクスチャ、骨（スキン）、圧縮などの必須の拡張、sparse accessor |

GLB に入っているアニメーションは再生しません。三角形の数に制限はありません。Soft Boy は約 49,000 です。

## まばたきを付ける

1. 目に、閉じた形のモーフターゲット（Blender ではシェイプキー）を作ります。0 で開き、1 で閉じるようにします。
2. [`character.json`](../package/#expressions) の `blinkLeft` と `blinkRight` に、ノードとターゲットの名前を書きます。左右は、キャラクターから見た向きです。

目にハイライトのモデルがあるときは、それも一緒に書いてください。書かないと、目を閉じてもハイライトが残ります。

眉があるときは、上げた形を作って `browLeft` と `browRight` に書きます。眉はなくても構いません。1 つのノードに使えるターゲットは 4 つまでです。

## 確かめる

まず、[検証コマンド](../../reference/validate/)でファイルを調べます。

```sh
node ambit-character-engine/runtime/bin/validate.mjs character.json
```

エラーがなくなったら、表示して確かめます。

```ts
const mine = await Character.create({ canvas, package: "/characters/my-character/character.json" })
console.log(mine.getExpressions(), mine.getAnchors())

mine.setExpression("blinkLeft", 1) // 左目だけが閉じるか
mine.setExpression("blinkLeft", null)
mine.setView({ yaw: 60 }) // 横から見て、形がおかしくないか
mine.setActivity("Creating")
```

検証コマンドでは、見た目や素材の権利までは確認できません。
