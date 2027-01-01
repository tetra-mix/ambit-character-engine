---
title: デスクトップアプリで使う
description: C ライブラリで、ブラウザなしにキャラクターを動かして描きます。
---

ブラウザ以外のアプリからは、C のライブラリを使います。動きを決める部分も、描く部分も Web と同じです。

ライブラリは 1 つで、ヘッダーが 2 つあります。

| ヘッダー | すること | 使うとき |
|---|---|---|
| `ambit_renderer.h` | 読み込んで、動かして、窓に描く | 透過した窓にキャラクターを出すアプリなど |
| `ambit.h` | 姿勢だけを計算する | ゲームエンジンなど、自分で描くとき |

描画には、macOS では Metal、Windows では Direct3D 12、Linux では Vulkan か OpenGL を使います。

## ビルド

Rust、CMake 3.24 以上、C コンパイラが必要です。ビルド済みのライブラリは、まだ配布していません。

```sh
cmake -S runtime/native -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
cmake --install build --config Release --prefix <入れる場所>
```

アプリの CMake からは、次のように使います。

```cmake
find_package(ambit REQUIRED)
target_link_libraries(app PRIVATE ambit::ambit)
```

## 描く

```c
#include <ambit_renderer.h>

#define STR(s) ((anr_str){(s), sizeof(s) - 1})

anr_surface* surface;
anr_ctx* ctx;

anr_surface_metal(layer, width, height, &surface); /* macOS の CAMetalLayer */
anr_create(surface, STR("3Dmodels/catalog.json"), &ctx);
anr_load(ctx, 1, 1, STR("soft-boy"));
anr_apply(ctx, 1, 1, ANR_ACTIVITY, STR("Thinking"), STR(""));

/* 1 フレームごとに呼ぶ。dt は前からの秒数 */
anr_placement place = {1, 1, 0, 0, 320, 320};
anr_frame(ctx, &place, 1, dt);

/* 終わるとき */
anr_destroy(&ctx);
anr_surface_destroy(&surface);
```

`anr_load` の 2 つの数は、キャラクターの番号と、読み込みの世代です。どちらもアプリが決めます。1 つの窓に 8 体まで描けます。

描く先は、環境に合わせて選びます。

| 関数 | 描く先 |
|---|---|
| `anr_surface_metal` | macOS の `CAMetalLayer` |
| `anr_surface_window` | Windows の `HWND` |
| `anr_surface_wayland` | Linux の Wayland の `wl_surface` |
| `anr_surface_offscreen` | 窓を使わない。`anr_surface_read` で画素を読む。X11 ではこれを使う |

## よく使う関数

| 関数 | すること |
|---|---|
| `anr_apply` | 状態を変える（`ANR_ACTIVITY`）、動作を見せる（`ANR_PLAY`）、小物を付ける（`ANR_EQUIP`）、外す（`ANR_REMOVE`）など |
| `anr_dress` | [保存した見た目](../../guides/appearance/#保存して戻す)の JSON を着せる |
| `anr_express` | 表情を保つ |
| `anr_react` | 喜ぶ、気づくなどの気持ちを 1 回見せる。動きは Ambit が選ぶ |
| `anr_face` | 向きを変える。2 体を向き合わせるときなど |
| `anr_bend`・`anr_cast` | 傾きと伸び縮み、影 |

状態と動作の名前は、Web と同じです。

## 守ること

- 関数は、すべて同じスレッドから呼びます。macOS ではメインスレッドです。
- どの関数も、うまくいけば 0（`ANR_OK`）を返します。それ以外のときの理由は `anr_get_error` で読めます。
- `ANR_NO_TARGET` が返ったら、次のフレームでもう一度呼びます。
- `ANR_GPU_ERROR` が返ったら、`anr_ctx` と `anr_surface` を作り直します。Windows でグラフィックのドライバーが入れ替わったときなどに起こります。

## もっと知る

- [C ライブラリの説明](https://github.com/tetra-mix/ambit-character-engine/blob/main/runtime/native/README.md)には、全部の関数の使い方と、確かめた環境、まだできないことがあります。
- 例は [examples/native](https://github.com/tetra-mix/ambit-character-engine/tree/main/examples/native) に 3 つあります。窓を使わない `headless`、透過した窓に出す `overlay-macos` と `overlay-windows` です。
- ヘッダーの [ambit_renderer.h](https://github.com/tetra-mix/ambit-character-engine/blob/main/runtime/crates/ambit-native/include/ambit_renderer.h) と [ambit.h](https://github.com/tetra-mix/ambit-character-engine/blob/main/runtime/crates/ambit-native/include/ambit.h) に、関数ごとの約束が書いてあります。
