# ランタイムの土台の設計

Rust で書き、wgpu で描く。版 0.5 までの C++（WebGL2・sokol_gfx）は、同じ動きをすることを確かめてから消した（§5）。§2 と §3 の決定は、C++ のころの RFC「Ambit Architecture Refactoring」の Phase 0〜3 から引き継いでいる。

## 1. 形

```
crates/ambit-core     キャラクターの状態を決める。GPU にも OS にも依存しない
   │ CharacterState
crates/ambit-render   wgpu で描く。WebGPU・WebGL2・Metal・Direct3D 12・Vulkan・OpenGL で同じシェーダー
   ├ crates/ambit-web      Wasm。TypeScript（src/）から使う
   └ crates/ambit-native   C の関数。デスクトップアプリから使う
```

1 体の中は、次の順に決まる。

```
Behavior（活動状態ごとの自動の仕草） ─ 切れる
   ↓ 動きの命令              ↑ play で直接命令できる
Motion → Expression → Appearance → CharacterState
```

- 「どう動くか」は Ambit、「なぜ、いつ動くか」は使う側の仕事。使う側が自分で決めるときは `setGestures(false)`（C では `ANR_GESTURES`）で Behavior の仕草だけを切る。呼吸・まばたき・姿勢は残る。性格は Ambit に入れない。
- モデルは GLB のまま。形を変えるときは、同じ `ModelAsset` から `bind` をやり直す。いつも元の頂点から計算するので、誤差がたまらない。
- GPU を失ったときも、同じ `ModelAsset` から戻す。
- 装備の台帳は `Attachments` の 1 つだけ。GPU のデータは描画する側が番号で持つ。

### Web で 2 つの Wasm を作る理由

ブラウザに WebGPU があれば、wgpu はそれを呼ぶだけで済む。WebGL2 には、シェーダーの変換と資源の管理を Wasm に入れて運ぶ必要がある。gzip での大きさは、WebGPU 版が約 0.17 MB、WebGL2 版が約 0.8 MB（C++ 版は約 0.1 MB）。1 つにまとめると全員が大きい方を読むので、分けて片方だけを読む。

### 採用しなかったもの

- **Bevy:** 最小の表示でも Wasm が gzip で 4 MB を超える。Ambit が要るのはそのうちの描画だけで、それは wgpu にある。
- **ESP32 などの小さな機器の描画:** まだ作っていない。`ambit-core` の状態を別の描画に渡す形で足せる。

## 2. 表情

表情は番号で扱う。0〜3 は標準（まばたき左右、眉左右）、4〜31 はキャラクターが名前を付けた独自の表情。

- 標準の 4 つは、これまでどおり Core が動かす。独自の表情は Session が重みを持ち、モーションは動かさない。
- 名前は Config の version 5 で宣言する。番号への変換は読み込み時の 1 回だけで、毎フレーム文字列を探さない。
- 素体に対象が無く、パーツにだけある表情は、空の配列で宣言する。
- 1 つのプリミティブは、いくつの表情に結び付いてもよい。1 枚の絵で混ぜるのは、重みの大きい 4 つまで（`view.rs` の `heaviest`）。頂点バッファの差し込み口が 4 つで済み、シェーダーは表情の数を知らない。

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
| 所有型の `FrameSnapshot` と二重バッファ | 1 フレームの間だけ借りる `CharacterState` | 描画は同期で、1 フレームの中で使い切る。借りている間に進めることは、Rust がコンパイル時に断る |
| 世代つきの `AssetHandle` | 増えるだけの整数のまま | 番号を使い回さないので、古い番号はもう拒否される |
| `AssetRegistry` と 4 つの状態 | 二重だった台帳を 1 つにするだけ | 読み込み中と失敗は TypeScript 側にあり、Rust には準備のできた物しか来ない。使う側も 1 つしかない |
| GPU の完了を待ってから解放 | そのまま解放 | 描画中のデータの寿命は、wgpu が守る |
| 公開する `NodeId` と `MorphId` | 名前で指定し、読み込み時に解決 | 番号を覚える利用者がいない |
| 接続点の補正を作者が書く | 近くの頂点の動きに合わせる | 変形 × 接続点の数だけ手で書くのは現実的でない |
| `accessories` と `appearance.accessories` の同時指定はエラー | 明示した `accessories` を優先 | 外見編集の RFC に合わせた。後から厳しくできる |
| 性能の受け入れ値は frame time の p95 | Session の CPU 時間で見る | ソフトウェア描画の環境では、p95 が描画の遅さで決まる |

## 4. 変更が見た目を変えないことの確かめ方

`runtime/test/browser/pixels.mjs` は、種と時計を固定した 13 場面を 2 つの版で描き、画素を比べる。輪郭の画素は、隣の画素を混ぜた値の範囲なら同じとみなす。`GPU=webgpu` を付けると、手元の版を WebGPU で描く。

```sh
git worktree add ../base main && (cd ../base/runtime && npm ci && npm run build)
cd runtime && npm run build && node test/browser/pixels.mjs ../../base
```

## 5. C++ から移したときに確かめたこと

- 同じ入力の 1 分間を種を 3 つ変えて動かし、姿勢・行列の差は最大 2×10⁻⁷、出来事と Asset の解放の順番はすべて同じ。そのうち 1 本の記録を `crates/ambit-core/tests/golden/` に残し、`cargo test` で毎回比べる（差は 10⁻⁴ まで）。
- 画は、デスクトップの 16 枚（Vulkan と OpenGL）と Web の 13 枚（WebGPU と WebGL2）を C++ 版と比べた。違うのは輪郭の画素と、1 画素より細い線の数画素だけ。解像度を上げると縮むので、原因はアンチエイリアスの標本の位置の違い。どちらもソフトウェア描画で比べた。
