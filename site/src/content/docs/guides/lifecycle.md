---
title: 停止と破棄
description: 停止、破棄、読み込みの中止、エラーの受け取り方です。
---

## 止める

```ts
character.pause()  // その姿勢で止まる
character.resume() // 続きから動き出す
character.stop()   // 動作をやめて止まる。resume で動き出す
```

画面の外に出たときと、タブが隠れたときは、自動で止まります。

## 破棄する

```ts
character.destroy()
```

使い終わったら `destroy` を呼んで、GPU のメモリなどを解放します。その後に使うと `InvalidStateError` になります。React コンポーネントと `<ambit-character>` は、画面から外れると自動で破棄されます。

## 負荷を減らす

```ts
character.setFps(30)
```

1 秒間に描く回数の上限を、60 回から 30 回に減らします。既定は 60 回です。

## 動きを減らす

OS の「視差効果を減らす」などの設定が有効なときは、体を動かす仕草と反応が自動で止まります。まばたきは続きます。

## 別のキャラクターに替える

```ts
await character.loadPackage("/3Dmodels/human/character.json", { catalog: "/3Dmodels/catalog.json" })
```

読み込みに失敗したときは、前のキャラクターがそのまま残ります。続けて何度も呼ぶと、最後の呼び出しだけが有効になり、それより前の呼び出しは `AbortError` になります。

## 読み込みをやめる

```ts
const controller = new AbortController()
const loading = Character.create({
  canvas,
  package: "/3Dmodels/boy/character.json",
  signal: controller.signal,
})

controller.abort() // loading は AbortError になる
```

## エラー

読み込みや設定に失敗すると、`code` の付いた `CharacterError` になります。

```ts
import { Character, CharacterError } from "ambit-character"

try {
  await Character.create({ canvas, package: "/3Dmodels/boy/character.json" })
} catch (error) {
  if (error instanceof CharacterError && error.code === "WEBGL_UNAVAILABLE") {
    canvas.replaceWith("このブラウザでは 3D を表示できません")
  } else {
    throw error
  }
}
```

表示した後に起きたエラーと警告は、`on` で受け取ります。

```ts
character.on((event) => {
  if (event.type === "error") console.error(event.code, event.message)
  if (event.type === "warning") console.warn(event.code, event.message)
})
```

GPU が一時的に使えなくなっても、回復すれば続きから描きます。回復できなかったときは、`CONTEXT_LOST` のエラーが届きます。コードの一覧は[通知とエラー](../../reference/errors/)にあります。
