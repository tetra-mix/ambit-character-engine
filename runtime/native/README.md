# Ambit Character Engine の C ライブラリ

ブラウザ以外のアプリから使うライブラリは 2 つあります。

| ライブラリ | ヘッダー | すること |
|---|---|---|
| `ambit` | [ambit.h](../cpp/api/ambit.h) | 姿勢を計算する。描くのはホスト |
| `ambit_renderer` | [ambit_renderer.h](../cpp/api/ambit_renderer.h) | パッケージを読み込み、複数のキャラクターを動かして描く。[下の節](#描画ライブラリambit_renderer) |

`ambit` は、同じ GLB と活動状態でキャラクターを動かすための C の関数です。Web 版と同じ C++ の `Session`（`../cpp/session`）を使うので、同じ seed と同じ入力なら同じ動きになります。

**描画はしません。** ホストが毎フレーム「今の姿勢」を受け取って、自分のレンダラーで描きます。npm パッケージには含まれず、ビルド済みのライブラリの配布もまだありません。

## ビルド

CMake 3.24 以上と、C++20 と C11 のコンパイラが必要です。glm と cgltf は CMake がコミットを固定して取得します。

    cmake -S runtime/cpp -B build -DCMAKE_BUILD_TYPE=Release
    cmake --build build --config Release
    ctest --test-dir build -C Release
    cmake --install build --config Release --prefix <入れる場所>

既定は共有ライブラリです。静的ライブラリにするときは `-DAMBIT_SHARED=OFF` を付けます。静的ライブラリを C のプロジェクトから使うときは、C++ の標準ライブラリもリンクするために `project(… C CXX)` とします。

```cmake
find_package(ambit REQUIRED)
target_link_libraries(app PRIVATE ambit::ambit)
```

最小の使い方は [examples/headless](examples/headless/main.c) にあります。

## 約束

関数ごとの説明は [ambit.h](../cpp/api/ambit.h) にあります。

- **スレッド:** 1 つのインスタンスを同時に使えるのは 1 つのスレッドだけです。ロックもコールバックもありません。別のインスタンスとは何も共有しません。
- **メモリ:** 渡したポインタは、関数が戻るまでだけ使います。返る値はすべて呼ぶ側のバッファに写します。
- **時間:** ホストが `ambit_tick` で進めます。1 回に進むのは最大 0.1 秒です。止まっていた時間は取り戻しません。
- **座標:** 右手系で Y が上、行列は列優先、四元数は x, y, z, w です。左手系のエンジンでは、受け取る側で変換してください。
- **イベント:** 読まないまま 1024 件を超えると、古いものから捨てます。捨てた数は `ambit_get_event_stats` で分かります。
- **失敗:** 状態コードを返し、理由を `ambit_get_error` で読めます。GLB や設定が断られたときは、前のモデルがそのまま残ります。

## ABI の版

`ambit_abi_version()` が返す ABI の版（今は 1）は、ライブラリの版（今は 0.2.0）とは別です。

- 版 1 の間、`ambit_str`・`ambit_binding`・`ambit_anchor`・`ambit_event` の並びと大きさは変えません。項目が要るときは、新しい型と新しい関数を足します。
- `ambit_options`・`ambit_model_desc`・`ambit_snapshot` は末尾にだけ項目を足します。ホストは `struct_size` に自分の `sizeof` を入れます。

## 描画に使う値

`ambit_get_snapshot` が返す `root_column_major` は、GLB のシーン全体に掛ける行列です。`face` は、`ambit_binding` で結んだモーフの重みです。`extent_radius`・`extent_top`・`jump_height` は、画面に収める範囲を決めるための値です。Web 版の決め方は [`framing`](../cpp/core/frame.cpp) にあります。

`frame_no` は `ambit_tick` の回数、`model_generation` はモデルの交換の回数です。別のスレッドで描くときは、`model_generation` が古い画を捨ててください。

## まだできないこと

- アクセサリー、Behavior の変更、Profile、ポインターへの反応、表情の固定、Material の上書き
- `character.json` の読み込みと URL の取得（ホストが読み、値を `ambit_model_desc` に入れます）
- 見つからなかったノードやアンカーの警告の受け取り（その項目を除いて読み込みます）
- Android・iOS・Unity などのアダプター

この節は `ambit` の話です。動作を確かめた環境は、GitHub Actions の Linux（x86-64）・macOS（ARM64）・Windows（x86-64）です。実機のスマートフォンでは確かめていません。

## 描画ライブラリ（ambit_renderer）

macOS は Metal、Windows は Direct3D 11、Linux は OpenGL 4.1 で描きます。設計は [docs/native/Design.md](../../docs/native/Design.md) にあります。

```c
anr_surface* surface;
anr_ctx* ctx;
anr_surface_metal(layer, width, height, &surface);           // CAMetalLayer。Windows は anr_surface_window に HWND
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
- **数:** `anr_ctx` は同時に 1 つだけです。個体はいくつでも読み込めますが、1 回に描けるのは 2 体までです。
- **向き:** `anr_face(ctx, 1, 1, 48, 0)` で、個体を右へ 48 度向けます。動きの最中も、`ANR_REDUCED_MOTION` の間も向いたままです。2 体を向き合わせるには、左の個体に正、右の個体に負の角度を渡します。
- **座標:** 描画先の左上を原点とする物理ピクセルです。
- **時間:** 配置した個体だけが、最大 0.1 秒ずつ進みます。
- **失敗:** 状態コードを返し、理由を `anr_get_error` で読めます。`ANR_NO_TARGET` は次のフレームでやり直してください。`ANR_GPU_ERROR` は、Windows でドライバーが入れ替わったときなどに起きます。`anr_ctx` と `anr_surface` を作り直してください。
- **カタログ:** [3Dmodels/catalog.json](../../3Dmodels/catalog.json) のように、使うパッケージを並べます。ファイルはそのディレクトリの中に置きます。

CMake からは `find_package(ambit_renderer REQUIRED)` と `ambit::ambit_renderer` で使います。Linux でのビルドには OpenGL と EGL のヘッダー（Ubuntu では `libgl-dev` と `libegl-dev`）が要り、無ければこのライブラリだけを飛ばします。

シェーダーを変えたら `tools/build_shaders.sh` を実行し、`cpp/render/renderer.cpp` の GLSL も同じように変えてください。

### 透過窓の見本

[overlay-macos](examples/overlay-macos/main.mm) と [overlay-windows](examples/overlay-windows/main.cpp) は、透過窓に 2 体を出します。個体の上だけがクリックを受け、ドラッグで動かせます。スリープと画面の消灯の間は止まります。上のとおりにビルドすると、その OS の見本も一緒にできます。

    build/overlay-macos/overlay                   # Windows は build/Release/overlay.exe
    build/overlay-macos/overlay --idle-fps 5 --measure 60    # 60 秒測って、CPU・メモリ・フレーム間隔を出して終わる
    build/Release/overlay.exe --check screen.bmp  # Windows だけ。画面の画素を見て、本物のマウスを動かして検査する

### 確かめたこと

- Linux の OpenGL（Mesa のソフトウェア描画）、GitHub Actions の macOS の Metal と Windows の Direct3D 11 で、オフスクリーンの描画の画素を検査しています。
- 同じ時刻と乱数で描いた Web 版（WebGL2）とネイティブ（OpenGL）の画を比べると、違いは輪郭のアンチエイリアスがほとんどです（メガネをかけた 1 体、400×400）。
- 透過窓の見本を Apple M3・macOS 27.0 で動かしました。2 体、各 20 秒を 1 回ずつ測った目安です。見本のプロセスだけの値で、CPU は 1 コアを 100% とします。GPU と画面の合成は含みません。スリープからの復帰とドラッグは、自動では検査していません。

  | 待機のフレーム数 | CPU | メモリ | フレーム間隔 p95 |
  |---|---|---|---|
  | 5 fps | 1.0% | 85 MiB | 200 ms |
  | 15 fps | 3.0% | 84 MiB | 69 ms |
  | 30 fps | 5.6% | 84 MiB | 35 ms |
- Windows の見本は、GitHub Actions の Windows Server 2025 の画面で検査しています。透過、個体の横と上へのクリックの行き先、ドラッグ、スリープの通知での停止と復帰、描画先の作り直しです。この環境には GPU が無いので、実機での CPU とメモリは測れていません。画面の拡大率の変更と、本当のスリープも確かめていません。
- Linux の窓はありません。

## ライセンス

配布物に組み込むときは、[依存ライセンス](../THIRD_PARTY_LICENSES.md)の表示が必要です。`ambit` には glm と cgltf、`ambit_renderer` にはさらに sokol と JSON for Modern C++ が入ります。
