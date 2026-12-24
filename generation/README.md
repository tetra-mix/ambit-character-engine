# 外部の AI でキャラクターを作る

Claude や ChatGPT などに [PROMPT.md](PROMPT.md) を渡して、Ambit で動くキャラクターを作るための手順です。Ambit は AI を呼び出しません。どの AI でも、人が作っても構いません。

対象は `ambit-character` 0.5.0 です。検証コマンドの `--format json` と `--local-only` は 0.4.0 にはありません。

> 0.5.0 を npm に公開するまでは、下の `npx …` は動きません。それまでは、このリポジトリの [ランタイム](../runtime/README.md) をビルドし、`npx … ambit-character-validate` の代わりに `node <リポジトリ>/runtime/bin/validate.mjs` を使ってください。[PROMPT.md](PROMPT.md) を渡すときも、「確認」のコマンドを同じように書き換えます。

## 1. 依頼する

[PROMPT.md](PROMPT.md) の全文をコピーし、`{{character_description}}`・`{{requested_features}}`・`{{asset_id}}` を書き換えて渡します。

## 2. 受け取ったファイルを置く

新しいディレクトリに保存します。スクリプトが返ってきたら、中身を読んでから、ほかのファイルに触れられない環境で実行してください。直した版は別のディレクトリに置くと、前の版に戻せます。

## 3. 検証する

`ambit-character` を入れたプロジェクトで実行します。

```sh
npx --no-install ambit-character-validate character.json --format json --local-only
```

入れていなければ `npx --package=ambit-character@0.5.0 ambit-character-validate …` とします。`--local-only` が止めるのは検証器の読み込みです。npx によるパッケージの取得は止めません。

| 終了コード | 意味 | すること |
|---|---|---|
| 0 | エラーなし | 警告があれば、欲しい機能に関わるか見る |
| 1 | エラーあり | 下の表を見て、結果の JSON を AI に渡して直してもらう |
| 2 | 検証できなかった | コマンドの書き方と環境を直す。キャラクターの良し悪しは分からない |

| code | 見るところ |
|---|---|
| `INVALID_PACKAGE` | `character.json` の項目とパス |
| `INVALID_CONFIG` | 設定の型・範囲。1 つの node に 5 つ以上のモーフを結び付けたときも出る |
| `UNSUPPORTED_MODEL` | テクスチャ・スキン・圧縮など、使えない機能か大きさ |
| `INVALID_MODEL` | GLB の壊れや欠け |
| `FETCH_FAILED` | ファイルの場所。`--local-only` でディレクトリの外を参照したときも出る |
| `BINDING_MISSING` | 表情の node 名・モーフ名 |
| `ANCHOR_MISSING` | アンカーの node 名 |

AI に渡すのは、結果の JSON・仕様・関係するファイルだけにします。結果には手元のパスが入ることがあるので、渡す前に確かめてください。

## 4. 装備を確かめる

付けたい装備ごとに調べます。

```sh
npx --no-install ambit-character-validate accessory.json --against character.json --format json --local-only
```

`UNKNOWN_ANCHOR` は付けられません。`MEASUREMENT_MISSING` は、寸法の代わりに高さだけで大きさを決めます。めり込みやずれは検証では分からないので、次の手順で見てください。

## 5. 表示して確かめる

キャラクターのディレクトリを Web で公開する場所に置き、表示します。

```ts
import { Character } from "ambit-character"

const character = await Character.create({ canvas, package: "/characters/my-character/character.json" })
console.log(character.getExpressions(), character.getAnchors())
character.setExpression("blinkLeft", 1)
character.setExpression("blinkLeft", null)
character.play("Wink")
character.setActivity("Thinking")
```

正面・斜め・横から見て、左右のまばたきと眉、いくつかの Activity、装備の位置を確かめます。うまく動かないときは、設定だけでなくモーフの作り直しも頼んでください。直らない機能は設定から外し、対応していないと README に書きます。

検証に通っても、見た目の品質や安全性、素材の権利が保証されるわけではありません。

## 交換パーツを作る

髪や目などを着せ替えられるキャラクター（[human-v1](../3Dmodels/human/) など）には、パーツだけを足せます。形式の説明は [外見の編集の設計](../docs/v0.6/Appearance.md) にあります。まだ npm に公開していないので、検証コマンドはこのリポジトリの `node runtime/bin/validate.mjs` を使います。

1. [PARTS.md](PARTS.md) の `{{…}}` を書き換え、そこに書いたキャラクターのファイルとパーツの例を添えて AI に渡します。
2. 受け取った `part.json` と `model.glb` を `3Dmodels/parts/<ID>/` に置きます。
3. `node runtime/bin/validate.mjs 3Dmodels/parts/<ID>/part.json --against 3Dmodels/human/character.json --format json --local-only` で検査します。
4. `3Dmodels/catalog.json` の `parts` に `"<ID>": "parts/<ID>/part.json"` を足します。
5. [Creator](../creator/) で選び、顔の形を端まで動かし、帽子をかぶせて、横からも見ます。

| code | 見るところ |
|---|---|
| `INCOMPATIBLE_PART` | `family` か `slot` がキャラクターと合わない |
| `CUSTOMIZATION_MISSING` | キャラクターの変形にも表情にも使われないモーフがある |
| `BINDING_MISSING` | 表情の node 名・モーフ名か、キャラクターが宣言していない表情の名前 |

## サンプル

[example/](example/) に、リポジトリにあるキャラクターで手順を試す方法があります。
