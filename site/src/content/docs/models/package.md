---
title: character.json
description: キャラクターのファイルの書き方です。
---

`character.json` と GLB を 1 つのフォルダに入れると、キャラクターになります。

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

必須は `packageVersion`、`kind`、`id`、`model`。`config` がなくても体は動きます。

- `id` は英数字と `_` `.` `-` で 64 文字まで。
- `model` は同じフォルダの中だけ。URL や `../` は使えません。
- 知らない項目はエラーになります。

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

`"config": "./config.json"` と、別のファイルにもできます。

### expressions

`node` は GLB のノード、`target` はモーフターゲットの名前。1 つの表情で、いくつも動かせます。

自分で名付けた表情は `version` 5 から。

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

目の形を変える表情は `overrideBlink` にも。まばたきで崩れなくなります。

### anchors と measurements

用意してある小物が使う名前です。

| 小物 | 付ける点 | 寸法 |
|---|---|---|
| 帽子、ヘッドホン | `head` | `headWidth` |
| 王冠、リボンなど、頭の上に載るもの | `top` | `headWidth` |
| メガネ | `face` | `eyeDistance` |
| マフラーなど | `neck` | `headWidth` |

付ける点は `node` か `position`、または両方で。`position` の単位は GLB と同じです。

寸法は**測った長さ ÷ 全体の高さ**。高さ 2、頭の幅 1.8 なら `headWidth` は 0.9 です。

## 着せ替え

`packageVersion` を 2 にして、変えられるものを `customization` に書きます。形式は[設計](https://github.com/tetra-mix/ambit-character-engine/blob/main/docs/v0.6/Appearance.md)、実物は [human-v1](https://github.com/tetra-mix/ambit-character-engine/tree/main/3Dmodels/human) に。
