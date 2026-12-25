# ランタイムの土台の設計

外見の編集とネイティブ描画を載せるための、C++ の土台の整理。もとの提案は RFC「Ambit Architecture Refactoring」の Phase 0〜3。コードと突き合わせて、提案どおりにした点と変えた点を残す。

## 1. 形

```
ModelAsset   解析済みの GLB。変わらない。コピーは中身を共有する
   │ bindModel(表情の結びつけ, 接続点, 形の重み)
ModelData    1 体ぶんのメッシュ、接続点、大きさ
   │ upload                     │ setModel
Renderer / MeshStore         Session ── snapshot ── RenderSnapshot ── draw_list ── 描画
```

- 形を変えるときは、同じ `ModelAsset` から `bindModel` をやり直す。いつも元の頂点から計算するので、誤差がたまらない。
- WebGL のコンテキストを失ったときも、同じ `ModelAsset` から戻す。
- `RenderSnapshot` は中身を自分で持つ。取り出した後に Session が進んでも壊れない。
- 装備の台帳は `AttachmentManager` の 1 つだけ。GPU のデータは描画する側が番号で持つ。

## 2. 表情

表情は番号で扱う。0〜3 は標準（まばたき左右、眉左右）、4〜31 はキャラクターが名前を付けた独自の表情。

- 標準の 4 つは、これまでどおり Core が動かす。独自の表情は Session が重みを持ち、モーションは動かさない。
- 名前は Config の version 5 で宣言する。番号への変換は読み込み時の 1 回だけで、毎フレーム文字列を探さない。
- 素体に対象が無く、パーツにだけある表情は、空の配列で宣言する。

```json
{ "version": 5, "expressions": { "smile": [{ "node": "Head", "target": "Smile" }], "pout": [] } }
```

```ts
character.getOwnExpressions()          // ["smile"]。何かに結びついているものだけ
character.setExpression('smile', 0.8)  // 持っていなければ false
character.setExpression('smile', null) // 0 に戻る
```

### 目の形を変える表情とまばたき

モーフは足し算なので、笑顔の目にまばたきが重なると形が崩れる。目の形を変える表情は、`overrideBlink` に名前を書く。

```json
{ "version": 5, "expressions": { "smile": [], "pout": [] }, "overrideBlink": ["smile"] }
```

- 重みが上がるほど左右のまばたきを弱め、1 で止める。複数あれば重みを足す。モーションのまばたきにも `setExpression('blinkLeft', …)` にも効く。
- 表情を戻すと、まばたきも戻る。その表情に結びついた目を付けていないときは、弱めない。
- 自動では判断しない。口だけの表情でまで、まばたきが止まってしまうため。

1 プリミティブに結びつけられるのは、標準と独自を合わせて 4 つまで。別のキャラクターを読み込むと、独自の表情の重みは消える。

## 3. RFC から変えた点

| RFC の案 | こうした | 理由 |
|---|---|---|
| 所有型の `FrameSnapshot` と二重バッファ | 既存の `RenderSnapshot` が中身を持つ | 描画は同期で、1 フレームの中で使い切る |
| 世代つきの `AssetHandle` | 増えるだけの整数のまま | 番号を使い回さないので、古い番号はもう拒否される |
| `AssetRegistry` と 4 つの状態、`cpp/asset/` | 二重だった台帳を 1 つにするだけ | 読み込み中と失敗は TypeScript 側にあり、C++ には準備のできた物しか来ない。使う側も 1 つしかない |
| GPU の完了を待ってから解放 | そのまま解放 | 描画中のデータの寿命は、WebGL2 と sokol_gfx の下の API が守る |
| 公開する `NodeId` と `MorphId` | 名前で指定し、読み込み時に解決 | 番号を覚える利用者がいない |
| 接続点の補正を作者が書く | 近くの頂点の動きに合わせる | 変形 × 接続点の数だけ手で書くのは現実的でない |
| `accessories` と `appearance.accessories` の同時指定はエラー | 明示した `accessories` を優先 | 外見編集の RFC に合わせた。後から厳しくできる |
| 性能の受け入れ値は frame time の p95 | Session の CPU 時間で見る | ソフトウェア描画の環境では、p95 が描画の遅さで決まる |

## 4. 変更が見た目を変えないことの確かめ方

`runtime/test/browser/pixels.mjs` は、種と時計を固定した 13 場面を 2 つの版で描き、画素を比べる。

```sh
git worktree add ../base main && (cd ../base/runtime && npm ci && npm run build)
cd runtime && npm run build && node test/browser/pixels.mjs ../../base
```
