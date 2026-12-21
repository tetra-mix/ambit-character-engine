# Ambit Character Engine v0.2 設計書

**Behavior Customization & Attachment System　｜　v0.1 の上に追加する差分設計**

アプリは「検索中はメガネを掛けて左右を見る」「作業中はヘッドホンを付けてキーを叩く」を、宣言的な定義と装着呼び出しだけで指定できる。個々の動作の計算、装着物の追従、描画は Wasm 側で完結し、アプリは 3D の姿勢を計算しない。

v0.1 の設計書（[../v0.1/Design.md](../v0.1/Design.md)）のうち、ここで変えないもの（動作カタログの値、割り込みと合成、GLB の受け付け条件、停止理由、受け入れテスト段階 1〜6）はそのまま有効とする。提供された設計案へのレビューと直した箇所は [Review.md](Review.md) にまとめた。

## 1. 利用者に提供するもの

| 利用者の目的 | 呼び出し | 画面で起きること |
|---|---|---|
| 状態ごとの動きを変える | `behaviors.override("Searching", def)` | Searching に入ると def の入場動作を順に再生し、継続中は def の候補から重み付きで選ぶ |
| 標準に戻す | `behaviors.reset("Searching")` | 次の仕草から標準の定義に戻る |
| 帽子を被せる | `accessories.equip("headwear", { asset: "hat" })` | 頭の位置に帽子を表示し、跳ねても首をかしげても付いてくる |
| 状態の間だけ掛け替える | 定義に `accessories: { eyewear: "glasses" }` | Searching の間だけメガネを表示し、抜けると元の装着に戻る |
| キャラクターを替える | `loadModel(url, config)` | 同じ名前の Anchor に装着をそのまま移す |

### 組み込み例

```ts
import { Character } from "@character/runtime"

const character = await Character.create({
  canvas: document.querySelector("canvas")!,
  model: "/3Dmodels/boy/model.glb",
  config: "/docs/v0.2/boy.json",
  assets: [
    { id: "glasses", model: "/3Dmodels/accessories/glasses/model.glb", anchor: "face", slot: "eyewear" },
    { id: "headphones", model: "/3Dmodels/accessories/headphones/model.glb", anchor: "head", slot: "headwear" },
    { id: "hat", model: "/3Dmodels/accessories/hat/model.glb", anchor: "head", slot: "headwear" },
  ],
  behaviors: {
    Searching: {
      accessories: { eyewear: "glasses" },
      onEnter: { mode: "sequence", animations: [{ animation: "CuriousTilt" }] },
      idle: {
        selection: "random", interval: [2000, 4000],
        animations: [{ animation: "LookAround", weight: 3 }, { animation: "SlowNod", weight: 1 }],
      },
    },
  },
})
await character.accessories.equip("headwear", { asset: "hat" })
character.behaviors.override("Working", {
  ...character.behaviors.getDefault("Working"),
  accessories: { headwear: "headphones" },
})
character.setActivity("Searching")
```

`assets` は `behaviors` より先に読み込むので、作成時の定義から参照できる。どれか 1 つでも読み込みや検査に失敗すれば、`create` はそのエラーで拒否し、途中まで作った資源をすべて解放する。

## 2. 範囲

- **必須**　Behavior の上書きと復元、順次・並列再生、重み付き選択、実行中の上書き、GLB アクセサリー、Anchor と Slot、着せ替え、事前読み込みと共有、Rigid・Deform 追従、Activity 連動の一時装着と復元、モデル交換とコンテキスト復旧での引き継ぎ。
- **推奨**　装着の出現・消失演出（instant・pop・scale）。
- **対象外**　独自アニメーションの定義、キーフレーム、外部モーション、モデル生成、物理、衝突やめり込みの自動解決、自動フィッティング、フェード、テクスチャ付き GLB、Canvas をまたぐ GPU 資源の共有。

## 3. 構成

TypeScript は API の入口、入力の検査、取得（fetch）、ID と Promise の管理を受け持つ。Behavior の保持と実行、装着状態、姿勢、Asset の寿命、描画は C++（Wasm）が受け持つ。毎フレームの処理に TypeScript からの追加呼び出しは要らない。

