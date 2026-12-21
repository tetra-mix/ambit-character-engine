# Ambit Chat

[assistant-ui](https://github.com/assistant-ui/assistant-ui) の React 用チャット UI に、Ambit Character Engine の 3D キャラクターを組み込むサンプルです。ブラウザは WebGL2 対応のものを使ってください。

## 試し方

1. 中央のカエルか入力欄のキャラクター名を押して、9 種類の中から相手を選びます。
2. 選択中のタイルの鉛筆で編集します。形状、メガネ、アクセサリー、テクスチャを選び、パレットで色を変えます。スマートフォンでは色の列を横にスクロールできます。
3. 名前を入力して「保存」を押します。プリセットから編集すると「カスタム」に追加され、カスタムを編集すると上書きされます。「＋」で新規作成、シャッフルでランダムな組み合わせから始められます。
4. 「旅行を計画」などの候補を選ぶか、メッセージを入力して送信します。返答待ちと回答中でキャラクターの動きが変わります。回答の停止、再生成、コピー、履歴の検索と削除も試せます。

入力欄の「＋」は 16,000 バイト以下の txt、md、csv、json の内容を入力欄に挿入します。送信前に内容を確認してください。履歴やカスタム設定はこのブラウザの localStorage に保存されます。共有端末での利用や機密情報の入力は避けてください。

## 起動

配布用 ZIP がある場合は、展開先の `server.mjs` があるフォルダーで、Node.js 22.12 以降を使って次を実行します。npm のインストール作業は不要です。

```sh
node server.mjs
```

[http://127.0.0.1:4173](http://127.0.0.1:4173) を開きます。ポートは環境変数 `PORT` で変更できます。

### リポジトリからビルドする場合

[ランタイムのビルド環境](../../runtime/README.md) を準備してください。リポジトリのルートで次を実行します。

```sh
cd runtime
npm ci
npm run build
cd ../examples/chat
npm ci
npm run build
npm start
```

開発中は `examples/chat` で `npm run dev` を使うと、Vite で変更を確認できます。

## 応答モード

初期状態は端末内で定型文を返すデモです。実際の AI で会話するには、OpenAI Chat Completions 互換の接続先をサーバーの環境変数で指定します。例えばローカルで互換サーバーが動いている場合、モデル名をお使いのものに置き換えて起動します。

```sh
AMBIT_BASE_URL=http://127.0.0.1:11434/v1 AMBIT_MODEL=your-model node server.mjs
```

- 接続先には `/chat/completions` が自動で付きます。ストリーミング応答に対応したサーバーが必要です。
- 認証が必要ならサーバーの環境変数 `AMBIT_API_KEY` にキーを設定します。ブラウザ向けの環境変数やソースコードには書かないでください。
- 画面上部の「Ambit Chat」からモデル名を選ぶと、次の送信や再生成から現在の会話が接続先に送信されます。ページを再読み込みするとデモに戻ります。
- このサーバーはローカルでの動作確認用です。ユーザー認証や利用制限は含みません。外部に公開せずに使ってください。

## 実装を読む

| ファイル | 役割 |
| --- | --- |
| `src/Chat.tsx` | assistant-ui のスレッド、入力、Markdown 表示。応答待ちで Thinking、回答中に Working、待機時に None を Ambit に設定 |
| `src/replies.ts` | デモ応答とストリーミングを切り替える ChatModelAdapter |
| `src/Studio.tsx` | 一覧、着せ替え、WebGL2 の表示とサムネイル保存 |
| `src/avatars.ts` | GLB の配色、質感、まばたき、モデル別の装着位置と accessories.equip |
| `src/main.tsx` | 会話の切り替え、検索、ローカル保存 |
| `server.mjs` | 静的ファイル配信、任意の AI 接続先への中継 |

モデルはビルド済みです。男の子はリポジトリの `3Dmodels/boy/model.glb` を参照します。ライオンと鷲はサンプル内の `public/shapes` に同梱しました。残りの 6 形状と装着物 8 点を再生成するには、`tools/sculpt.py` 冒頭の Python パッケージを用意して `python tools/sculpt.py` を実行します。プリセットのサムネイルは `node tools/portraits.mjs` で再生成できます。

## テスト

`npm run build` の後、`npm test` を実行します。Chromium のパスは既定で `/usr/bin/chromium` です。別の場所にある場合は環境変数 `CHROME_PATH` を設定してください。ローカルサーバーと模擬 API をテスト中だけ起動し、PC 幅とスマートフォン幅で着せ替え、保存、会話、再生成、停止、履歴復元、ストリーミングを確認します。スクリーンショットは `test-output/` に保存されます。

## ライセンス

Ambit の利用条件はリポジトリの LICENSE をご覧ください。assistant-ui は MIT ライセンスです。ビルドした依存ライブラリの表記は `dist/third-party.md`、ランタイムの依存ライブラリの表記は `runtime/THIRD_PARTY_LICENSES.md` にあります。
