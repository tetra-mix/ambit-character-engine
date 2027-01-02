---
title: ほかの UI
description: Vue や Svelte などの部品を、createCharacterSession で作ります。
---

Vue や Svelte の部品は `createCharacterSession` で作れます。いまの状態をまとめて渡すと、変わったところだけ反映します。React と HTML の要素も、これでできています。

```ts
import { createCharacterSession } from "ambit-character"

const source = { package: "/3Dmodels/boy/character.json" }
const session = createCharacterSession({ source, activity: "Thinking" })

await session.mount(canvas)
session.update({ source, activity: "Ready", fps: 30 })
session.dispose()
```

`update` には毎回ぜんぶ渡します。省いた項目は既定に戻ります。

渡せるのは `source`、`activity`、`catalog`、`appearance`、`assets`、`accessories`、`behaviors`、`behaviorPatches`、`interactions`、`profile`、`paused`、`fps`。意味は [React の props](../react/#props) と同じです。

## 反映の順番

- すぐ反映: `activity`、`paused`、`fps`、`profile`、`interactions`
- 読み込みながら順に: モデル、見た目、小物、仕草。途中で変わったら、最後に渡した状態に合わせます。
- 1 つ失敗しても、ほかは続けます。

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

失敗した項目は `session.retry()` でやり直します。動作やクリックの通知は `session.onEvent` で。