| 部品 | 置き場所 | 責務 |
|---|---|---|
| BehaviorController | `src/behaviors.ts` | 定義の検査、複製の保持、C++ への登録 |
| AccessoryController | `src/accessories.ts` | Asset と装着の API、取得、競合する要求の取り消し |
| Behavior Registry・Scheduler | `cpp/core/behavior.*` | 標準と上書きの定義、段階（退場・入場・継続）の進行 |
| Controller（Mixer） | `cpp/core/controller.*` | v0.1 のチャンネル占有、合成、構え |
| Attachment Manager | `cpp/attachment/` | Asset の寿命、Base と Behavior の 2 層、変換、演出 |
| Model・Renderer | `cpp/model/`・`cpp/render/` | Anchor の解決、半透明の 2 パス目、複数モデルの描画 |

Attachment Manager は Activity も Behavior も知らない。Scheduler が「この Slot にこの Asset（または非表示）」という一時装着の組を出し、Manager はそれを Base と重ねて表示を決める。

## 4. Animation と Behavior

Animation は v0.1 の動作カタログの 1 項目（C++ の手続き的な動作）。Behavior は、ある Activity の間にどの Animation をいつ再生するかの宣言。利用者は Animation の中身を変えず、Behavior を差し替える。速度と強度は v0.1 の `play` と同じ範囲で指定する。

Behavior が指定できる Animation は、基本動作（Breathe・Float）を除く 34 種。基本動作は常に動いており、チャンネルを占有しないため。

## 5. Behavior の定義

```ts
type AnimationName = Exclude<Motion, "Breathe" | "Float">
type Posture = "neutral" | "bowed" | "attentive" | "drowsy" | "tired"

interface AnimationAction { animation: AnimationName; speed?: number; intensity?: number }
interface WeightedAnimationAction extends AnimationAction { weight?: number }
interface AnimationGroup {
  mode: "sequence" | "parallel"
  animations: AnimationAction[]
  mirror?: boolean
}
interface IdleBehavior {
  selection: "random" | "sequence"
  interval: [number, number]
  animations: WeightedAnimationAction[]
  mirror?: "none" | "random" | "alternate"
  avoidRepeat?: boolean
}
interface BehaviorDefinition {
  posture?: Posture
  onEnter?: AnimationGroup
  idle?: IdleBehavior
  onExit?: AnimationGroup
  accessories?: Record<string, string | null>
}
```

| 項目 | 意味と既定値 |
|---|---|
| `posture` | 状態の間ずっと動作の下に敷く構え（§6）。既定 `"neutral"` |
| `onEnter` | 状態に入った直後に 1 回だけ再生する組 |
| `idle` | 入場の後、間隔を空けて 1 つずつ再生する候補 |
| `onExit` | 状態を出るときに 1 回だけ再生する組 |
| `accessories` | 状態の間だけの装着。キーは Slot、値は事前読み込み済み Asset の ID、`null` はその Slot を隠す |
| `mode` | `"sequence"` は前の動作が終わってから次を始める。`"parallel"` は同時に始め、全部が終わるのを待つ |
| `mirror`（組） | `true` で左右を反転して再生する。既定 `false` |
| `interval` | 前の仕草の終了から次の開始までの範囲。ミリ秒。範囲内の一様乱数 |
| `selection` | `"random"` は `weight` に比例して選ぶ。`"sequence"` は先頭から順に選び、末尾の次は先頭 |
| `weight` | `"random"` の重み。既定 1。`"sequence"` では使わない |
| `mirror`（継続） | `"none"` は反転しない、`"random"` は毎回半々、`"alternate"` は 1 回目を反転し以後交互。既定 `"random"` |
| `avoidRepeat` | `true` で、候補が 2 つ以上あるとき直前と同じ Animation を選ばない。重みは残りの候補の間で比べる。`"sequence"` では使わない。既定 `false` |

### 登録時の検査

検査に通らない定義は登録せず、以前の定義を保つ。エラーは `CharacterError` で、`code` は下表、`message` は問題の場所（`idle.animations[2].weight` など）を含む。

