# Ambit Character Engine の C ライブラリ

ブラウザ以外のアプリから使うライブラリです。ライブラリは 1 つで、ヘッダーは 2 つあります。

| ヘッダー | すること |
|---|---|
| [ambit.h](../crates/ambit-native/include/ambit.h) | 姿勢を計算する。描くのはホスト |
| [ambit_renderer.h](../crates/ambit-native/include/ambit_renderer.h) | パッケージを読み込み、複数のキャラクターを動かして描く。[下の節](#描画ambit_rendererh) |

Web 版と同じ `ambit-core` を使うので、同じ seed と同じ入力なら同じ動きになります。npm パッケージには含まれず、ビルド済みのライブラリの配布もまだありません。

## ビルド

Rust（[rustup](https://rustup.rs/)）と CMake 3.24 以上、C コンパイラが必要です。

    cmake -S runtime/native -B build -DCMAKE_BUILD_TYPE=Release
    cmake --build build --config Release
    ctest --test-dir build -C Release
    cmake --install build --config Release --prefix <入れる場所>

既定は共有ライブラリです。`-DAMBIT_SHARED=OFF` で静的ライブラリに、`-DAMBIT_RENDERER=OFF` で `ambit.h` だけになります。

Rust のアプリから静的にリンクするときは、環境変数 `CARGO_PROFILE_RELEASE_LTO=off` を付けて `crates/ambit-native` をビルドしてください。付けないと Rust の標準ライブラリが埋め込まれ、アプリ側のものと名前がぶつかります。

```cmake
find_package(ambit REQUIRED)
target_link_libraries(app PRIVATE ambit::ambit)
```

最小の使い方は [examples/native/headless](../../examples/native/headless/main.c) にあります。

## 約束

関数ごとの説明は [ambit.h](../crates/ambit-native/include/ambit.h) にあります。

- **スレッド:** 1 つのインスタンスを同時に使えるのは 1 つのスレッドだけです。ロックもコールバックもありません。別のインスタンスとは何も共有しません。
- **メモリ:** 渡したポインタは、関数が戻るまでだけ使います。返る値はすべて呼ぶ側のバッファに写します。
- **時間:** ホストが `ambit_tick` で進めます。1 回に進むのは最大 0.1 秒です。止まっていた時間は取り戻しません。
- **座標:** 右手系で Y が上、行列は列優先、四元数は x, y, z, w です。左手系のエンジンでは、受け取る側で変換してください。
- **イベント:** 読まないまま 1024 件を超えると、古いものから捨てます。捨てた数は `ambit_get_event_stats` で分かります。
- **失敗:** 状態コードを返し、理由を `ambit_get_error` で読めます。GLB や設定が断られたときは、前のモデルがそのまま残ります。

## ABI の版

`ambit_abi_version()` が返す ABI の版（今は 1）は、ライブラリの版（今は 0.6.0）とは別です。

- 版 1 の間、`ambit_str`・`ambit_binding`・`ambit_anchor`・`ambit_event` の並びと大きさは変えません。項目が要るときは、新しい型と新しい関数を足します。
- `ambit_options`・`ambit_model_desc`・`ambit_snapshot` は末尾にだけ項目を足します。ホストは `struct_size` に自分の `sizeof` を入れます。

## 描画に使う値

`ambit_get_snapshot` が返す `root_column_major` は、GLB のシーン全体に掛ける行列です。`face` は、`ambit_binding` で結んだモーフの重みです。`extent_radius`・`extent_top`・`jump_height` は、画面に収める範囲を決めるための値です。Web 版の決め方は [`frame.rs`](../crates/ambit-core/src/frame.rs) にあります。

`frame_no` は `ambit_tick` の回数、`model_generation` はモデルの交換の回数です。別のスレッドで描くときは、`model_generation` が古い画を捨ててください。

## まだできないこと

- アクセサリー、Behavior の変更、Profile、ポインターへの反応、表情の固定、Material の上書き
- `character.json` の読み込みと URL の取得（ホストが読み、値を `ambit_model_desc` に入れます）
- 見つからなかったノードやアンカーの警告の受け取り（その項目を除いて読み込みます）
- Android・iOS・Unity などのアダプター

この節は `ambit.h` の話です。動作を確かめた環境は、GitHub Actions の Linux（x86-64）・macOS（ARM64）・Windows（x86-64）です。実機のスマートフォンでは確かめていません。

## 描画（ambit_renderer.h）

macOS は Metal、Windows は Direct3D 12、Linux は Vulkan か OpenGL で描きます。設計は [docs/native/Design.md](../../docs/native/Design.md) にあります。

```c
anr_surface* surface;
anr_ctx* ctx;
anr_surface_metal(layer, width, height, &surface);           // CAMetalLayer。Windows は anr_surface_window に HWND、Wayland は anr_surface_wayland に wl_surface
anr_create(surface, STR("3Dmodels/catalog.json"), &ctx);
anr_load(ctx, 1, 1, STR("soft-boy"));                        // 個体 1、世代 1
anr_load(ctx, 2, 1, STR("test-round"));
anr_apply(ctx, 1, 1, ANR_EQUIP, STR("glasses"), STR(""));
anr_apply(ctx, 2, 1, ANR_PLAY, STR("LittleHop"), STR(""));

anr_placement both[] = {{1, 1, 0, 0, 320, 320}, {2, 1, 336, 0, 320, 320}};
anr_frame(ctx, both, 2, dt);                                 // 進めて、描いて、画面に出す

anr_destroy(&ctx);
anr_surface_destroy(&surface);
```

- **外見:** `customization` を持つキャラクターは既定の見た目で出ます。`anr_dress(ctx, 1, 1, preset)` に [外見プリセット](../../docs/v0.6/Appearance.md) の JSON（64 KiB まで）を渡すと着替えます。失敗したら前の見た目のままです。ファイルと GPU の処理をその場で行うので、毎フレーム呼ばないでください。
- **スレッド:** すべて 1 つのスレッドから呼びます。macOS ではメインスレッドです。
- **数:** `anr_ctx` は `anr_surface` 1 つにつき 1 つです。個体はいくつでも読み込めますが、1 回に描けるのは 2 体までです。
- **向き:** `anr_face(ctx, 1, 1, 32, 0)` で、個体を右へ 32 度向けます。動きの最中も、`ANR_REDUCED_MOTION` の間も向いたままです。2 体を向き合わせるには、左の個体に正、右の個体に負の角度を渡します。
- **揺れと伸び縮み:** `anr_bend(ctx, 1, 1, 12, 0.9)` で、個体を右へ 12 度傾け、背を 9 割に縮めます。すぐその形になり、次に呼ぶまで続きます。揺れや着地を使う側で計算し、毎フレーム渡すためのものです。`ANR_REDUCED_MOTION` の間は効きません。
- **影:** `anr_shadow s = {8, 8, 5, 0.36, 128, 240, 48, 14, 0.5}; anr_cast(ctx, 1, 1, &s);` で、個体の形のやわらかい影を後ろに、だ円の影を足もとに描きます。次に呼ぶまで続き、NULL を渡すと消えます。動作で跳ねている間は、足もとの影がひとりでに小さく薄くなります。配置を動かして持ち上げるときは、使う側が毎フレーム渡し直します。影はすべての個体の後ろに描かれ、描画先の端で切れます。
- **続く表情:** `anr_express(ctx, 1, 1, STR("worry"), 0.8)` で、キャラクターが名前を付けた表情を保ちます。`eyelids` は両目のまぶたです。負の重みを渡すと、やめます。目の形を変える表情の間は、まばたきをしません。
- **反応:** `anr_react(ctx, 1, 1, ANR_ENJOY, 0.8)` で、気持ちを一度だけ見せます。どの動きにするかは Ambit が選びます。強さは 0〜1 で、毎回渡します。`ANR_REDUCED_MOTION` の間は、体だけで見せる反応は何も動かずに成功を返します。
- **仕草:** `anr_apply(ctx, 1, 1, ANR_GESTURES, STR("off"), STR(""))` で、待っている間の自動の仕草を止めます。呼吸とまばたきは続きます。
- **Linux の窓:** `anr_surface_wayland(display, surface, width, height, &out)` で、Wayland の `wl_surface` に直接描きます。透過には Vulkan が要ります。使えないときは `ANR_GPU_ERROR` を返すので、`anr_surface_offscreen` に描いて `anr_surface_read` で読んでください。X11 の窓には、いつもこの読む方法を使います。
- **座標:** 描画先の左上を原点とする物理ピクセルです。
- **時間:** 配置した個体だけが、最大 0.1 秒ずつ進みます。
- **失敗:** 状態コードを返し、理由を `anr_get_error` で読めます。`ANR_NO_TARGET` は次のフレームでやり直してください。`ANR_GPU_ERROR` は、Windows でドライバーが入れ替わったときなどに起きます。`anr_ctx` と `anr_surface` を作り直してください。
- **カタログ:** [3Dmodels/catalog.json](../../3Dmodels/catalog.json) のように、使うパッケージを並べます。ファイルはそのディレクトリの中に置きます。

CMake からは `ambit.h` と同じ `ambit::ambit` で使います。Linux のビルドに OpenGL や Vulkan のヘッダーは要りません。

シェーダーは `crates/ambit-render/src/character.wgsl` の 1 つだけです。

### 透過窓の見本

[overlay-macos](../../examples/native/overlay-macos/main.mm) と [overlay-windows](../../examples/native/overlay-windows/main.cpp) は、透過窓に 2 体を出します。個体の上だけがクリックを受け、ドラッグで動かせます。スリープと画面の消灯の間は止まります。上のとおりにビルドすると、その OS の見本も一緒にできます。

    build/overlay-macos/overlay                   # Windows は build/Release/overlay.exe
    build/overlay-macos/overlay --idle-fps 5 --measure 60    # 60 秒測って、CPU・メモリ・フレーム間隔を出して終わる
    build/Release/overlay.exe --check screen.bmp  # Windows だけ。画面の画素を見て、本物のマウスを動かして検査する

### 確かめたこと

- Linux の Vulkan（Mesa のソフトウェア描画）、GitHub Actions の macOS の Metal と Windows の Direct3D 12 で、オフスクリーンの描画の画素を検査しています。
- Windows の見本は、GitHub Actions の Windows Server 2025 の画面で検査しています。透過、個体の横と上へのクリックの行き先、ドラッグ、スリープの通知での停止と復帰、描画先の作り直しです。macOS の見本は、数秒描いて、クリックの行き先を OS に尋ねるところまでです。
- 実機の GPU では、まだ動かしていません。CPU とメモリも測り直していません（C++ と sokol_gfx のころは、Apple M3 で 2 体、待機 15 fps のとき CPU 3.0%・84 MiB でした）。画面の拡大率の変更と、本当のスリープも確かめていません。
- Linux の Wayland の窓は、仮の画面（Sway、KWin、GNOME）の上の anone で、Mesa のソフトウェア描画を使って、透過と大きさの変更を見ました。自動の検査はありません。

## ライセンス

配布物に組み込むときは、[依存ライセンス](../THIRD_PARTY_LICENSES.md)の表示が必要です。一覧に、どの OS で入るかも書いてあります。
