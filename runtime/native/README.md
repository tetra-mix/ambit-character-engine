# Ambit Character Engine の C ライブラリ

ブラウザ以外のアプリから、同じ GLB と活動状態でキャラクターを動かすための C の関数です。Web 版と同じ C++ の `Session`（`../cpp/session`）を使うので、同じ seed と同じ入力なら同じ動きになります。

**まだ描画はしません。** ホストが毎フレーム「今の姿勢」を受け取って、自分のレンダラーで描きます。npm パッケージには含まれず、ビルド済みのライブラリの配布もまだありません。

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

`ambit_abi_version()` が返す ABI の版（今は 1）は、ライブラリの版（今は 0.1.0）とは別です。

- 版 1 の間、`ambit_str`・`ambit_binding`・`ambit_anchor`・`ambit_event` の並びと大きさは変えません。項目が要るときは、新しい型と新しい関数を足します。
- `ambit_options`・`ambit_model_desc`・`ambit_snapshot` は末尾にだけ項目を足します。ホストは `struct_size` に自分の `sizeof` を入れます。

## 描画に使う値

`ambit_get_snapshot` が返す `root_column_major` は、GLB のシーン全体に掛ける行列です。`face` は、`ambit_binding` で結んだモーフの重みです。`extent_radius`・`extent_top`・`jump_height` は、画面に収める範囲を決めるための値です。Web 版の決め方は [`framing`](../cpp/core/frame.cpp) にあります。

`frame_no` は `ambit_tick` の回数、`model_generation` はモデルの交換の回数です。別のスレッドで描くときは、`model_generation` が古い画を捨ててください。

## まだできないこと

- アクセサリー、Behavior の変更、Profile、ポインターへの反応、表情の固定、Material の上書き
- `character.json` の読み込みと URL の取得（ホストが読み、値を `ambit_model_desc` に入れます）
- 見つからなかったノードやアンカーの警告の受け取り（その項目を除いて読み込みます）
- 描画、Android・iOS・Unity などのアダプター

動作を確かめた環境は、GitHub Actions の Linux（x86-64）・macOS（ARM64）・Windows（x86-64）です。実機のスマートフォンでは確かめていません。

配布物に組み込むときは、[依存ライセンス](../THIRD_PARTY_LICENSES.md)の glm と cgltf の表示が必要です。