| 条件 | code |
|---|---|
| 未知のキー、型の誤り、未知の Animation 名、基本動作の指定 | `INVALID_BEHAVIOR` |
| speed が 0.25〜3、intensity が 0〜1、weight が 0 より大きく 1000 以下の有限数でない | `INVALID_BEHAVIOR` |
| interval が 0 ≤ 最小 ≤ 最大 ≤ 600000 でない | `INVALID_BEHAVIOR` |
| 組の animations が 1〜8 個、継続の animations が 1〜32 個でない | `INVALID_BEHAVIOR` |
| `parallel` の中で 2 つの Animation のチャンネルが重なる | `INVALID_BEHAVIOR` |
| Slot 名が 1〜64 文字の `[A-Za-z0-9_.-]` でない、Slot が 16 個を超える | `INVALID_BEHAVIOR` |
| `accessories` の値が事前読み込みの済んでいない Asset ID | `UNKNOWN_ASSET` |

チャンネルの重なりは動作カタログの宣言で判定する（身体＋表情の動作は身体と両目を使う）。今のモデルが動かせるかは登録時に問わない。モデルは後で替わるため。動かせない Animation は実行時に飛ばす（§7）。

Anchor の有無も登録時には問わない。表示の時点で Anchor がなければ、その装着だけを隠す（§13）。

## 6. 標準の Behavior

Behavior を上書きしない Activity は、次の標準の定義で動く。v0.1 の振る舞い（feat/motion-variety 以降）をそのまま定義に書き直したもので、見た目は変わらない。`getDefault` はこの内容の複製を返す。

| Activity | posture | onEnter | idle（間隔 ms・mirror） | idle の候補 |
|---|---|---|---|---|
| None | neutral | なし | 8000〜14000・random | LookAround・RockToRest・DoubleBlink・EyeSmile |
| Working | neutral | KeyPress | 4000〜8000・random | KeyPress・LeanInToRead・SlowNod・ChinDip |
| Searching | neutral | LookAround | 2000〜4000・alternate | LookAround・Peek・ReadBelow |
| Creating | neutral | SquishAndStretch | 3000〜6000・random | Shimmy・PerkLittleHop・CuriousTilt・DriftUp |
| Payment | bowed | TakeABow | 6000〜10000・random | MeetingListen・DoubleBlink |
| Thinking | neutral | CuriousTilt | 3000〜6000・random | ThinkingConsideringTwoOptions・WatchOverhead・ThinkingInspecting・LookUpAndNod |
| NeedsInput | attentive | ComeCloser | 4000〜7000・random | LeanCloser・DoubleTake・CuriousTilt・DoubleBlink |
| Ready | neutral | LittleHop | 6000〜10000・random | EyeSmile・SquishAndStretch |
| Paused | drowsy | SlowToOpen | 6000〜10000・random | ChinDip・SlowToOpen |
| Error | neutral | LittleShiver | 5000〜8000・random | ThinkingDisagreeing・ChinDip |
| Throttled | tired | ChinDip | 6000〜10000・random | RockToRest・Squint |

標準の onEnter は 1 動作の `sequence`、idle は `selection: "random"`・重みはすべて 1・`avoidRepeat: true`。onExit と accessories はどれも持たない。

| posture | 目の下限 | pitch | 縦倍率 | 呼吸周期 | 浮遊 |
|---|---|---|---|---|---|
| neutral | 0 | 0° | 1 | 1 倍 | あり |
| bowed | 0.1 | 3° | 1 | 1 倍 | なし |
| attentive | 0 | −5° | 1 | 1 倍 | あり |
| drowsy | 0.85 | 10° | 0.97 | 1.8 倍 | なし |
| tired | 0.35 | 5° | 0.985 | 1.5 倍 | なし |

構えの意味と寄せ方は v0.1 §2 の「構え」と同じ（毎秒 6 の割合で新しい値に寄せる）。

## 7. Behavior の実行（Scheduler）

Scheduler は今の Activity の定義を、退場 → 入場 → 継続の段階で進める。どの段階の動作も出どころは「活動状態」（優先 2）で、v0.1 と同じ開始条件と割り込みに従う。

**Activity を変えたとき**（A → B、A ≠ B）

1. A の Behavior が出した動作をすべて取り消す（v0.1 と同じく 120 ms で中立へ寄せる）。
2. B の posture と accessories をすぐに適用する。
3. A の入場が始まっていれば A の onExit を再生する。A がまだ前の状態の退場中で入場していなければ、A の onExit は再生しない。
4. 退場が終わったら B の onEnter、続けて B の idle に進む。

退場中や入場中にさらに Activity が変われば、その時点の段階を捨てて 1. からやり直す。要求はためない。同じ Activity の再指定は無視する。

