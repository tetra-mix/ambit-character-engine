---
title: 検証コマンド
description: キャラクター、小物、パーツのファイルを調べるコマンドです。
---

`ambit-character-validate` は、読み込むときと同じ規則でファイルを調べ、問題を 1 行ずつ出します。

```sh
node ambit-character-engine/runtime/bin/validate.mjs character.json
```

先に `runtime` を[ビルド](../../start/)しておいてください。`ambit-character` を入れたアプリの中では、次のようにも実行できます。

```sh
npx --no-install ambit-character-validate character.json
```

調べられるのは、`character.json`、`accessory.json`、`part.json` と、`config` だけを書いたファイルです。指している GLB も一緒に調べます。

## 設定

| 設定 | 意味 |
|---|---|
| `--against <character.json>` | 小物やパーツが、そのキャラクターに合うかも調べる |
| `--format json` | 結果を JSON で出す。既定は `text` |
| `--local-only` | 調べるファイルのフォルダの外と、ネットワークからは読まない |

人から受け取ったファイルを調べるときは、`--local-only` を付けてください。

## 終了コード

| コード | 意味 |
|---|---|
| 0 | エラーなし。警告はあるかもしれない |
| 1 | エラーあり |
| 2 | 調べられなかった。コマンドの書き方やファイルの場所を見直す |

## ブラウザで調べる

```ts
import { validateAsset } from "ambit-character"

const { issues } = await validateAsset("/characters/my-character/character.json")
for (const { severity, code, message } of issues) console.log(severity, code, message)
```

コードの意味は[エラーと警告](../errors/)にあります。
