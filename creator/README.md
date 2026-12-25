# Ambit Creator

キャラクターの髪、目、眉、鼻、口、色、顔の形、小物を選び、組み合わせを JSON に保存する画面です。

## 起動

Node.js 22.12 以降を使います。先に [runtime](../runtime/) と [react](../react/) をビルドしてください。

```sh
npm install
npm run dev
```

`npm run build` は `dist/` に静的なファイルを作ります。サーバーの処理はないので、どの Web サーバーにも置けます。

## 使い方

- 右のタブで編集する場所を選びます。パーツ、色、形の調整はその場で反映されます。
- キャラクターをドラッグすると回り、ホイールで拡大します。下のボタンで表情と動きを試せます。表情のボタンは、キャラクターが宣言した独自の表情から作られます。
- 「元に戻す」は 100 回までさかのぼれます。Ctrl+Z（Mac は ⌘Z）でも使えます。
- 「保存」は `<キャラクターの ID>.look.json` をダウンロードします。「開く」で読み戻せます。読めないファイルを開いても、今の見た目は変わりません。
- 編集中の内容はこのブラウザの localStorage に残ります。

保存したファイルは、そのまま SDK に渡せます。

```js
await character.appearance.apply(await (await fetch('human-v1.look.json')).json())
```

## 別のキャラクターを編集する

`catalog.json` のある [3Dmodels](../3Dmodels/) がそのまま配信されます。`?character=<catalog.json からの相対パス>` で対象を変えられます。既定は `human/character.json` です。

タブと項目は、すべてキャラクターの `customization.json` とカタログから作られます。画面側にキャラクターごとの設定はありません。

## テスト

```sh
npm run build
npm test
```

`CHROME_PATH` で Chrome の場所を変えられます。写真は `test-output/` に出ます。