**作成・stop・モデル交換**　作成直後と `stop()` の後は、None の入場から始める（標準の None は入場を持たない）。`stop()` は退場を再生しない。`loadModel` が成功すると v0.1 と同じく再生中の動作を取り消し、今の Activity の継続から再開する。

**組の進め方**

- `sequence` は先頭から 1 つずつ始める。始められない動作（モデルが動かせない、動きを減らす設定で身体の動作、上位の出どころがチャンネルを使用中）は飛ばして次へ進む。途中で取り消された動作は終わったものとして次へ進む。
- `parallel` は始められるものを同時に始め、始めたものがすべて終わったら組を終える。1 つも始められなければすぐ終える。
- 組がない段階はすぐ終える。

**継続（idle）**

入場の終了（入場の組がなければその段階に入った時刻）から `interval` の乱数だけ待って候補を 1 つ選ぶ。モデルが動かせない候補と、動きを減らす設定での身体の候補は除く。選んだ動作が始まればその終了から、始まらなければその時点から、次の間隔を引き直す。候補が残らないときも同じく引き直す。`"sequence"` の順番は始まらなかった候補でも 1 つ進める。

**実行中の上書き**

今の Activity の定義を `override`・`reset`・`resetAll` で変えると、今の Behavior の動作を取り消し、新しい posture と accessories を適用して、新しい定義の継続へ直接進む。入場は再実行しない。退場中だった場合も退場をやめて継続へ進む。呼吸と浮遊は止めない。他の Activity の定義を変えても今の動きには触れない。

**停止との関係**

SDK の停止（pause・非表示・コンテキスト喪失）中は時計が止まるので、Scheduler も進まない。`stop()` は v0.1 と同じく Activity を None に戻す。上書きした定義と装着は消さない。

## 8. 優先度

| 優先 | 出どころ | 中身 |
|---|---|---|
| 4 | 表情固定 | `setExpression` |
| 3 | 明示再生 | `play` |
| 2 | 活動状態 | Behavior の onEnter・idle・onExit |
| 1 | 自動まばたき | 3〜7 秒ごとの両目のまばたき |

提供された案の「標準 Idle」は自動まばたきを指す。Behavior の `idle` とは別物で、Behavior を上書きしても自動まばたきは続く。

## 9. BehaviorController

```ts
interface BehaviorController {
  override(activity: Activity, definition: BehaviorDefinition): void
  get(activity: Activity): BehaviorDefinition
  getDefault(activity: Activity): BehaviorDefinition
  reset(activity: Activity): void
  resetAll(): void
}
```

- 上書きは部分マージをせず、定義全体を置き換える。一部だけ変えるときは `getDefault` か `get` の結果を編集して渡す。
- `get` は上書きがあればその複製、なければ標準の複製を返す。返した値を書き換えても登録済みの定義は変わらない。
- `override` は渡された値を検査してから複製して保持する。後で呼び出し側が値を書き換えても影響しない。
- 未知の Activity 名は `TypeError`。`Character.create` の `behaviors` に書いた場合も同じ。

## 10. 装着のデータモデル

| 用語 | 意味 |
|---|---|
| Anchor | キャラクター上の装着位置。名前と、モデル座標での位置・向き |
| Slot | 排他の装着枠。同じ Slot には 1 つだけ表示される |
| Asset | アクセサリーの GLB と既定の装着設定。ID で事前読み込みする |
| Attachment | 1 回の装着。Asset、Anchor、Slot、Transform、追従方法、表示の有無を持つ |

Anchor と Slot は別物なので、同じ face に Slot "eyewear" のメガネと Slot "mask" のマスクを同時に付けられる。Slot を持たない装着もでき、いくつでも並べられる。

推奨の Anchor 名は head・face・neck・leftEar・rightEar・front・back。名前は自由で、モデル設定に書いたものが使える。

## 11. モデル設定 version 2

v0.1 の設定（version 1）はそのまま読める。version 2 は `anchors` を足したもの。

```json
{
  "version": 2,
  "expressions": { "blinkLeft": [{ "node": "Eye.L", "target": "Blink" }] },
  "motion": { "jumpHeight": 0.15, "tiltDegrees": 16 },
  "anchors": {
    "head": { "node": "Anchor.Head" },
    "face": { "node": "Head", "position": [0, 10, 390] },
    "neck": { "position": [0, -380, 120], "rotation": [0.2588, 0, 0, 0.9659] }
  }
}
```

