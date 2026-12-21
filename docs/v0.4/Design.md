# Ambit Character Engine v0.4 設計書

Character & Accessory Customization。対象 v0.4.0、Web / WebAssembly / WebGL2。

提供された v0.4 案を 3 回レビューし（[Review.md](Review.md)）、v0.3 の実装（main）と突き合わせて直したもの。案の節番号とは一部ずれる。

## 1. 利用者に提供するもの

v0.3 までの 55 動作・Activity・Behavior・Profile・Interaction・Attachment・React SDK の上に、次を足す。アニメーションの種類は増やさない。

| ID | 機能 | 利用者から見えること |
|---|---|---|
| F01 | Character & Accessory Standard | 標準のアンカー・スロット・寸法の名前。Config v4、Package v2 |
| F02 | Accessory Fitting | 1 つのアクセサリーを、大きさ・単位の違うキャラクターに合う大きさで付けられる |
| F03 | Attachment Resolution | 通常の装備と Behavior の一時装備が同じ規則で置かれる |
| F04 | Material Override | 同じ GLB の色と透明度を装着ごとに変えられる |
| F05 | Attachment Dynamics | 装備が動きに少し遅れて揺れる（既定は無効） |
| F06 | Behavior Patch | Behavior の一部だけを変えられる |
| F07 | React SDK | `assets`・`behaviorPatches` の props、失敗の扱い |
| F08 | Appearance Preset | 装備を JSON に書き出し、別の画面で戻せる |
| F09 | Asset Validation | 設定・manifest・GLB の問題を読み込む前に一覧で返す。Node.js のコマンドもある |
| F10 | Reliability & Performance | 画面外で止まる、資源の解放、計測 |

### 組み込み例

```ts
import { Character } from "ambit-character"

const character = await Character.create({
  canvas,
  package: "/characters/round/character.json",
  assets: ["/accessories/glasses/accessory.json", "/accessories/hat/accessory.json"],
})
await character.accessories.equip("eyewear", {
  asset: "glasses",
  materials: { Frame: { color: "#FF6688" }, Lens: { color: "#88CCFF", opacity: 0.4 } },
})
character.behaviors.patch("Working", { accessories: { headwear: "headphones" } })
localStorage.setItem("look", JSON.stringify(character.appearance.export()))
```

## 2. 範囲

対象外は案の §18 のとおり（キャラクター生成、Playground、制作 GUI、自動メッシュフィッティング、衝突、布・毛、物理エンジン、アクセサリー内部のボーン、キーフレーム、テクスチャ、マーケット、C++ の公開 SDK、ESP32、WebGPU、JME 固有のもの）。

## 3. 構成と互換性

ディレクトリ構成は変えない。足す処理は既存のモジュールに入れる。

| 層 | 置き場所 | v0.4 で足すもの |
|---|---|---|
| React SDK | `react/src/index.tsx` | props の同期順、失敗の扱い |
| TypeScript SDK | `runtime/src/` | 入力の検証、`patch`、`appearance`、`validate`、Node.js のコマンド |
| Wasm Bridge | `runtime/cpp/wasm/exports.cpp` | 装着の指定をまとめて渡す口、GLB の検査 |
| Attachment Manager | `runtime/cpp/attachment/` | 置き方の解決、Fitting、Material、Dynamics |
| Model Loader | `runtime/cpp/model/` | Material の名前、GLB の一覧（ノード・Morph・Material） |
| Renderer | `runtime/cpp/render/` | 装着ごとの色、半透明の並べ替え |

装着の状態・Behavior による装備・描画の行列は C++ が持つ。TypeScript は、利用者が渡した指定（`get`・`list`・`export` で返すもの）だけを持つ。解決後の値（Fitting の倍率、表示中かどうか）は毎回 C++ に聞く。

公開 API の型は [index.d.ts](index.d.ts) を正とする。

互換性は次のとおり。

