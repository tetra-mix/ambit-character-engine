---
title: 止める・片づける
description: 停止、破棄、読み込みの中止、エラーの受け取り方。
---

## 止める

```ts
character.pause()  // その姿勢で止まる
character.resume() // 続きから動く
character.stop()   // 動作をやめて止まる。resume で動く
```

画面の外や、隠れたタブでは、自動で止まります。

## 片づける

```ts
character.destroy()
```

GPU のメモリも手放します。このあと使うと `InvalidStateError`。React と `<ambit-character>` では、画面から外れると自動で片づきます。

## 軽くする

```ts
character.setFps(30)
```

既定は 60。小さく出すなら 30 で十分です。

## 動きを減らす

OS で「視差効果を減らす」などを選んでいる人には、自動で控えめになります。体の仕草と反応は止まり、まばたきは残ります。

## 別の子に替える

```ts
await character.loadPackage("/3Dmodels/human/character.json", { catalog: "/3Dmodels/catalog.json" })
```

失敗したら前の子のまま。続けて呼ぶと最後だけが残り、前の呼び出しは `AbortError` になります。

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

## エラー

失敗は `code` つきの `CharacterError` で届きます。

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

動き出したあとは `on` で。

```ts
character.on((event) => {
  if (event.type === "error") console.error(event.code, event.message)
  if (event.type === "warning") console.warn(event.code, event.message)
})
```

GPU が一時的に使えなくなっても、戻れば続きを描きます。戻らなければ `CONTEXT_LOST`。コードは[エラーと警告](../../reference/errors/)に。
