---
title: エラーと警告
description: エラーと警告のコードの意味と、確認するところです。
---

読み込みや設定に失敗すると、`code` の付いた `CharacterError` になります。存在しない状態の名前を渡したときなどは、`TypeError` か `RangeError` になります。

## エラー

| `code` | 意味 | 見るところ |
|---|---|---|
| `FETCH_FAILED` | ファイルを読み込めない | URL。Wasm なら、バンドラーの[設定](../../start/) |
| `WEBGL_UNAVAILABLE` | WebGPU も WebGL2 も使えない | ブラウザと、ハードウェア アクセラレーションの設定 |
| `CONTEXT_LOST` | GPU が使えなくなり、戻せなかった | ページを読み込み直す |
| `INVALID_PACKAGE` | `character.json`・`part.json`・`customization.json`・カタログの書き方が違う | 項目の名前と、フォルダの外を指していないか |
| `INVALID_CONFIG` | `config` の書き方が違う | 値の範囲と `version` |
| `INVALID_MODEL` | GLB が壊れているか、足りないものがある | 書き出しの設定 |
| `UNSUPPORTED_MODEL` | 使えない機能があるか、大きすぎる | [モデルの条件](../../models/create/#モデルの条件) |
| `INVALID_BEHAVIOR` | 仕草か反応の定義が違う | 動作の名前、範囲、同時に動かす場所の重なり |
| `INVALID_ATTACHMENT` | 小物の設定が違う | `accessory.json` と `equip` の設定 |
| `UNKNOWN_ASSET` | 読み込んでいない小物を使った | 先に `preload` したか |
| `UNKNOWN_ANCHOR` | 付ける点がキャラクターにない | `getAnchors()` |
| `DUPLICATE_ID` | 同じ ID を、違う中身でもう一度使った | 小物の `id` |
| `LIMIT_EXCEEDED` | 付けた物などが多すぎる | [上限](../config/#数と大きさの上限) |
| `UNKNOWN_MATERIAL` | その名前の Material がない | 小物の Material の名前 |
| `AMBIGUOUS_MATERIAL` | 同じ名前の Material が 2 つ以上ある | GLB の Material の名前 |
| `INVALID_APPEARANCE` | 見た目の JSON が違う | `characterId` と、項目の名前 |
| `UNKNOWN_PART` | パーツがカタログにない | `catalog` を渡したか |
| `INCOMPATIBLE_PART` | パーツがキャラクターか場所に合わない | `family` と `slot` |

`CONTEXT_LOST` 以外のエラーでは、表示中のキャラクターはそのまま残ります。

## 警告

警告が出ても、キャラクターは動きます。

| `code` | 意味 |
|---|---|
| `BINDING_MISSING` | 表情に書いたノードかターゲットが、モデルにない |
| `ANCHOR_MISSING` | 付ける点に書いたノードが、モデルにない |
| `MEASUREMENT_MISSING` | 寸法がないので、小物の大きさを高さだけで決めた |
| `PART_REVISION` | 保存した見た目と違う版のパーツを使った |
| `MATERIAL_DUPLICATED` | 同じ名前の Material が 2 つ以上ある（検証だけ） |
| `CUSTOMIZATION_MISSING` | どこからも使われないモーフターゲットがある（検証だけ） |