- Config v1〜v3、Package v1、v0.3 の API はそのまま使える。
- 新しい項目を使わなければ、置かれる位置・大きさ・色は v0.3 と同じ。
- 変わる挙動は 1 つ。`behaviors.override` で現在の Activity の定義を変えたとき、動作の部分が前と同じなら再生をやり直さない（§9）。v0.3 は常にやり直していた。
- `preload` は登録した Asset ID を返す（v0.3 は値を返さなかった。§12.2）。

## 4. 座標と単位

- GLB の座標系に従う。上 +Y、正面 +Z、回転は四元数 `[x, y, z, w]`、拡大は `[x, y, z]`。
- **H**: キャラクターの高さ（GLB 単位）。静止時のメッシュの外接箱の Y の幅。v0.1 からある `Frame.height`。
- **正規化単位**: H を 1 とした長さ。v0.4 で足す寸法（`measurements`、`accessoryOverrides.position`、Dynamics の `maxOffset`）はこの単位で書く。
- **アクセサリー単位**: アクセサリーの GLB の単位。アクセサリーの既定の `transform` と、装着時の `transform` はこの単位で書く。v0.3 までは、アクセサリー単位がキャラクターの GLB 単位と同じとみなしていた。Fitting がないアクセサリーは今後もそうみなす。
- アンカーの `position` は v0.2 のとおりキャラクターの GLB 単位。

## 5. Character Standard

### 5.1 標準アンカー

推奨の名前。どれも必須ではない。独自の名前も使える。名前は `[A-Za-z0-9_.-]{1,64}`。

| アンカー | 用途 |
|---|---|
| `head` | 帽子、頭の飾り |
| `face` | メガネ、マスク |
| `ear.left`・`ear.right` | 耳の飾り（キャラクターから見た左右） |
| `neck` | 首輪、ネックレス |
| `front`・`back` | 胸・背中の飾り |
| `top` | アンテナなど |

アンカーの書き方は v0.2 のまま（GLB のノード名か、設定の座標）。推奨はノードを置く方法。

### 5.2 標準寸法（measurements）

| 名前 | 内容 |
|---|---|
| `eyeDistance` | 両目の中心の間 |
| `headWidth`・`headDepth` | 頭の幅・奥行き |
| `faceWidth` | 顔の幅 |
| `neckWidth` | 首の幅 |
| `bodyWidth` | 体の幅 |

正規化単位で、0 より大きく 4 以下の有限の数。最大 32 個。独自の名前も使える。メッシュから自動で測ることはしない。

### 5.3 Config v4

version 4 は v3 に `measurements` と `accessoryOverrides` を足したもの。v1〜v3 にこの 2 つを書けば `INVALID_CONFIG`。

```json
{
  "version": 4,
  "anchors": { "face": { "node": "Head", "position": [0, 0.1, 0.4] } },
  "measurements": { "eyeDistance": 0.32, "headWidth": 0.95 },
  "accessoryOverrides": {
    "glasses": { "position": [0, 0.02, 0.01], "scale": [1.05, 1.05, 1.05] }
  }
}
```

`accessoryOverrides` のキーはアクセサリーの Asset ID（`preload` で登録した ID）。最大 64 件。`position` は正規化単位で各成分 -1〜1、`rotation` は四元数、`scale` は各成分 0 より大きく 100 以下。

## 6. Accessory Standard

### 6.1 標準スロット

| スロット | 用途 |
|---|---|
| `headwear` | 帽子、ヘッドホン |
| `eyewear` | メガネ |
| `facewear` | マスク |
| `ear.left`・`ear.right` | 耳の飾り |
| `neckwear` | 首輪 |
| `frontwear`・`backwear` | 前・後ろの飾り |
| `ornament` | その他 |

1 つのスロットには 1 つだけ付く（v0.2 のまま）。独自の名前も使える。

### 6.2 Package v2

配布の形は v0.3 のまま。

```text
glasses/
├── accessory.json
├── model.glb
├── thumbnail.png
└── LICENSE
```

`packageVersion: 2` で `fit` と `dynamics` を書ける。v1 も読める。v1 に `fit` や `dynamics` を書けば `INVALID_PACKAGE`。値の誤りは、v0.3 の `anchor` や `transform` と同じく `INVALID_ATTACHMENT`。

