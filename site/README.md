# ドキュメントサイト

Ambit のサイトです。[Astro](https://astro.build/) の [Starlight](https://starlight.astro.build/) で作り、main に入ると GitHub Pages に出ます。

https://tetra-mix.github.io/ambit-character-engine/

## 動かす

Node.js 22.23.4 以降を使います。先に [runtime](../runtime/) をビルドしてください。

```sh
npm ci
npm run dev
```

## 直す

| 場所 | 中身 |
|---|---|
| `src/content/docs/` | ページの文章 |
| `src/demos/live/` | ページの中で動く例。ファイルの名前を `<Demo name="…" />` に書く |
| `src/demos/code.ts` | トップと「試す」に出るコード |
| `src/api/`、`src/components/api/` | API リファレンスの部品。引数や型は、ビルドした `runtime` と `react` の型定義、C のヘッダーから読む |
| `src/data/` | 状態と動作の表 |
| `src/components/` | ヘッダー、トップ、動く例の枠 |
| `src/styles/theme.css` | 色と、動く例の見た目 |
| `astro.config.mjs` | 左側の目次 |

- 文章は、主語と述語のそろった普通の「です・ます」の文で書きます。体言止め、「〜に。」のように途中で切った文、広告のような言い回しは使いません。先に動く例を見せて、説明は必要な分だけ書きます。
- API を足したり変えたりしたら、`reference/` のページに説明を書きます。書き忘れた引数、項目、値があるとビルドが止まり、書き忘れたメソッドや型は `npm test` が見つけます。
- ほかのページへのリンクは、`../motions/` のような相対パスで、最後に `/` を付けて書きます。
- `ts` と `tsx` のコード例は、型を自動で確かめます。確かめられないものには、言語の後に `nocheck` と書きます。`canvas` や `character` など、説明なしで使える名前は `tools/snippets.mjs` にあります。
- キャラクターのファイルは、`npm run dev` と `npm run build` が `3Dmodels/` から写します。

## 確かめる

```sh
npm run check   # コード例の型
npm run build
npm test        # リンク、表と実際の動きの一致、動く例、スマートフォンの幅
```

`CHROME_PATH` で Chrome の場所を変えられます。写真は `test-output/` に出ます。
