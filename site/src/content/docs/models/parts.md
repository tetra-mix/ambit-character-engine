---
title: パーツと小物を作る
description: part.json と accessory.json の書き方です。
---

## 小物を作る

帽子やメガネは、`accessory.json` と GLB の組です。

```json title="accessory.json"
{
  "packageVersion": 2,
  "kind": "accessory",
  "id": "my-hat",
  "name": "帽子",
  "model": "./model.glb",
  "anchor": "head",
  "slot": "headwear",
  "covers": ["scalp"],
  "fit": { "measurement": "headWidth", "reference": 0.95, "referenceHeight": 1 }
}
```

| 項目 | 意味 |
|---|---|
| `anchor` | 付ける点の名前。GLB の原点がここに重なる |
| `slot` | スロットの名前 |
| `transform` | 位置、回転、大きさの直し |
| `fit` | キャラクターの寸法に大きさを合わせる。`reference` は小物を作ったときの頭の幅など、`referenceHeight` はそのときの全体の高さ |
| `fit.minScale`・`fit.maxScale` | 大きさの変わり方の下限と上限。既定は 0.5 と 2 |
| `followMode` | `rigid`（形を保つ。既定）か `deform`（体の伸び縮みに合わせる） |
| `dynamics` | [揺れ方](../../guides/accessories/#揺らす)の既定値 |
| `covers` | 覆う場所。髪を押さえる帽子は `["scalp"]` |

`fit`、`dynamics`、`covers` を使うときは、`packageVersion` を 2 にします。

## 交換パーツを作る

髪や目などのパーツは、`part.json` と GLB の組です。human-v1 に足す髪の例です。

```json title="part.json"
{
  "packageVersion": 1,
  "kind": "part",
  "id": "hair-example",
  "revision": 1,
  "name": "新しい髪",
  "family": "human-v1",
  "slot": "hair",
  "model": "./model.glb",
  "under": { "scalp": { "hide": ["HairTop"], "show": ["HairTucked"] } },
  "raise": { "top": 0.24 }
}
```

| 項目 | 意味 |
|---|---|
| `family`・`slot` | どのキャラクターの、どの場所に付くか |
| `revision` | 版。モデルを直したら 1 増やす |
| `under` | 帽子で覆われたときに、隠すノード（`hide`）と、代わりに出すノード（`show`） |
| `raise` | 王冠などの付ける点を、髪の高さの分だけ上げる |
| `expressions` | 目や眉など、表情で動くパーツだけに書く。書き方は [`character.json`](../package/#expressions) と同じ |

- パーツは、キャラクターと同じ座標で作ります。付けるときの位置合わせはありません。
- 色を変えられるようにするには、Material の名前を `customization.json` に合わせます。髪なら `Hair` です。
- 顔の形を変えたときに浮かないよう、同じ名前のモーフターゲット（`FaceWidth` など）を入れます。

作ったパーツは、`catalog.json` の `parts` に足すと使えます。

```json title="catalog.json の一部"
{
  "catalogVersion": 1,
  "parts": { "hair-example": "parts/hair-example/part.json" }
}
```

## 確かめる

キャラクターに合うかどうかも、[検証コマンド](../../reference/validate/)で調べられます。

```sh
node ambit-character-engine/runtime/bin/validate.mjs accessory.json --against character.json
node ambit-character-engine/runtime/bin/validate.mjs part.json --against character.json
```

AI に頼むときの[パーツの依頼文](https://github.com/tetra-mix/ambit-character-engine/blob/main/generation/PARTS.md)もあります。
