# ambit-character-react

[`ambit-character`](../runtime/) を React から使うコンポーネントです。設計は [v0.3 設計書 §11](../docs/v0.3/Design.md) にあります。

```tsx
import { AmbitCharacter } from "ambit-character-react"

<AmbitCharacter package="/3Dmodels/boy/character.json" activity={status} profile={{ animationSpeed: 0.8 }} />
```

状態の反映は `ambit-character` の Session が行い、このコンポーネントは Canvas と props・ref・コールバックをつなぐだけです。

- `activity` は読み込みを待たずに反映します。消した props は既定に戻ります（`activity` は `None`）。
- `onReady` は、最初の props がすべて入った後に 1 回呼ばれます。`ref` はモデルを読めた時点で使えるので、装備の読み込みを待ちません。
- `fps` は後から変えられます。
- `catalog` と `appearance` を渡すと、保存した外見（[外見プリセット](../docs/v0.6/Appearance.md)）で表示します。スロットが `accessories` と重なるときは `accessories` を優先します。
- `src` は `package` の別名です。`package`・`model`・`config` とは一緒に書けません。
- `size` は CSS の幅と高さをまとめて決めます。`style` に書いた値が優先されます。
- `onStateChange` は、読み込み中・準備完了・失敗などの状態（Session のスナップショット）が変わるたびに呼ばれます。

## ビルドとテスト

先に `runtime/` で `npm run build` を実行してください。

    npm install
    npm run build          # dist/ に ESM と型定義を出力
    npm test               # SSR → ブラウザ（StrictMode・props の差分・アンマウント）
    npm run test:pack      # 2 つのパッケージを npm pack して新しいアプリに入れ、型検査と表示を確かめる

## 公開

2 つのパッケージは npm に公開します。runtime を先に出します。`prepublishOnly` がビルドを走らせるので、runtime 側は Rust が入った環境で実行します。

    npm login
    (cd runtime && npm publish)
    (cd react && npm publish)

使う側はそのまま入れます。

    npm install ambit-character ambit-character-react

`webgpu_bg.wasm` と `webgl_bg.wasm` は `dist/` に入っていて、使う方だけが `import.meta.url` からの相対 URL で読み込まれます。配信サーバーは `.wasm` を `application/wasm` で返す必要があります。