- `node` は GLB のノード名。Anchor は場所だけを表すので、メッシュのない空のノードでも、メッシュのあるノードでもよい。独自拡張は使わない。
- `position`（既定 [0,0,0]）と `rotation`（xyzw、既定 [0,0,0,1]）は、`node` があればそのノードの座標系での位置と向き、なければシーンの座標系での位置と向き。GLB を編集せずに設定だけで Anchor を足せる。ノードの拡大縮小も Anchor に掛かるので、アクセサリーはそのノードの単位で作る。Soft Boy の Head ノードはアクセサリーの基準の高さ 968.946 に合わせてある。設定例は [boy.json](boy.json)。
- `node` と `position` のどちらもない Anchor、名前が 1〜64 文字でない Anchor、33 個目以降は `INVALID_CONFIG`。`rotation` は長さ 0 なら `INVALID_CONFIG`、それ以外は正規化する。
- `node` が見つからない、または同名が複数あれば、その Anchor だけを無効にして警告 `ANCHOR_MISSING` を出す（読み込みは成功する）。

Anchor の向きは、+Y が上、+Z がキャラクターの正面（v0.1 の座標と同じ）に合わせて作ると、アクセサリーの調整が楽になる。

## 12. Asset

```ts
interface AccessoryAssetOptions {
  id: string
  model: string | ArrayBuffer
  anchor?: string
  slot?: string
  transform?: Transform
  followMode?: FollowMode
}
```

`preload` は、オブジェクトか、同じ形の JSON（Accessory Definition）の URL を受け取る。JSON は `"version": 1` を持ち、`model` の相対 URL は JSON の URL を基準に解決する。

```json
{
  "version": 1, "id": "round-glasses", "model": "./glasses.glb",
  "anchor": "face", "slot": "eyewear", "followMode": "rigid",
  "transform": { "position": [0, 0, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1] }
}
```

- アクセサリーの GLB は v0.1 のキャラクターと同じ条件（三角形、POSITION・NORMAL、COLOR_0 と単色マテリアル、テクスチャ・スキンなし）で受け付ける。加えてマテリアルの `alphaMode: "BLEND"` を半透明として描く（§16）。モーフは使わない（既定の重みで固定する）。上限は 64 MB。
- GLB の原点が装着の基準点になる。キャラクターと同じ単位で作る。個別に全高 1 へ正規化しない。
- 事前読み込みが済んだ Asset は、追加の通信も GLB の解析も GPU 転送もせずに装着できる。
- 同じ ID の Asset が読み込み中または生きているとき、すべての項目が同じで `model` が同じ URL 文字列なら、新しく読み込まずに同じ結果を返す（保持も付け直す）。それ以外は `DUPLICATE_ID`。ID は参照がなくなって解放されるまで使用中となる。
- `unload(id)` は事前読み込みによる保持だけを外す。装着中、演出中、登録済みの Behavior から参照中の Asset は、参照がなくなった時点で解放する。読み込み中の `unload` はその読み込みを `AbortError` で終える。
- `anchor` と `slot` と `transform` と `followMode` は装着時の既定値になる。Behavior の `accessories` で使う Asset は `anchor` が必須（なければ `INVALID_BEHAVIOR`）。
- 生きている Asset は 32 個まで。超えると `LIMIT_EXCEEDED`。

## 13. AccessoryController

```ts
type Vector3 = [number, number, number]
type Quaternion = [number, number, number, number]
type FollowMode = "rigid" | "deform"
type AttachmentTransition = "instant" | "pop" | "scale"
interface Transform { position?: Vector3; rotation?: Quaternion; scale?: Vector3 }
type AttachmentSource = { model: string | ArrayBuffer; asset?: never } | { asset: string; model?: never }
type AttachmentOptions = AttachmentSource & {
  id?: string; anchor?: string; slot?: string; transform?: Transform
  followMode?: FollowMode; visible?: boolean; transition?: AttachmentTransition
}
interface AttachmentInfo {
  id: string; asset: string | null; anchor: string; slot: string | null
  transform: Required<Transform>; followMode: FollowMode; visible: boolean; shown: boolean
}
interface AccessoryController {
  preload(options: AccessoryAssetOptions | string): Promise<void>
  unload(assetId: string): void
  attach(options: AttachmentOptions): Promise<string>
  equip(slot: string, options: AttachmentOptions): Promise<string>
  detach(id: string): boolean
  unequip(slot: string): boolean
  setVisible(id: string, visible: boolean): boolean
  setTransform(id: string, transform: Transform): boolean
  get(id: string): AttachmentInfo | undefined
  list(): AttachmentInfo[]
  clear(): void
}
```