```json
{
  "packageVersion": 2,
  "kind": "accessory",
  "id": "glasses",
  "name": "Glasses",
  "model": "./model.glb",
  "anchor": "face",
  "slot": "eyewear",
  "followMode": "rigid",
  "transform": { "position": [0, 0, 0.04] },
  "fit": { "measurement": "eyeDistance", "reference": 0.32, "referenceHeight": 1 },
  "license": "CC0-1.0"
}
```

コードから登録するとき（`preload({ id, model, ... })`）も同じ `fit`・`dynamics` を書ける。

## 7. Accessory Fitting

### 7.1 指定

```ts
interface AccessoryFit {
  measurement: string
  reference: number
  referenceHeight: number
  minScale?: number
  maxScale?: number
}
```

- `reference`: 基準のキャラクターでのその寸法を、アクセサリー単位で書いたもの。
- `referenceHeight`: 基準のキャラクターの高さをアクセサリー単位で書いたもの。必須。
- `minScale`・`maxScale`: 基準のキャラクターと比べた倍率の下限・上限。既定は 0.5 と 2。0.1〜10、`minScale ≤ maxScale`。

### 7.2 倍率

キャラクターの高さを H、そのキャラクターの寸法を m（正規化単位）とする。

```text
s0 = H / referenceHeight                       基準のキャラクターと同じ割合で置く倍率
k  = m × referenceHeight / reference           基準のキャラクターとの寸法の比
s  = s0 × clamp(k, minScale, maxScale)         実際の倍率
```

k は H にも GLB の単位にもよらないので、制限の意味は単位系で変わらない。

| 場合 | 倍率 | 互換性 |
|---|---|---|
| `fit` がない | 1（v0.3 のまま） | `compatible` |
| `fit` があり、キャラクターに寸法がある | s | `compatible` |
| `fit` があり、キャラクターに寸法がない | s0 | `requires-adjustment`。装着できる。警告 `MEASUREMENT_MISSING` |
| アンカーがない | 付かない | `incompatible`。装着は `UNKNOWN_ANCHOR` |

倍率は、装着・モデルの交換・`accessoryOverrides` の変更・アセットの登録し直しのときに計算する。毎フレームは計算しない。

### 7.3 置き方の式

アンカーの空間で、次の順に掛ける。

```text
local = T(o.position × H) · R(o.rotation) · S(o.scale) · S(s) · T(t.position) · R(t.rotation) · S(t.scale)
```

- `o`: キャラクターの `accessoryOverrides` の補正（正規化単位）。
- `s`: Fitting の倍率。
- `t`: 置き方（アクセサリー単位）。装着時の `transform` の項目、なければアセットの既定、なければ単位変換なし。項目ごとに上書きする（v0.2 のまま）。

`local` をアンカーの行列と姿勢に掛ける規則（`rigid`・`deform`）は v0.2 のまま。その後に Dynamics を掛ける（§10）。補正もアクセサリーの置き方も、なければ単位行列なので、v0.3 と同じ位置になる。

### 7.4 互換性の確認

```ts
interface AccessoryCompatibility {
  status: "compatible" | "requires-adjustment" | "incompatible"
  missingAnchors: string[]
  missingMeasurements: string[]
  warnings: string[]
  scale: number | null
}
character.accessories.checkCompatibility("glasses")
```

今読み込んでいるキャラクターについての判定。設定の上で合うかどうかだけで、見た目にめり込みがないことは保証しない。登録していない ID は `UNKNOWN_ASSET`。`scale` はアンカーがないとき `null`。

## 8. 装着の指定と解決

### 8.1 指定の型

通常の装備と Behavior の一時装備は同じ型を使う。

```ts
interface AccessoryEquipOptions {
  asset: string
  anchor?: string
  transform?: Transform
  followMode?: FollowMode
  transition?: AttachmentTransition
  visible?: boolean
  materials?: MaterialOverrides
  dynamics?: AttachmentDynamics | null
}
```

