# Ambit Chat

[assistant-ui](https://github.com/assistant-ui/assistant-ui) の React 用チャット UI に、Ambit Character Engine の 3D キャラクターを組み込むサンプルです。ブラウザは WebGPU か WebGL2 に対応したものを使ってください。

## 試し方

男の子の 3D モデル Soft Boy とチャットする画面です。このサンプルでは表示名を「ハル」としています。

1. 「旅行を計画」などの候補を選ぶか、メッセージを入力して送信します。
2. 返答待ちと回答中で男の子の動きが変わります。回答の停止、再生成、コピーを試せます。
3. サイドバーから過去の会話を開いたり、検索、削除したりできます。

### アクセサリー

画面上部の「アクセサリー」（メガネのアイコン）、男の子の顔、または設定画面の「アクセサリー」を押します。会話中も変更できます。

- メガネは丸メガネ、サングラス、スクエアから、小物はヘッドホン、帽子、蝶ネクタイから 1 つずつ選べます。それぞれの色は項目名の右にある色見本で調整します。
- 「なし」で片方を外せます。「リセット」で両方を外し、色も初期状態に戻します。
- 「保存する」でチャットに反映します。右上の × や Esc で閉じると、試着中の変更は破棄されます。

### ファイルと保存先

入力欄の「＋」は 16,000 バイト以下の txt、md、csv、json の内容を入力欄に挿入します。送信前に内容を確認してください。履歴、表示名、アクセサリーの設定はこのブラウザの localStorage に保存されます。共有端末での利用や機密情報の入力は避けてください。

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
| `src/Haru.tsx` | 男の子のモデルと表情設定の読み込み、活動状態に応じた動作、WebGPU も WebGL2 も使えない場合の静止画表示 |
| `src/Accessories.tsx` | 選択、色の変更、3D プレビューと保存 |
| `src/outfit.ts` | 保存データの検証、装着位置と色の設定、Ambit の AppearancePreset への変換 |
| `src/main.tsx` | 会話の切り替え、検索、ローカル保存 |
| `server.mjs` | 静的ファイル配信、任意の AI 接続先への中継 |

モデルと設定はリポジトリの `3Dmodels/boy/model.glb` と `3Dmodels/boy/character.json` を参照します。装着位置の設定と帽子のモデルは `3Dmodels/accessories/` を使い、ほかのモデルは `public/wear/` に同梱しています。丸メガネとサングラスの共通フレーム、ヘッドホンはリポジトリ内で `python3 tools/make_wear.py` を実行すると再生成できます。送信後も同じ 3D インスタンスを使い、画面上部に小さく表示します。

## テスト

`npm run build` の後、`npm test` を実行します。Chromium のパスは既定で `/usr/bin/chromium` です。別の場所にある場合は環境変数 `CHROME_PATH` を設定してください。ローカルサーバーと模擬 API をテスト中だけ起動し、PC 幅とスマートフォン幅で男の子の表示、試着、保存と再読み込み、取り消し、会話、再生成、停止、履歴復元、ストリーミングを確認します。スクリーンショットは `test-output/` に保存されます。

## ライセンス

Ambit の利用条件はリポジトリの LICENSE をご覧ください。assistant-ui は MIT ライセンスです。ビルドした依存ライブラリの表記は `dist/third-party.md`、ランタイムの依存ライブラリの表記は `runtime/THIRD_PARTY_LICENSES.md` にあります。