- `attach` は利用者の装着（Base 層）を足す。`slot` は `options.slot`、なければ Asset の `slot`。Slot があれば、その Slot の Base を置き換える。`equip(slot, o)` は `attach({ ...o, slot })` と同じで、`o.slot` が別の Slot なら `INVALID_ATTACHMENT`。Slot 名と Anchor 名は 1〜64 文字。
- `anchor`・`followMode` は指定がなければ Asset の値、それもなければ `anchor` は必須（`INVALID_ATTACHMENT`）、`followMode` は `"rigid"`。`transform` は項目ごとに、装着の指定、Asset の値、単位変換の順で決める。`visible` は既定 `true`、`transition` は既定 `"instant"`。
- `id` は省略すると `"attachment-<連番>"` を振る。生きている装着や処理中の要求と重なれば `DUPLICATE_ID`。1〜64 文字。
- 今のモデルにない Anchor を指定した `attach` は `UNKNOWN_ANCHOR` で拒否する。打ち間違いを黙って隠さないため。モデル交換で後から Anchor がなくなった場合は隠すだけ（§17）。
- `detach`・`unequip` は対象があれば `true`。処理中の要求も対象に含め、その Promise を `AbortError` で終える。`unequip` は Base 層だけを外す。
- `setVisible`・`setTransform` は対象の装着がなければ `false`。`setTransform` は渡した項目だけを変える。`rotation` は正規化し、長さ 0 は `INVALID_ATTACHMENT`。`scale` の各成分は 0 より大きく 100 以下。
- `get`・`list` は Base 層の装着を返す（`list` は装着した順）。`shown` は今描いているかどうかで、Behavior による一時装着や Anchor 不在で隠れていれば `false`。Behavior の一時装着は一覧に出さない。
- `clear` は Base 層の装着と処理中の要求をすべて外す。Behavior の定義には触れない。
- Base 層の装着は 16 個まで（`LIMIT_EXCEEDED`）。
- `Character.getAnchors()` は今のモデルで解決できた Anchor の名前を返す。

### Base 層と Behavior 層

表示は Slot ごとに決める。

| その Slot の Behavior 指定 | 表示 |
|---|---|
| 指定なし | Base の装着（あれば） |
| Asset ID | Behavior の装着。Base は隠すが保持する |
| `null` | 何も表示しない。Base は隠すが保持する |

Activity が終われば Behavior の指定は消え、その時点の Base が表示に戻る。Behavior の間に利用者が Base を変えた場合も、その変更を保持して戻す。

| 操作 | 表示 |
|---|---|
| 通常。Base はサングラス | サングラス |
| Searching。eyewear に丸メガネ | 丸メガネ |
| Searching 中に Base を黒メガネへ変更 | 丸メガネのまま（`equip` は成功し、`shown: false`） |
| Searching を抜ける | 黒メガネ |
| 定義で eyewear を `null` | 何も表示しない |

Behavior の装着は Asset の `anchor`・`transform`・`followMode` を使い、表示の有無は常に表示とする。

## 14. 変換

キャラクターの描画行列は v0.1 と同じく `R = T(移動) · 回転 · T(b) · S(拡大 × (s, 縦倍率, s)) · T(−b) · S(1/全高) · T(−中心)`（b は底の中心、s = 1/√縦倍率）。Anchor のモデル座標での行列を `A`、装着の Transform を `O` とする。

- **Deform**　`M = R · A · O`。身体の移動・回転・伸縮・拡大をそのまま受け、潰れれば装着物も潰れる。
- **Rigid**　位置は伸縮後の Anchor に付いていくが、形は潰さない。`p = R · A · (0,0,0,1)` を求め、`M = T(p) · 回転 · S(拡大 / 全高) · A' · O`。`A'` は `A` から移動を除いたもの。拡大（ComeCloser などの近づく動き）は体全体の大きさの変化なので Rigid にも掛ける。縦倍率と、それに伴う横の倍率 s だけを除く。