`attach`・`equip` は v0.3 の `AttachmentOptions`（`model` で URL や `ArrayBuffer` を直接渡す形を含む）に `materials`・`dynamics` を足したもの。Behavior とプリセットは登録済みの `asset` だけを使う。

### 8.2 解決の順

1. アセットの既定（アンカー・置き方・追従・Dynamics）
2. キャラクターの補正（`accessoryOverrides`）
3. 装着の指定（`equip` の引数、または Behavior の指定）
4. Fitting の倍率
5. アンカーの行列と姿勢
6. Dynamics
7. 描画

C++ の 1 つの関数がこの順で解決する。通常の装備も Behavior の装備も同じ関数を通る。

### 8.3 層

v0.2 の 2 層のまま。Behavior の層が優先し、Behavior が終われば、その時点の通常の装備が戻る。Behavior の間に通常の装備を変えても失われない（v0.2 の実装で満たしている）。

Behavior の装備は、指定の `transition`（既定は v0.2 と同じ `scale`）で出入りする。`visible: false` は `null`（その間スロットを隠す）と同じ。

## 9. Behavior Patch

```ts
type BehaviorAccessory = string | AccessoryEquipOptions | null
interface BehaviorPatch {
  posture?: Posture
  onEnter?: AnimationGroup | null
  idle?: IdleBehavior | null
  onExit?: AnimationGroup | null
  accessories?: Record<string, BehaviorAccessory>
}
character.behaviors.patch("Searching", { accessories: { eyewear: "glasses" } })
```

`patch(activity, p)` は `override(activity, merge(get(activity), p))` と同じ。

- `posture`・`onEnter`・`idle`・`onExit` は、書いたものだけを置き換える。`null` はその項目を消す。
- `accessories` はスロット単位で足す。値の `null` は v0.2 と同じく「その間スロットを隠す」。スロットの指定を消すには `override` を使う。
- 配列の要素単位では混ぜない。
- 混ぜた結果の全体を `override` と同じ検証に掛ける。失敗すれば何も変えない。
- 続けて呼べば、前の patch の結果に重なる。`reset(activity)` で既定に戻る。

`BehaviorDefinition.accessories` の値も `BehaviorAccessory` に広げる（v0.2 の文字列と `null` も使える）。

現在の Activity の定義が変わったとき（`patch` でも `override` でも）:

- `onEnter`・`idle`・`onExit` が前と同じなら、再生中の動作も待機の予定もそのまま。装備と構えだけ新しくする。
- 違えば v0.3 と同じく、再生中の Activity の動作を止めて待機からやり直す。`onEnter` はもう一度は流さない。

## 10. Material Override

### 10.1 指定

```ts
interface MaterialOverride { color?: string; opacity?: number }
type MaterialOverrides = Record<string, MaterialOverride>
```

- キーは GLB の Material の名前。大文字と小文字を区別する。名前のない Material は指定できない。
- その名前の Material がなければ `UNKNOWN_MATERIAL`。同じ名前が 2 つ以上あれば `AMBIGUOUS_MATERIAL`。指定したときだけ調べる（同じ名前があること自体は読み込みを止めない）。
- `color` は `#RRGGBB` か `#RGB`（sRGB）。線形に直して `baseColorFactor` の RGB を置き換える。頂点カラーには引き続き掛け算される。色を変えたい部分は白で作るとよい。
- `opacity` は 0〜1。`baseColorFactor` の A を置き換える。
- 1 つの装着に最大 16 個。値の誤りは `INVALID_ATTACHMENT`。

### 10.2 API

```ts
await character.accessories.equip("eyewear", { asset: "glasses", materials: { Frame: { color: "#FF6688" } } })
character.accessories.setMaterial(attachmentId, "Frame", { color: "#222222" })
character.accessories.resetMaterial(attachmentId, "Frame")
character.accessories.resetMaterial(attachmentId)
```

