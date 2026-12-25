# ネイティブ描画と複数体の設計

対象は C ライブラリ 0.2.0。デスクトップアプリの描画として使う。姿勢だけを返す C ライブラリの経緯は [issue #27](https://github.com/tetra-mix/ambit-character-engine/issues/27) にある。npm パッケージの公開 API は変えない。

## 1. 足すもの

| 機能 | 利用者から見えること |
|---|---|
| 複数体 | 1 枚の描画先に、個体ごとの位置と大きさを渡して描く。同じパッケージの個体は GPU のデータを共有する |
| ネイティブ描画 | `ambit_renderer.h`（`anr_*`）。macOS は Metal、Windows は Direct3D 11、Linux は OpenGL |
| カタログ | `catalog.json` に並べた Asset Package を、ID で読み込む・装着する |

## 2. 層

```
core ─ model ─ attachment
        └ session     1 体。描画に依存しない（変更なし）
             ├ render/draw_list   何をどの順に描くか。GPU に依存しない（新規・共通）
             │    ├ render/renderer        WebGL2 ── wasm
             │    └ render/sokol_renderer  Metal・D3D11・OpenGL ─┐
             └ scene    複数の個体、世代、装備、GPU データの共有（新規・共通）├ api/ambit_renderer
package   character.json・accessory.json・catalog.json（新規）         │
surface   描画先。画面またはオフスクリーン（新規）─────────────────┘
```

- `scene` は GPU を `MeshStore`（転送と解放）としてだけ知る。WebGL2 と sokol_gfx のどちらの上にも置ける。
- 色の上書き、半透明の並べ替え、モーフの重み、個体の前後は `draw_list` が決める。WebGL2 とネイティブで同じ結果になる。
- 陰影の計算だけは、WebGL2 の GLSL と `shaders/character.glsl` の 2 か所にある。変えるときは両方を変える。
- 立ち位置の向き（`Controller::setFacing`）は、姿勢の合成の一番外側に掛ける。入力を追う視線（`setPointer`）は動きの間に薄れるが、向きは残る。Wasm にはまだ出していない。
- 姿勢だけを返す `ambit.h`（ABI 版 1）は変えない。描画は別のライブラリ `ambit_renderer` で、GPU の無いホストに依存を増やさない。

## 3. 複数体の描き方

個体ごとに長方形（物理ピクセル、左上原点）を渡す。各個体は自分の長方形に、1 体のときと同じ `framing` で収まる。

- 後に並べた個体が手前になる。奥行きの範囲を体数で分けるので、重なっても混ざらない。
- 半透明は個体ごとに不透明の後に描く。
- 時間が進むのは、その回に配置した個体だけ。隠した個体は止まる。
- 乱数の種は個体ごとに違う。同じモデルを並べても、同時にまばたきしない。

## 4. 個体と世代

`load` が成功すると、その個体は新しい世代に替わる。失敗したら前の世代が残る。前の世代への命令は `ANR_STALE` を返し、前の世代の `unload` は何もしない。装備は引き継がない。

## 5. 描画先の分担

| 持つもの | 場所 |
|---|---|
| 窓、入力、位置、タイマー、スリープの通知 | アプリ |
| GPU デバイス、色と深度のバッファ、画面への提出 | `surface` |

アプリは `CAMetalLayer` か `HWND` を渡すだけで、GPU の型を扱わない。試験はオフスクリーンの描画先を使い、窓なしで画素を読む。

sokol_gfx は状態をプロセスに 1 つしか持たない。そのため `anr_ctx` も同時に 1 つだけで、2 つ目は `ANR_UNSUPPORTED` になる。複数の個体は 1 つの `anr_ctx` に入れる。

## 6. Web への展開

いまの `Character` は、1 体ごとに Canvas・WebGL コンテキスト・Wasm を 1 つずつ使う。この版では、描画の内側だけを `draw_list` に載せ替え、`Renderer::draw` が複数の枠を受け取れるようにする。公開 API と見た目は変えない。

次の段階で、`Scene` を Wasm に載せ、1 枚の Canvas に複数体を置く公開 API を足す。決めることは、個体ごとのポインター入力の当たり判定、Session との対応、コンテキスト喪失からの復旧。

## 7. 対象外

- Linux の窓。オフスクリーンだけを用意する
- 会話、訪問、窓の移動。アプリの仕事
- Behavior・Profile・色の上書き・揺れを C から変える関数