最終行列からスケールを取り除くのではなく、姿勢の成分から組み立てる。Rigid を既定とする。衝突やめり込みは解決しない。

## 15. 出現・消失の演出

| 種類 | 出現 | 消失 |
|---|---|---|
| instant | すぐ表示 | すぐ消す |
| pop | 倍率 0 → 1.15（0.2 秒）→ 1（0.35 秒） | 倍率 1 → 0（0.2 秒） |
| scale | 倍率 0 → 1（0.25 秒） | 倍率 1 → 0（0.2 秒） |

補間は smoothstep。倍率はアクセサリーの原点を中心に掛ける（行列の最後に掛ける）。装着の `transition` は出現と消失（`detach`・`unequip`・置き換え）の両方に使う。置き換えでは古い装着の消失と新しい装着の出現を同時に始める。消失中の装着は描画を続け、その Asset も保持する。Behavior の一時装着の出入りと、Behavior で Base が隠れる・戻るときは `scale` を使う。動きを減らす設定では、すべて instant にする。演出は本体の動作とは独立に進み、本体の動作を止めない。停止中に始まった演出は instant にする（止まった時計のまま倍率 0 で見えなくなるのを避ける）。

## 16. 描画と枠

- 描画は 1 フレームに 1 回、キャラクターと表示中の装着をまとめて描く。シェーダー、深度バッファ、GPU バッファの仕組みは v0.1 のものを共有する。
- 不透明の面を先にすべて描き、`alphaMode: "BLEND"` の面を後から混合して描く（深度の書き込みなし、並べ替えなし）。メガネのレンズなどを想定する。
- 同じ Asset を複数の装着で使っても GPU 資源は 1 組。
- 枠（v0.1 §4 の正射影）は、キャラクターに加えて、Base の装着すべてと、登録済み Behavior が参照する Asset を、それぞれの Anchor に静止姿勢で置いた範囲で決める。Activity の切り替えで一時装着が出入りしても枠は変わらない。Base の装着・取り外し・Transform 変更、Behavior 定義の変更、モデル交換で枠を計算し直し、0.3 秒かけて新しい枠へ寄せる（停止中はすぐに切り替える）。Anchor が今のモデルにない装着は範囲に入れない。毎フレームの再計算はしない。正規化（全高と中心）はキャラクターだけで決めるので、装着でキャラクターの大きさは変わらない。

## 17. 非同期と競合

- 新しい装着は、取得・解析・GPU 転送・Anchor の確認がすべて済んでから確定する。失敗すれば Promise を拒否し、前の装着をそのまま残す。
- 同じ Slot への `attach`・`equip` が重なれば、最後の要求を採用し、前の要求の Promise を `AbortError` で終える。
- `unequip`・`detach`・`clear`・`destroy` は処理中の要求を取り消す。要求ごとに世代番号を持ち、取り消された要求が後から完了しても確定しない。
- モデル交換は処理中の装着要求を取り消さない。確定するときに、その時点のモデルの Anchor を確認する。

### モデル交換

`loadModel` が成功したら、装着を同じ名前の Anchor へ付け直す。新しいモデルにない Anchor の装着は隠し（`shown: false`）、Anchor 名ごとに 1 回、警告 `ANCHOR_MISSING` を出す。その Anchor を持つモデルに戻れば、また表示する。`loadModel` が失敗すれば、モデルも装着も元のまま。Transform は利用者の値をそのまま使う。モデルごとの調整が必要なら利用者が `setTransform` で直す。

### コンテキストの復旧

キャラクターと生きている Asset の GLB をメモリに保持し、コンテキストが戻ったら GPU 資源を作り直す。喪失中の `preload` と装着は、解析まで済ませて成功させ、GPU への転送を復旧時に行う。Activity、Behavior の上書き、Base と Behavior の装着、Asset の登録、Transform はそのまま残る。

## 18. エラーと警告

v0.1 の `ErrorCode` に次を足す。

| code | 起きる場面 |
|---|---|
| `INVALID_BEHAVIOR` | Behavior 定義の形・値・チャンネルの重なり |
| `INVALID_ATTACHMENT` | 装着や Asset の指定の形・値、Anchor の指定がない |
| `UNKNOWN_ASSET` | 事前読み込みの済んでいない Asset ID |
| `UNKNOWN_ANCHOR` | 今のモデルにない Anchor への装着 |
| `DUPLICATE_ID` | Asset や装着の ID の重複 |
| `LIMIT_EXCEEDED` | Asset 32 個、Base の装着 16 個を超える |