`setMaterial` は書いた項目だけを変える。`resetMaterial` は名前を省けばすべて戻す。返り値は `setTransform` と同じく、装着が見つかれば `true`。名前の誤りはどちらも `UNKNOWN_MATERIAL`・`AMBIGUOUS_MATERIAL`。`get`・`list` の `AttachmentInfo` に、今の上書きを `materials` として返す。

### 10.3 描画

- 上書きはアセットではなく装着に持つ。同じ GLB を色違いで同時に付けられる。頂点やインデックスのバッファは複製しない。
- 不透明か半透明かは `glTF の BLEND || 実効の opacity < 1` で決め、描画のたびに選ぶ。
- 半透明のものは、物の原点の奥行きで奥から順に描く。1 つのメッシュの中や、重なった半透明の面の順は保証しない。

## 11. Attachment Dynamics

### 11.1 指定

```ts
interface AttachmentDynamics {
  frequency?: number
  dampingRatio?: number
  maxOffset?: number
  maxAngle?: number
  translationAxes?: [boolean, boolean, boolean]
  rotationAxes?: [boolean, boolean, boolean]
}
```

| 項目 | 既定 | 範囲 |
|---|---:|---|
| `frequency`（Hz） | 5 | 0.5〜20 |
| `dampingRatio` | 0.7 | 0.1〜2 |
| `maxOffset`（正規化単位） | 0.03 | 0〜0.2 |
| `maxAngle`（度） | 8 | 0〜45 |
| 軸 | すべて `true` | |

既定は無効。アセットの既定（Package v2 の `dynamics`）、装着の指定の順に決まる。装着で `null` を渡せば、アセットに既定があっても無効。`{}` は既定値で有効。軸は装備の置き方の空間（アンカーの向き）で数える。

### 11.2 計算

装着ごとに、描画したい位置 p* と向き q*（Dynamics を掛ける前の行列から取る）を目標にして、位置 p・速度 v・向き q・角速度 w をばねで追わせる。

```text
ω = 2π × frequency
a = ω²(p* − p) − 2ζω v           回転も同じ形（差は回転ベクトル）
```

1/240 秒の刻みで半陰的オイラー法を回す。フレームの間隔によらず、同じ時間なら同じ結果になる。ずれは装備の空間に直して、使わない軸を 0 にし、`maxOffset`・`maxAngle` で切る。描画では、目標の行列にアンカーの点を中心とした回転差と位置差を掛ける。拡大や `deform` の伸び縮みはそのまま残る。

### 11.3 やり直すとき

次のとき、状態を目標に合わせて速度を 0 にする。

- 新しく付いたとき、アンカーが変わったとき、モデルを交換したとき
- 1 フレームの間隔が 0.25 秒を超えたとき（止まっていた後など）
- reduced motion の間（毎フレーム目標に合わせる。つまり揺れない）
- WebGL のコンテキストを戻したとき

外したら状態は捨てる。止まっている間は計算しない。

アクセサリー全体の行列だけを動かす。ボーン、布、メッシュの変形、衝突はしない。描画範囲には `maxOffset` を足しておく。

## 12. React SDK

### 12.1 props

```ts
interface AmbitCharacterProps {
  // v0.3 の props に足すもの
  assets?: readonly (AccessoryAssetOptions | string)[]
  accessories?: Record<string, AttachmentOptions | null>
  behaviorPatches?: Partial<Record<Activity, BehaviorPatch>>
}
```

`accessories` の値には `materials`・`dynamics` も書ける。

### 12.2 同期の順

モデル → `assets` → `behaviors` → `behaviorPatches` → `accessories`。`activity` は待たずにすぐ渡す。

案は「Activity が要るアクセサリーを読み終えるまで Activity を保留する」としていたが、採らない。Activity はアプリの状態を表す表示で、遅い回線や読み込みの失敗で止まると状態が伝わらなくなる。代わりに、アセットが届いてから Behavior の装備を入れ、現在の Activity にもすぐ反映する（§9）。最後に揃う状態は同じ。

