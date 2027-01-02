---
title: Character
description: Character の設定とメソッドの一覧です。
---

```ts
import { Character } from "ambit-character"

const character = await Character.create({ canvas, package: "/3Dmodels/boy/character.json" })
```

## create の設定

| 設定 | 既定 | 意味 |
|---|---|---|
| `canvas` | 必須 | 描く canvas。大きさは CSS で決める |
| `package` | | `character.json` の URL |
| `model`・`config` | | `package` の代わりに、GLB と[設定](../../models/package/#config-の項目)を直接渡す。`model` は URL か `ArrayBuffer` |
| `catalog` | | パーツの一覧（`catalog.json`）の URL |
| `appearance` | 既定の見た目 | 最初の[見た目](../../guides/appearance/) |
| `assets` | `[]` | 先に読み込む小物 |
| `behaviors` | `{}` | 状態ごとの[仕草](../../guides/behaviors/) |
| `profile` | `{}` | [個性](../../guides/profile/) |
| `fps` | `60` | 1 秒に描く回数の上限。`30` か `60` |
| `autoPlay` | `true` | `false` なら止まった状態で始まる。`resume()` で動く |
| `signal` | | 読み込みをやめるための `AbortSignal` |

`package` か `model` のどちらか 1 つは必須です。

## 動かす

| メソッド | 説明 |
|---|---|
| `setActivity(activity)` | [状態](../../guides/activities/)を変える |
| `play(motion, { speed, intensity })` | [動作](../../guides/motions/)を見せる。`"started"`、`"unsupported"`、`"blocked"` のどれかを返す |
| `setExpression(name, weight)` | [表情](../../guides/expressions/)を保つ。`null` で戻す。その表情がなければ `false` を返す |
| `setGestures(on)` | 自動の仕草を出すかどうか |
| `setProfile(profile)`・`getProfile()`・`resetProfile()` | [個性](../../guides/profile/)を変える、読む、戻す |
| `setView({ yaw, pitch, zoom })` | 見る向きと大きさ。`yaw` は -360〜360 度、`pitch` は -90〜90 度、`zoom` は 0.25〜8 |

## 調べる

| メソッド | 返すもの |
|---|---|
| `getAnimations()` | このモデルでできる動作の名前 |
| `getMotionCatalog()` | 全動作の、長さ（秒）、動かす場所、できるかどうか |
| `getExpressions()` | 共通の 4 つの表情のうち、使えるもの |
| `getOwnExpressions()` | キャラクターが自分で持つ表情 |
| `getAnchors()` | 小物を付けられる点の名前 |

## 停止、切り替え、破棄

| メソッド | 説明 |
|---|---|
| `pause()`・`resume()` | 止める、続きから動かす |
| `stop()` | 動作をやめて止まる |
| `setFps(fps)` | 1 秒に描く回数の上限を変える |
| `loadPackage(url, { catalog, signal })` | 別のキャラクターに替える |
| `loadModel(model, config, { catalog, signal })` | GLB と設定を直接渡して替える |
| `destroy()` | 破棄する。この後は使えない |

## appearance

使い方は[見た目](../../guides/appearance/)のページにあります。

| メソッド | 説明 |
|---|---|
| `setPart(slot, part)` | パーツを替える。`null` で外す |
| `setMaterial(key, { color, opacity })` | 色を変える。`null` で戻す |
| `setMorph(key, value)` | 顔の形を変える |
| `setStyle({ morphs, materials })` | 形と色を一度に決める。書かなかったものは既定に戻る |
| `export({ version: 2 })` | いまの見た目を JSON にする |
| `apply(preset)` | 保存した見た目にする |
| `describe()` | 変えられる項目の一覧。着せ替えのないキャラクターでは `null` |

`export()` を引数なしで呼ぶと、小物だけを含む version 1 の JSON になります。

## accessories

使い方は[小物](../../guides/accessories/)のページにあります。

| メソッド | 説明 |
|---|---|
| `preload(url)` | `accessory.json` を読み込み、小物の ID を返す |
| `unload(asset)` | 読み込んだものを手放す。付けている間は残る |
| `equip(slot, options)` | スロットに付ける。付けた物の ID を返す |
| `unequip(slot)` | スロットから外す |
| `attach(options)`・`detach(id)` | スロットを使わずに付ける、外す |
| `setMaterial(id, material, { color, opacity })`・`resetMaterial(id)` | 色を変える、戻す |
| `setTransform(id, transform)`・`setVisible(id, visible)` | 位置などを直す、隠す |
| `get(id)`・`list()` | 付けている物を調べる |
| `clear()` | 全部外す |
| `checkCompatibility(asset)` | 付けられるかを調べる |

## behaviors

使い方は[仕草](../../guides/behaviors/)のページにあります。

| メソッド | 説明 |
|---|---|
| `override(activity, definition)` | 仕草を全部書き換える |
| `patch(activity, patch)` | 一部だけ変える |
| `get(activity)`・`getDefault(activity)` | いまの定義、既定の定義を読む |
| `reset(activity)`・`resetAll()` | 既定に戻す |

## interactions

使い方は[触ったときの反応](../../guides/interactions/)のページにあります。

| メソッド | 説明 |
|---|---|
| `configure(config)` | 書いた項目だけを変える |
| `get()` | いまの設定を読む |
| `reset()` | 既定に戻し、無効にする |

## 通知

通知は、`on` に渡した関数で受け取ります。`on` の戻り値の関数を呼ぶと、受け取るのをやめます。

| `type` | 届くとき | ほかの項目 |
|---|---|---|
| `start` | 動作が始まった | `motion` |
| `end` | 動作が終わった | `motion`、`reason`（`finished` か `cancelled`） |
| `interaction` | クリックなどをされた | `interaction` |
| `warning` | 一部がうまくいかなかったが、動いている | `code`、`message` |
| `error` | 描けなくなった | `code`、`message` |

## ほかの export

`ambit-character` からは、次のものも読み込めます。型もすべて公開しています。

| 名前 | 説明 |
|---|---|
| `createCharacterSession` | [ほかの UI](../../integrate/session/) の部品を作る |
| `listParts(catalog)` | カタログにあるパーツの ID、名前、スロットなどを返す |
| `validateAsset(source, { against })` | ブラウザで、[検証コマンド](../validate/)と同じ検査をする |
| `CharacterError` | [エラー](../errors/)の型 |
