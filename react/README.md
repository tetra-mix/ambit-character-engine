# @tetra-mix/character-react

[`@tetra-mix/character-runtime`](../runtime/) を React から使うコンポーネントです。設計は [v0.3 設計書 §11](../docs/v0.3/Design.md) にあります。

```tsx
import { AmbitCharacter } from "@tetra-mix/character-react"

<AmbitCharacter package="/characters/cat/character.json" activity={status} profile={{ animationSpeed: 0.8 }} />
```

## ビルドとテスト

先に `runtime/` で `npm run build` を実行してください。

    npm install
    npm run build          # dist/ に ESM と型定義を出力
    npm test               # SSR → ブラウザ（StrictMode・props の差分・アンマウント）
    npm run test:pack      # 2 つのパッケージを npm pack して新しいアプリに入れ、型検査と表示を確かめる

## 公開

2 つのパッケージは GitHub Packages（`https://npm.pkg.github.com`）に出します。リポジトリが private なので、パッケージも private になり、このリポジトリを読める人だけが入れられます。runtime を先に出します。`prepublishOnly` がビルドを走らせるので、runtime 側は emsdk が入った環境で実行します。`write:packages` を持つトークンでログインしておきます。

    npm login --registry=https://npm.pkg.github.com
    (cd runtime && npm publish)
    (cd react && npm publish)

使う側は、アプリの `.npmrc` に次の 2 行を書き、`read:packages` を持つトークンを `GITHUB_TOKEN` に入れてから入れます。

    @tetra-mix:registry=https://npm.pkg.github.com
    //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}

    npm install @tetra-mix/character-runtime @tetra-mix/character-react

`runtime.wasm` は `dist/` に入っていて、`import.meta.url` からの相対 URL で読み込まれます。配信サーバーは `.wasm` を `application/wasm` で返す必要があります。
