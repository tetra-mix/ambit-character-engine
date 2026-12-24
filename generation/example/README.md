# 手順を試す

リポジトリにあるキャラクターで、[手順](../README.md) の 3 と 4 を試せます。先に [ランタイム](../../runtime/README.md) をビルドし、リポジトリのルートで実行してください。

```sh
node runtime/bin/validate.mjs 3Dmodels/boy/character.json --format json --local-only
node runtime/bin/validate.mjs 3Dmodels/accessories/hat/accessory.json --against 3Dmodels/boy/character.json --format json --local-only
```

どちらも、問題がなければ `issues` が空で、終了コードは 0 です。

| 例 | 見るところ |
|---|---|
| [Soft Boy](../../3Dmodels/boy/) | まばたきを目とハイライトの 2 つの node に結び付ける書き方。装備ごとの補正 |
| [round・wide](../../3Dmodels/test/) | `position` だけで書いたアンカー。表情のないキャラクター |