- `assets`: 増えたものを `preload`、消えたものを `unload` する。props で登録したものだけを外す。同じ URL・同じ指定は読み直さない。URL で登録したものも外せるように、`preload` は登録した Asset ID を返す（v0.3 では `void`）。
- `behaviors`・`behaviorPatches`: Activity ごとに、どちらかが変われば `reset` → `override` → `patch` の順でやり直す。
- 依存するアセットの読み込み中は待ち、終わってから入れる。読み込みに失敗したアセットを使う定義は入れず、`onError` で知らせる。
- 失敗した項目は「入れた」と記録しない。次に props が変わったとき、または `assets` が変わったときに入れ直す。
- props が続けて変わったら、最後の値だけを入れる。古い非同期の結果は世代番号で捨てる。
- アンマウント後は何もしない。StrictMode で runtime を漏らさない（v0.3 のまま）。

### 12.3 命令的 API との関係

props に書いた項目（`accessories` のスロット、`behaviors`・`behaviorPatches` の Activity）は props が正。`ref` から同じスロットや Activity を変えても、次にその props が変わったときに上書きされる。props に書いていないスロットや Activity は props が触らない。

## 13. Appearance Preset

```ts
interface AppearancePreset {
  version: 1
  accessories: Record<string, AccessoryEquipOptions>
}
const preset = character.appearance.export()
await character.appearance.apply(preset)
```

- 書き出すのは、通常の層のうち、スロットがあり、登録済みの `asset` から付けたもの。キーはスロット。値は装着時に渡した指定（`setVisible`・`setTransform`・`setMaterial` の後の値）。
- 書き出さないもの: Behavior の層、`model` で直接付けたもの（バイナリを持たないので戻せない）、スロットのない装着、Activity、再生位置、Dynamics の速度、GPU の資源。Profile は Profile の API で別に保存する。
- `apply` は全体を先に調べる（形、登録済みの Asset、アンカー、Material の名前、Dynamics の値、16 件の上限）。1 つでも誤りがあれば `INVALID_APPEARANCE`（中の原因を `cause` に付ける）で、何も変えない。
- 通れば、スロットのある通常の装備をプリセットの内容に置き換える。プリセットにないスロットは外す。スロットのない装着はそのまま。
- `transition` は書き出さない。`apply` では各項目の `transition` を使い、なければ `instant`。

## 14. Asset Validation

### 14.1 API

```ts
interface ValidationIssue {
  severity: "error" | "warning"
  code: ErrorCode | WarningCode
  path?: string
  message: string
}
interface ValidationReport { kind: "character" | "accessory" | "config"; issues: ValidationIssue[] }
validateAsset(source: string | object, options?: { against?: string | object }): Promise<ValidationReport>
```

`validateAsset` は Character を作らずに使える関数。manifest・config・GLB を読み、読み込み時と同じ検証を通す。エラーで止めず、見つかったものをすべて返す。`against` にキャラクターを渡すと、アクセサリーとの互換性（§7.4）も調べる。WebGL は使わない。

| 分類 | 調べること |
|---|---|
| GLB | 形式、壊れ、大きさの上限 |
| Expression | ノード、Morph Target |
| Anchor | ノードの有無、座標 |
| Measurement | 正の有限値 |
| Fitting | 基準の値、寸法の名前 |
| Material | 名前の有無・重複 |
| Dynamics | 値の範囲 |
| Package | 版、URL、参照先 |
| Compatibility | キャラクターとの設定上の互換性 |

### 14.2 コマンド

```sh
npx ambit-character-validate path/to/accessory.json --against path/to/character.json
```

ローカルのファイルを読み、同じ `validateAsset` を通す。エラーがあれば終了コード 1。

### 14.3 エラーと警告のコード

| コード | 種類 | 場面 |
|---|---|---|
| `UNKNOWN_MATERIAL` | エラー（追加） | Material の名前がない |
| `AMBIGUOUS_MATERIAL` | エラー（追加） | 同じ名前が複数 |
| `INVALID_APPEARANCE` | エラー（追加） | プリセットの誤り |
| `MEASUREMENT_MISSING` | 警告（追加） | Fitting の寸法がキャラクターにない |
| `MATERIAL_DUPLICATED` | 警告（追加、検証だけ） | GLB に同じ名前の Material がある |

