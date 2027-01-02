---
title: React
description: コンポーネントを置いて、props で状態を渡します。
---

コンポーネントを置いて、props で状態を渡します。

```tsx
import type { Activity } from "ambit-character"
import { AmbitCharacter } from "ambit-character-react"

export function Assistant({ activity }: { activity: Activity }) {
  return <AmbitCharacter package="/3Dmodels/boy/character.json" activity={activity} size={200} aria-label="アシスタント" />
}
```

`activity` が変わると、そのまま次の動きへ移ります。

## 入れる

React 18.2 以降。[はじめる](../../start/)で `runtime` をビルドしたら、`react` も同じように。

```sh
cd ambit-character-engine/react
npm ci
npm run build
cd ../../my-app
npm install ../ambit-character-engine/runtime ../ambit-character-engine/react
```

Vite の設定です。

```ts title="vite.config.ts" nocheck
export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom", "ambit-character"] },
  optimizeDeps: { exclude: ["ambit-character", "ambit-character-react"] },
  server: { fs: { allow: [".", "../ambit-character-engine/runtime", "../ambit-character-engine/react"] } },
})
```

## props

| props | 意味 |
|---|---|
| `package` | `character.json` の URL。`src` と書いてもよい |
| `activity` | [状態](../../guides/activities/)。既定は `"None"` |
| `size` | 幅と高さ。数値なら px |
| `catalog`・`appearance` | [見た目](../../guides/appearance/)。`appearance` には `export` で保存したものを渡す |
| `assets`・`accessories` | 読み込む[小物](../../guides/accessories/)と、スロットごとに付ける小物 |
| `behaviors`・`behaviorPatches` | 状態ごとの[仕草](../../guides/behaviors/)。全部書くか、一部だけ変えるか |
| `interactions` | [触ったときの反応](../../guides/interactions/) |
| `profile` | [個性](../../guides/profile/) |
| `fps`・`paused` | 1 秒に描く回数の上限（30 か 60）と、止めるかどうか |
| `onReady` | 最初の props がすべて反映された後に、1 回だけ呼ばれる |
| `onError` | 読み込みや設定に失敗したときに呼ばれる |
| `onEvent` | 動作の始まりや終わり、クリックなどの[通知](../../reference/character/#通知)を受け取る |
| `onStateChange` | 読み込み中、準備完了などの状態が変わるたびに呼ばれる |
| `onClick`・`className`・`style`・`aria-label` | canvas にそのまま渡す |

消した props は既定に戻ります。`package` の代わりに `model` と `config` も渡せます。

## 小物を付ける

```tsx
import { AmbitCharacter } from "ambit-character-react"

const assets = ["/3Dmodels/accessories/hat/accessory.json"]

export function WithHat({ hat }: { hat: boolean }) {
  return (
    <AmbitCharacter
      package="/3Dmodels/boy/character.json"
      assets={assets}
      accessories={hat ? { headwear: { asset: "hat" } } : {}}
      size={200}
    />
  )
}
```

props は中身で比べます。毎回新しいオブジェクトでも、読み込み直しません。

## 動作を呼ぶ

`ref` は [Character](../../reference/character/) です。読み込むまでは `null`。

```tsx
import { useRef } from "react"
import type { Character } from "ambit-character"
import { AmbitCharacter } from "ambit-character-react"

export function Greeter() {
  const character = useRef<Character>(null)
  return (
    <>
      <AmbitCharacter ref={character} package="/3Dmodels/boy/character.json" size={200} />
      <button onClick={() => character.current?.play("TakeABow")}>あいさつ</button>
    </>
  )
}
```

SSR では空の canvas だけを出し、ブラウザで読み込みます。
