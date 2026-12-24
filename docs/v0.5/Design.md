# Ambit Character Engine v0.5 設計書

宣言的な Session。対象 v0.5.0、v0.4 の上に足す差分設計。

検討の経緯は [issue #26](https://github.com/tetra-mix/ambit-character-engine/issues/26) にある。Asset の形式は変えない。

## 1. 利用者に提供するもの

| 機能 | 利用者から見えること |
|---|---|
| Session | `createCharacterSession` にあるべき状態を渡すと、差分だけがキャラクターに反映される |
| React | `src`・`size`・`onStateChange`・`aria-label`。中身は Session の薄い包み |
| Web Component | `<ambit-character>`。`ambit-character/web-component` から明示して登録する |
| 中断 | `Character.create`・`loadModel`・`loadPackage` が `AbortSignal` を受ける |
| `setFps` | 描画の上限を作り直さずに変えられる |

## 2. 反映の 2 つの経路

- **すぐ反映するもの**: `activity`・`paused`・`fps`・`profile`・`interactions`。通信が要らないので、モデルや装備の読み込みも、その失敗も待たない。v0.4 §12.2 の「Activity は待たない」を引き継ぐ。
- **順に反映するもの**: モデル → `assets` → `behaviors`・`behaviorPatches` → `accessories`。途中で状態が変わったら、最後の状態に合わせてやり直す。

必要なモデルと `assets` がそろっているときは、`behaviors` を先に入れてから `activity` を渡す。省いた項目は既定に戻る（`activity` は `None`）。

## 3. 競合

- モデルの指定が変わった時点で、要らなくなった取得を中断する。中断が間に合わずモデルが入れ替わったときは、入れ替わった事実を記録し、最後の状態に戻す。
- モデルと設定の片方の取得に失敗したら、もう片方も止める。
- 装備の取り消しも同じ。遅れて終わった古い処理の失敗は知らせない。
- 同じ Canvas では、前の Session の作成と破棄が終わるまで次の作成を始めない。

## 4. 同じ ID の Asset の置き換え

`unload` した Asset は、消える演出の間は GPU に残る。v0.2 §12 は、この間も ID を使用中としていた。

v0.5 では、消える演出だけに使われている Asset は、同じ ID の別の Asset を `preload` したときに、その場で演出を終えて解放する。Canvas が止まっていても進む。装着中か、登録済みの Behavior から参照中なら、これまでどおり `DUPLICATE_ID` になる。ほかの `detach`・`unequip` の演出は変わらない。

Session は、自分が付けた装備と Behavior を先に外してから置き換える。`ref` などから直接付けたものには触らず、その Asset だけを失敗として知らせる。

## 5. 状態と失敗

- `character`（React の `ref`）は、モデルを表示できた時点で渡す。`onReady` は、最初の状態がすべて入ったときに 1 回だけ呼ぶ。
- 1 つが失敗しても、関係のない項目は続ける。`failures` に、まだ入っていない項目をすべて並べる。`failure` はその先頭。
- `appliedRevision` は、すべて入ったときだけ進む。
- 同じ失敗は自動で繰り返さない。モデルはその指定が変わったとき、`assets`・`behaviors`・`accessories` はそのどれか（モデルを含む）が変わったとき、または `retry()` でやり直す。
- モデルの切り替えに失敗したときは、前のモデルを表示したまま、装備などの変更を前のモデルに反映する（v0.4 の React と同じ）。
- `play` は、キャラクターがあれば装備の読み込み中でも通す。

## 6. 互換性

- React の `onReady` は、これまでより遅く、最初の props がすべて入ってから呼ばれる。
- React で `activity` を消すと `None` に戻る（v0.4 では前の値のまま）。
- `unload` した Asset が消える演出の途中でも、同じ ID で別の Asset を `preload` できる（v0.4 までは `DUPLICATE_ID`）。前の演出はその場で終わる（§4）。
- `ambit-character-react` 0.5 には `ambit-character` 0.5 が要る。

## 7. 対象外

GPU 資源の共有、ネットワークのキャッシュ、Vue・Svelte の包み。
