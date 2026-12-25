# 外見の編集の設計

1 体のキャラクターの髪・目・色・顔の形・小物を選び、保存して戻せるようにする。もとの提案は RFC「Ambit Character Customization & Creator」。ここには、決めた形と理由を残す。土台は [ランタイムの土台の設計](../architecture/Design.md)、描画は [ネイティブ描画の設計](../native/Design.md) にある。

## 1. 全体の形

```
character.json ── customization.json   何を変えられるか（スロット、変形、色、顔の形のプリセット）
catalog.json ──── part.json            パーツの一覧と、それぞれのモデル
外見プリセット（JSON）                    1 人ぶんの選択。ID と数値だけ
      │
      ├─ Web:        character.appearance
      ├─ ネイティブ:   anr_dress
      └─ 編集画面:     creator/
```

- 素体とパーツのモデルは全員で共有し、選んだパーツ・色・形は個体ごとに持つ。
- 変えられるものは `customization.json` がすべて決める。エンジンにも編集画面にも、特定のキャラクターの知識はない。
- Web とネイティブは同じファイルを読み、同じ C++ の処理（`cpp/appearance`）で見た目を作る。

## 2. customization.json

`character.json` の `packageVersion` を 2 にして、`"customization": "./customization.json"` を足す。値を直接書いてもよい。

```json
{
  "version": 1,
  "family": "human-v1",
  "slots": { "hair": { "name": "髪", "default": "hair-short", "required": false } },
  "morphs": {
    "faceWidth": { "name": "顔の幅", "target": "FaceWidth", "min": -1, "max": 1, "measurements": { "headWidth": 0.139 } }
  },
  "materials": { "hair": { "name": "髪", "slot": "hair", "material": "Hair", "swatches": ["#2b2627"] } },
  "presets": { "round": { "name": "まる顔", "morphs": { "faceWidth": 0.4 } } }
}
```

| 項目 | 意味 | 上限 |
|---|---|---|
| `family` | このキャラクターに合うパーツの系統。`part.json` の `family` と一致したものだけを付けられる | |
| `slots` | 1 つずつパーツが入る場所。`required` なら空にできず、`default` が要る | 16 |
| `morphs` | `target` はモーフターゲット名。既定は -1〜1 で、初期値 0 | 64 |
| `morphs.*.measurements` | 重み 1 で寸法がどれだけ変わるか（高さに対する比）。メガネや帽子の大きさが付いてくる | 32 |
| `materials` | `material` は GLB の Material 名。素体とパーツの両方に効く。`swatches` は色の見本で、ほかの色も選べる | 32 |
| `presets` | 顔の形の組み合わせ | 64 |
| `morphs.*.slot`・`materials.*.slot` | 編集画面で、どのスロットのタブに出すか。描画には影響しない | |

## 3. part.json とカタログ

```json
{
  "packageVersion": 1,
  "kind": "part",
  "id": "hair-bob",
  "revision": 1,
  "name": "ボブ",
  "family": "human-v1",
  "slot": "hair",
  "model": "./model.glb",
  "expressions": {},
  "under": { "scalp": { "hide": ["HairTop"], "show": ["HairTucked"] } },
  "raise": { "top": 0.242 }
}
```

- **座標:** パーツは素体と同じ座標で作る。位置合わせの値は持たない。
- **表情:** `expressions` は名前で書く。標準の 4 つのほか、キャラクターが Config version 5 で宣言した名前を使える。番号は付けるときにキャラクターの一覧から決めるので、同じパーツを番号の違うキャラクターにも付けられる。宣言のない名前は `BINDING_MISSING` の警告になり、動かない。
- **一覧:** `catalog.json` の `parts` に `"hair-bob": "parts/hair-bob/part.json"` の形で並べる。1024 個まで。GLB は 64 MiB まで。

### 帽子の下の髪

