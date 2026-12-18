# @character/react

[`@character/runtime`](../runtime/) を React から使うコンポーネントです。設計は [v0.3 設計書 §11](../docs/v0.3/Design.md) にあります。

```tsx
import { AmbitCharacter } from "@character/react"

<AmbitCharacter package="/characters/cat/character.json" activity={status} profile={{ animationSpeed: 0.8 }} />
```

## ビルドとテスト

先に `runtime/` で `npm run build` を実行してください。

    npm install
    npm run build          # dist/ に ESM と型定義を出力
    npm test               # SSR → ブラウザ（StrictMode・props の差分・アンマウント）
    npm run test:pack      # 2 つのパッケージを npm pack して新しいアプリに入れ、型検査と表示を確かめる