案の `INVALID_FITTING`・`INVALID_DYNAMICS`・`INVALID_MATERIAL_OVERRIDE` は既存のコードにまとめる。アセットや装着の指定の値は `INVALID_ATTACHMENT`、Config の値は `INVALID_CONFIG`、manifest の形は `INVALID_PACKAGE`。`INCOMPATIBLE_ACCESSORY` は既存の `UNKNOWN_ANCHOR` と同じ。`MISSING_MEASUREMENT` は装着を止めないので警告にした。

## 15. 信頼性

- **資源**: アセットは、登録・通常の層・Behavior の層・Behavior の定義・読み込み中の装着のどれからも参照されなくなれば解放する（v0.2 のまま）。色や Dynamics のために GLB や GPU のバッファを複製しない。
- **画面外**: Canvas が画面に入っていない間（IntersectionObserver）は、タブが隠れているときと同じく描画と時計を止める。
- **コンテキストの喪失**: モデル・登録済みアセット・両方の層・Material の上書き・Activity・Profile を保つ。Dynamics の状態はやり直す。
- **モデルの交換**: 付いている装備をすべて新しいモデルで解決し直す（アンカー、Fitting、補正）。アンカーがなければ隠し、戻れば出す（v0.2 のまま）。Material の上書きは保つ。読み込みに失敗したら前のモデルと装備のまま。

## 16. 性能

計測してから直す。描画器の作り替えや GPU 資源の管理基盤は作らない。

- 毎フレームの確保を減らす（描画項目の配列を使い回す）。
- Fitting は装着の状態にしまい、Dynamics だけ毎フレーム計算する。
- 同じアセットは 1 回だけ読む（v0.2 のまま）。
- 画面外は描かない（§15）。
- React の props が変わっても、値が同じなら付け直さない。
- 装備で枠が変わるときは 0.3 秒かけて寄せる（v0.2 のまま）。

計測する条件と記録する項目は案の §14.3 のとおり。結果は [Bench.md](Bench.md) に書く。ここでの計測は CPU 描画（SwiftShader）で、実機の GPU の値ではない。60 FPS・30 FPS の目標は実機で確かめる。

## 17. テストモデル

`3Dmodels/test/` に、形と寸法が違う 2 体を置く。`runtime/tools/make_test_characters.py` が作る。

| | `round` | `wide` |
|---|---|---|
| 形 | 球に近い頭と胴 | 横に広い頭 |
| GLB の高さ | 1 | 240 |
| `eyeDistance` | 0.32 | 0.5 |
| `headWidth` | 0.62 | 0.98 |
| アンカー | `head`・`face`・`ear.left`・`ear.right` | `head`・`face`・`neck` |

アクセサリーは `3Dmodels/accessories/` を Package v2 にし、Material に名前（`Frame`・`Lens` など）を付ける。Soft Boy は内部のテストと例に使い、npm パッケージには含めない。

## 18. 受け入れ基準

案の AC01〜AC15 のとおり。ここで確かめられないもの（AC13 の Safari と Firefox、実機の FPS）は、PR にそう書く。

## 19. PR の分け方

| PR | 内容 | 終わりの条件 |
|---|---|---|
| 1 | 本設計書、Config v4、Package v2、Fitting、補正、互換性、テストモデル | 同じアクセサリーが 2 体に合う大きさで付く |
| 2 | 解決の共通化、Behavior の装備の指定、`patch`、実行中の変更 | 再生をやり直さずに Activity の装備を変えられる |
| 3 | Material Override | 同じ GLB を色違いで同時に付けられる |
| 4 | Dynamics | 動きに合わせて揺れ、刻みの違いで結果が変わらない |
| 5 | Appearance Preset | 書き出して別の Character で戻せる |
| 6 | React SDK | props だけで登録・着せ替え・Activity の連動ができる |
| 7 | Validation、画面外での停止、計測、回帰、文書 | npm から新しいアプリに入れて動く |
