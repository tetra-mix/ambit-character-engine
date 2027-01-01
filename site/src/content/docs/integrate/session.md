---
title: ほかの UI に組み込む
description: createCharacterSession で、あるべき状態をまとめて渡します。
---

Vue や Svelte など、ほかの UI の部品を作るときは `createCharacterSession` が便利です。いまの状態をまとめて渡すと、前との違いだけをキャラクターに反映します。React コンポーネントと `<ambit-character>` 要素も、この上に作ってあります。

```ts
import { createCharacterSession } from "ambit-character"

const source = { package: "/3Dmodels/boy/character.json" }
const session = createCharacterSession({ source, activity: "Thinking" })

await session.mount(canvas)
session.update({ source, activity: "Ready", fps: 30 })
session.dispose()
```

`update` には、毎回すべての状態を渡してください。省いた項目は既定に戻ります。中身が同じなら何もしません。

渡せる項目は、`source`、`activity`、`catalog`、`appearance`、`assets`、`accessories`、`behaviors`、`behaviorPatches`、`interactions`、`profile`、`paused`、`fps` です。意味は [React の props](../react/#props) と同じです。

## 反映の順番

- `activity`、`paused`、`fps`、`profile`、`interactions` は、読み込みを待たずにすぐ反映します。
- モデル、見た目、小物、仕草は、読み込みながら順に反映します。途中で状態が変わったら、要らなくなった読み込みをやめて、最後に渡した状態に合わせます。
- 1 つが失敗しても、ほかは続けます。小物を読み込めなくても、キャラクターは表示されます。

## 状態を見る

```ts
const stop = session.subscribe(() => {
  const { phase, character, failures } = session.getSnapshot()
  if (phase === "ready") character?.play("Wave")
  for (const { step, error } of failures) console.warn(step, error)
})
```

| 項目 | 意味 |
|---|---|
| `phase` | `idle`（始める前）、`loading`、`ready`、`error`、`disposed`（片づけた後） |
| `pending` | まだ反映していないものがあれば `true` |
| `character` | 表示中の [Character](../../reference/character/)。まだなければ `null` |
| `failures` | 反映できなかったもの。`step` がどの項目か、`error` が理由 |

失敗したものは、その項目が変わるか、`session.retry()` を呼ぶまで、やり直しません。

動作の始まりやクリックなどの通知は、`session.onEvent` で受け取ります。
