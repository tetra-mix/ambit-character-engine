# 例

初めてなら、[web/basic](web/basic/) から見てください。アプリに組み込んだ形は [chat](chat/) で見られます。

## ブラウザ（web/）

HTML 1 枚ずつの例です。[ランタイム](../runtime/README.md#ビルドとテスト)をビルドしてから、`runtime` で `npm run example` を実行し、表示された URL を開きます。HTML ファイルを直接開いても動きません。

| 例 | 見られること |
|---|---|
| [basic](web/basic/index.html) | すべての動作、状態、表情 |
| [accessories](web/accessories/index.html) | 帽子・メガネ・ヘッドホンの着せ替えと、状態に合わせた一時的な装着 |
| [behavior-customization](web/behavior-customization/index.html) | 状態ごとの動きを JSON で書き換える |
| [interactions](web/interactions/index.html) | クリックやポインターへの反応と、性格による違い |

## チャットアプリ（chat/）

[chat](chat/) は、React のチャット画面にキャラクターを組み込んだアプリです。動かし方は [chat/README.md](chat/README.md) にあります。

## デスクトップ（native/）

[C ライブラリ](../runtime/native/README.md)を使う例です。

| 例 | 見られること |
|---|---|
| [headless](native/headless/main.c) | 最小の使い方。描かずに 2 秒動かして、位置を出力する |
| [overlay-macos](native/overlay-macos/main.mm) | macOS の透過した窓に 2 体を出す |
| [overlay-windows](native/overlay-windows/main.cpp) | Windows の透過した窓に 2 体を出す |

overlay は、C ライブラリをビルドすると一緒にできます（[動かし方](../runtime/native/README.md#透過窓の見本)）。headless は、C ライブラリを `cmake --install` で入れてから、リポジトリのルートで次を実行します。

```sh
cmake -S examples/native/headless -B build/headless -DCMAKE_PREFIX_PATH=<入れた場所>
cmake --build build/headless
build/headless/headless 3Dmodels/boy/model.glb
```
