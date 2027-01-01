---
title: 止める、片づける、失敗に備える
description: 止め方、メモリの片づけ、フレームレート、エラーの受け取り方です。
---

## 止めて、また動かす

```ts
character.pause()  // その姿勢で止まる
character.resume() // 続きから動く
character.stop()   // 動作をやめて止まる。resume で動く
```

画面の外にスクロールしたときと、タブが隠れたときは、ひとりでに止まります。アプリで止める必要はありません。

## 片づける

使い終わったら `destroy` を呼びます。GPU のメモリと、イベントの受け取りを片づけます。

```ts
character.destroy()
```

`destroy` の後に同じ `character` を使うと、`InvalidStateError` になります。React コンポーネントと `<ambit-character>` 要素は、画面から外れると自分で片づけます。

## 負荷を減らす

小さく表示するときは、1 秒に描く回数の上限を 30 回に下げられます。既定は 60 回です。

```ts
character.setFps(30)
```

## 動きを減らす設定

OS で「視差効果を減らす」などの設定をしている人には、ひとりでに動きが控えめになります。仕草やクリックへの反応のうち、体を動かすものは出ません。まばたきなど、目の動きは残ります。

## 別のキャラクターに替える

```ts
await character.loadPackage("/3Dmodels/human/character.json", { catalog: "/3Dmodels/catalog.json" })
```

読み込みに失敗したときは、前のキャラクターがそのまま残ります。続けて呼ぶと、最後のものだけが反映され、前の呼び出しは `AbortError` になります。

## 読み込みをやめる

```ts
const controller = new AbortController()
const loading = Character.create({
  canvas,
  package: "/3Dmodels/boy/character.json",
  signal: controller.signal,
})

controller.abort() // loading は失敗し、作りかけのものは片づく
```

## 失敗に備える

読み込みや設定の失敗は、`code` の付いた `CharacterError` になります。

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

3D を表示できない人のために、代わりの画像や文字を用意しておくと安心です。

動き始めた後の問題は、`on` で受け取れます。

```ts
character.on((event) => {
  if (event.type === "error") console.error(event.code, event.message)
  if (event.type === "warning") console.warn(event.code, event.message)
})
```

GPU が一時的に使えなくなったときは、戻りしだい続きを描きます。戻せなかったときだけ、`CONTEXT_LOST` のエラーが届きます。コードの一覧は[エラーと警告](../../reference/errors/)にあります。
