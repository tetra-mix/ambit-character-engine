---
title: ほかの UI
description: Vue や Svelte などの部品を作る方法です。
---

Vue や Svelte などの部品を作るときは、`createCharacterSession` を使います。設定をまとめて渡すと、前と変わった項目だけを反映します。React コンポーネントと `<ambit-character>` も、これを使って作られています。

```ts
import { createCharacterSession } from "ambit-character"

const source = { package: "/3Dmodels/boy/character.json" }
const session = createCharacterSession({ source, activity: "Thinking" })

await session.mount(canvas)
session.update({ source, activity: "Ready", fps: 30 })
session.dispose()
```

`update` には、毎回すべての設定を渡してください。省いた項目は既定に戻ります。

渡せる項目は、`source`、`activity`、`catalog`、`appearance`、`assets`、`accessories`、`behaviors`、`behaviorPatches`、`interactions`、`profile`、`paused`、`fps` です。意味は [React の props](../react/#props) と同じです。

## 反映の順番

- `activity`、`paused`、`fps`、`profile`、`interactions` は、すぐに反映します。
- モデル、見た目、小物、仕草は、読み込みながら、この順番で反映します。途中で設定が変わったときは、最後に渡した設定に合わせます。
- 1 つの項目が失敗しても、ほかの項目は反映します。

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
| `phase` | `idle`（始める前）、`loading`、`ready`、`error`、`disposed`（破棄した後） |
| `pending` | まだ反映していないものがあれば `true` |
| `character` | 表示中の [Character](../../reference/character/)。まだなければ `null` |
| `failures` | 反映できなかったもの。`step` がどの項目か、`error` が理由 |

失敗した項目は、`session.retry()` でやり直せます。動作やクリックの通知は、`session.onEvent` で受け取ります。