小物は `accessory.json`（`packageVersion` 2）の `covers` で、覆う場所を言う。帽子は `["scalp"]`。パーツは `under` で、その場所が覆われたときに隠すノード（`hide`）と、代わりに出すノード（`show`）を言う。

`show` のノードは、普段は隠れている。ヘッドホンは帽子と同じスロットに入るが、`covers` がないので髪は変わらない。

### 髪の上に載る小物

王冠やリボンは、髪の高さに合わせて載る。キャラクターは接続点 `top` を髪のない頭に置き、髪のパーツは `raise` で、その点をどれだけ上げるかを言う（モデルの単位）。髪を外せば頭の上に下り、アフロなら上がる。名前はどの接続点でもよく、16 個まで。

## 4. 外見プリセット（version 2）

```json
{
  "version": 2,
  "characterId": "human-v1",
  "parts": { "hair": "hair-bob@1", "cheeks": null },
  "morphs": { "faceWidth": 0.2 },
  "materials": { "hair": { "color": "#5a4238" } },
  "accessories": { "headwear": { "asset": "hat" } }
}
```

- 見た目の全体を表す。書いていないスロットと変形は既定に戻り、書いていない小物は外れる。
- パーツは「ID@revision」で書く。`@` 以降は省ける。`null` は空を表す。
- URL は書けない。ID はカタログの中だけで探すので、他人から受け取ったプリセットが外のファイルを読み込ませることはない。
- 適用は、必要なファイルがすべてそろってから 1 回で行う。どれか 1 つでも失敗したら、前の見た目のまま残る。

## 5. 使い方

```ts
const c = await Character.create({ canvas, package: '/3Dmodels/human/character.json', catalog: '/3Dmodels/catalog.json' })
await c.appearance.setPart('hair', 'hair-bob')
c.appearance.setMaterial('hair', { color: '#5a4238' })
c.appearance.setMorph('faceWidth', 0.3)
const saved = c.appearance.export({ version: 2 })
await c.appearance.apply(saved)
c.setView({ yaw: 30, zoom: 1.5 })     // 編集画面のための見る向き。動きにも保存にも影響しない
```

`create`・Session・React の `appearance` に渡せば、最初に描く画からその見た目になる。`appearance.describe()` は `customization.json` の内容を、`listParts` はカタログのパーツを返すので、編集画面はこの 2 つから作れる。

ネイティブでは、同じ JSON を `anr_dress` に渡す。

```c
anr_load(ctx, 1, 1, STR("human-v1"));       /* 既定の見た目で出る */
anr_dress(ctx, 1, 1, preset_json);          /* 失敗したら前の見た目のまま */
```

## 6. 決めたことと理由

| 決めたこと | 理由 |
|---|---|
| 顔の変形は、CPU で頂点に焼き込む | GPU の変形は 1 プリミティブに 4 枠で、表情がすでに使う。顔の形は編集中にしか変わらないので、毎フレーム計算しなくてよい |
| 画面に収める大きさは、変形前の値のまま | 形を変えるたびに体の大きさや動きの幅が変わらない |
| 髪を隠す規則は、スロットではなく小物の `covers` で決める | 帽子とヘッドホンは同じスロットだが、隠す範囲が違う |
| `characterId` の違うプリセットは拒否する | パーツや変形の名前がたまたま同じでも、意図した見た目にはならない |
| 新しい `revision` しかなければ、それを使う | 直したモデルに自然に移れる。Web では `PART_REVISION` の警告で分かる |
| プリセットに URL を入れない | 友人から届いた見た目を安全に再現できる |
| 編集画面は別の静的なアプリにする | エンジンに UI を持ち込まず、サーバーも要らない |

## 7. まだできないこと

- 小物の色の編集（Creator の画面）。SDK の `accessories.equip` の `materials` では変えられる。
- 1 体ごとの、カタログの外からのパーツの追加。
- テクスチャの差し替え。エンジンがテクスチャを扱わない。
