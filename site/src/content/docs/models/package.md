---
title: キャラクターのファイル
description: character.json の書き方です。
---

キャラクターは、`character.json` と 3D モデル（GLB）を 1 つのフォルダに入れたものです。

```json title="character.json"
{
  "packageVersion": 1,
  "kind": "character",
  "id": "my-character",
  "name": "My Character",
  "model": "./model.glb",
  "license": "CC-BY-4.0",
  "config": {
    "version": 4,
    "expressions": {
      "blinkLeft": [{ "node": "Eye.L", "target": "Blink" }],
      "blinkRight": [{ "node": "Eye.R", "target": "Blink" }]
    },
    "anchors": {
      "head": { "node": "Anchor.Head" },
      "face": { "node": "Anchor.Face" }
    },
    "measurements": { "eyeDistance": 0.32, "headWidth": 0.95 }
  }
}
```

必ず要るのは `packageVersion`、`kind`、`id`、`model` だけです。`config` がなくても、体は動きます。

- `id` には、英数字と `_` `.` `-` を 64 文字まで使えます。
- `model` は、同じフォルダの中のファイルだけを指せます。ほかのサイトの URL や `../` は使えません。
- 一覧にない項目を書くとエラーになります。書き間違いに気づけるようにするためです。

## config の項目

| 項目 | 意味 | 使える `version` |
|---|---|---|
| `expressions` | 表情と、モデルの変形の対応 | 1 から。眉は 3 から、自分で名付けた表情は 5 から |
| `motion` | 跳ねる高さ `jumpHeight`（0〜0.3、既定 0.15）と、傾く角度 `tiltDegrees`（0〜30、既定 16） | 1 から |
| `anchors` | 小物を付ける点。32 個まで | 2 から |
| `profile` | [個性](../../guides/profile/)の既定値 | 3 から |
| `measurements` | 小物の大きさを合わせるための寸法。32 個まで | 4 から |
| `accessoryOverrides` | 小物ごとの、位置と大きさの直し | 4 から |
| `overrideBlink` | まばたきを弱める表情の名前 | 5 から |

`config` は、`"config": "./config.json"` のように別のファイルにもできます。

### expressions

`node` は GLB のノードの名前、`target` はそのモデルのモーフターゲットの名前です。1 つの表情で、いくつものノードを動かせます。

自分で名付けた表情を使うには、`version` を 5 にします。

```json title="config の一部"
{
  "version": 5,
  "expressions": {
    "blinkLeft": [{ "node": "Eye.L", "target": "Blink" }],
    "smile": [{ "node": "Head", "target": "Smile" }]
  },
  "overrideBlink": ["smile"]
}
```

目の形を変える表情は、`overrideBlink` にも書きます。書かないと、まばたきと重なったときに目の形が崩れます。

### anchors と measurements

用意してある小物は、次の名前を使います。

| 小物 | 付ける点 | 寸法 |
|---|---|---|
| 帽子、ヘッドホン | `head` | `headWidth` |
| 王冠、リボンなど、頭の上に載るもの | `top` | `headWidth` |
| メガネ | `face` | `eyeDistance` |
| マフラーなど | `neck` | `headWidth` |

付ける点は、`node`（ノードの名前）、`position`（位置）、またはその両方で決めます。`position` の単位は GLB と同じです。

寸法は、**測った長さ ÷ モデル全体の高さ**で書きます。たとえば、高さ 2 のモデルで頭の幅が 1.8 なら、`headWidth` は 0.9 です。

## 着せ替えができるキャラクター

パーツを替えられるようにするには、`packageVersion` を 2 にして、変えられるものを `customization` に書きます。形式は[外見の編集の設計](https://github.com/tetra-mix/ambit-character-engine/blob/main/docs/v0.6/Appearance.md)に、実物は [human-v1](https://github.com/tetra-mix/ambit-character-engine/tree/main/3Dmodels/human) にあります。
