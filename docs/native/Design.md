# ネイティブ描画と複数体の設計

対象は C ライブラリ（`crates/ambit-native`）。デスクトップアプリの描画として使う。姿勢だけを返す C ライブラリの経緯は [issue #27](https://github.com/tetra-mix/ambit-character-engine/issues/27) にある。全体の形は [ランタイムの土台の設計](../architecture/Design.md)。

## 1. できること

| 機能 | 利用者から見えること |
|---|---|
| 複数体 | 1 枚の描画先に、個体ごとの位置と大きさを渡して描く。同じパッケージの個体は GPU のデータを共有する |
| ネイティブ描画 | `ambit_renderer.h`（`anr_*`）。macOS は Metal、Windows は Direct3D 12、Linux は Vulkan か OpenGL |
| カタログ | `catalog.json` に並べた Asset Package を、ID で読み込む・装着する |

## 2. 層

```
ambit-core ── character_ffi    ambit.h。姿勢だけを返す。GPU は要らない
   └ ambit-render
        └ scene                複数の個体、世代、装備、GPU のデータの共有
             ├ package         character.json・accessory.json・catalog.json
             ├ surface         描画先。画面またはオフスクリーン
             └ renderer_ffi    ambit_renderer.h
```

- 色の上書き、半透明の並べ替え、モーフの重み、個体の前後は `ambit-core` の `view` が決める。Web とネイティブで同じ結果になる。
- 揺れと伸び縮み（`anr_bend`）、続く表情（`anr_express`）は、状態だけを受け取る。物理の計算とイージングは使う側が持つ。
- 影（`anr_cast`）も状態だけを受け取る。体の形の影は、縦横半分の大きさのマスクに描き、横、縦の順にぼかして、全員の後ろに重ねる。足もとの影は、縁のないだ円を 1 枚描くだけで、ぼかしの処理は要らない。影を一度も頼まなければ、シェーダーもテクスチャも作らない。
- 一度限りの反応（`anr_react`）は、気持ちの名前と強さを受け取る。どの動きで見せるかは `ambit-core` の `reaction` が決める。なぜそう感じるかと、強さのもとになる性格は使う側が持つ。Web にはまだ出していない。
- 立ち位置の向き（`anr_face`）は、姿勢の合成の一番外側に掛ける。入力を追う視線は動きの間に薄れるが、向きは残る。Web にはまだ出していない。
- ライブラリは 1 つで、`ambit.h` と `ambit_renderer.h` の両方が入る。GPU の無いホストは `-DAMBIT_RENDERER=OFF` で描画を外せる。
- ヘッダーは Rust に書き換える前と同じ。関数と定数を足すだけにして、すでにあるものの形は変えない。

## 3. 複数体の描き方

個体ごとに長方形（物理ピクセル、左上原点）を渡す。各個体は自分の長方形に、1 体のときと同じ `framing` で収まる。

- 一度に配置できるのは 8 体まで（`ANR_MAX_PLACEMENTS`）。マスコットのそばに置く小道具（`3Dmodels/props`）も 1 体に数える。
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

アプリは `CAMetalLayer`、`HWND`、Wayland の `wl_surface` のどれかを渡すだけで、GPU の型を扱わない。試験はオフスクリーンの描画先を使い、窓なしで画素を読む。

`anr_ctx` は 1 つの描画先に 1 つ。窓を分けるなら、窓ごとに `anr_surface` と `anr_ctx` を作る（sokol_gfx のころは、プロセスに 1 つだけだった）。

Windows では、透過窓のために DirectComposition で画面に出す（wgpu の `DxgiFromVisual`）。Wayland では Vulkan だけを使う（wgpu の OpenGL は窓を透過できない）。見えていない窓で止まらないように、Mailbox で画面に出す。重ね方、拡大率、入力の範囲は `wl_surface` を作ったアプリが決める。使えない GPU では失敗を返すので、アプリはオフスクリーンに描いて画素を読む。

環境変数 `WGPU_BACKEND`（`vulkan`・`gl`・`dx12`・`metal`）で、使う API を選べる。

## 6. Web への展開

いまの `Character` は 1 体ごとに Canvas と GPU のデバイスを 1 つずつ使う。Wasm は共有する。1 枚の Canvas に複数体を置く公開 API を足すときは、`scene` を Web からも使えるように移す。決めることは、個体ごとのポインター入力の当たり判定、Session との対応、GPU を失ったときの復旧。

## 7. 対象外

- X11 の窓。オフスクリーンだけを用意する
- 会話、訪問、窓の移動。アプリの仕事
- Behavior・Profile・色の上書き・揺れを C から変える関数