GLB の取得と解析の失敗は v0.1 の `FETCH_FAILED`・`INVALID_MODEL`・`UNSUPPORTED_MODEL` を使う。`WarningCode` に `ANCHOR_MISSING` を足す。

## 19. 実装の配置

```text
runtime/cpp/core/behavior.{hpp,cpp}        定義、標準定義、Scheduler
runtime/cpp/core/controller.{hpp,cpp}      v0.1 の Mixer を Scheduler に合わせて拡張
runtime/cpp/attachment/attachment.{hpp,cpp} Asset、Attachment Manager、変換、演出
runtime/cpp/model/                         Anchor の解決、alphaMode
runtime/cpp/render/                        複数モデルと半透明の描画
runtime/cpp/wasm/exports.cpp               Wasm の入口
runtime/src/behaviors.ts・accessories.ts   TypeScript の API
runtime/src/check.ts                       定義・装着・設定の入力検査
runtime/tools/make_accessories.py          テストとサンプル用のアクセサリー GLB を作る
runtime/examples/accessories/              装着と Behavior の例
runtime/test/                              native・unit・browser
```

定義は TypeScript で検査したあと数値の列にして C++ に渡す。標準の定義は C++ にだけ持ち、`getDefault` は C++ から同じ形式で読み出して組み立てる。標準の定義を二重に持たない。

## 20. 受け入れテスト

| テスト | 合格条件 | 方法 |
|---|---|---|
| 標準 Behavior | §6 の表どおりに入場・継続が出る。v0.1 の既存テストが通る | native |
| 上書き・reset | 上書きした入場と候補が出る。reset で標準に戻る | native・unit |
| sequence・parallel | 順番どおり。parallel は同時に始まり、全部の終了で次へ | native |
| random・interval | 1 万回の選択で重みの比が ±3% 以内。間隔が範囲内 | native |
| Activity 変更 | 退場 → 入場 → 継続の順。途中で変えても前の動作と予約が残らない | native |
| 実行中の上書き | 入場を再実行せず新しい継続へ移る | native |
| 優先度 | play 中の身体を Behavior が奪わない。Behavior を play が取り消す | native |
| 検査 | §5 の表の各条件で登録されず、以前の定義が残る | unit |
| Anchor 解決 | 設定のノード・位置・回転どおりの行列。見つからないノードで警告 | native |
| 複数装着 | 帽子とメガネが同時に描かれる | browser |
| 動的交換 | 交換中も本体の動作と Activity が続く | native・browser |
| Rigid・Deform | Rigid は伸縮中も装着物の寸法が変わらず位置は付いていく。Deform は一緒に伸びる | native |
| Preload | 事前読み込み後の装着で fetch が起きない | browser |
| 交換失敗 | 取得失敗・不正な GLB で前の装着が残る | browser |
| 非同期競合 | 同じ Slot への連続 equip で最後だけが残り、前は AbortError | browser |
| モデル交換 | Anchor のない球体で隠れて警告、男の子に戻すと再表示 | browser |
| GPU 共有・解放 | 同じ Asset の 2 装着で GPU 転送は 1 回。全参照がなくなると解放 | native |
| コンテキスト復旧 | 復旧後もアクセサリーが描かれる | browser |
| Activity 連動 | Searching でメガネ、抜けると Base に戻る | native・browser |
| 一時装着中の着せ替え | Behavior 中の Base 変更が、抜けた後に表示される | native |
| 高頻度の Activity 変更 | 100 回の切り替え後に古い一時装着が残らない | native |
| 後方互換 | v0.1 の設定・API・テストがそのまま動く | 全部 |

## 付録 A　TypeScript 型定義

[index.d.ts](index.d.ts) を正とする。v0.1 の型に、次の差分を足す。

```ts
interface Options {
  canvas: HTMLCanvasElement; model: Model; config?: Config; autoPlay?: boolean; fps?: 30 | 60
  assets?: AccessoryAssetOptions[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
}
class Character {
  readonly behaviors: BehaviorController
  readonly accessories: AccessoryController
  getAnchors(): string[]
}
```
