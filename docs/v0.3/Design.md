# Ambit Character Engine v0.3 設計書

**動作の追加・個性・ポインター反応・配布形式・React　｜　v0.2 の上に足す差分設計**

アプリは、55 種類の動作、キャラクターごとの速さと大きさの個性、クリックやホバーへの反応を、設定と宣言だけで使える。キャラクターとアクセサリーは「manifest と GLB を置いたディレクトリ」で配れ、React からは 1 つのコンポーネントで組み込める。動作の計算はこれまでどおり Wasm 側で完結し、TypeScript はブラウザ入力と検査、React は薄い包みにとどめる。

v0.1（[../v0.1/Design.md](../v0.1/Design.md)）と v0.2（[../v0.2/Design.md](../v0.2/Design.md)）のうち、ここで変えないものはそのまま有効とする。提供された実装 RFC へのレビューと直した箇所は [Review.md](Review.md) にまとめた。

## 1. 利用者に提供するもの

| 利用者の目的 | 呼び出し | 画面で起きること |
|---|---|---|
| 新しい動作を使う | `play("Backflip")`、Behavior の候補に `Wave` | 宙返りや身体での挨拶など 19 種が増える |
| 使える動作を調べる | `getMotionCatalog()` | 55 種すべての時間・チャンネル・今のモデルで動くかが返る |
| キャラクターの個性を変える | `setProfile({ animationSpeed: 0.8 })` | 以後の動作がゆっくりになる。呼吸は 0.5 秒かけて追従する |
| クリックに反応させる | `interactions.configure({ enabled: true })` | クリックで小さく跳ね、ダブルクリックでまばたきする |
| マウスを目で追わせる | `interactions.configure({ enabled: true, followPointer: true })` | ポインターの方へ少し向く |
| キャラクターを配布形式で読む | `Character.create({ canvas, package: "/cat/character.json" })` | manifest に書いたモデル・設定・個性で表示する |
| React で使う | `<AmbitCharacter package="/cat/character.json" activity={status} />` | 状態の変更で Wasm を作り直さずに動きが変わる |

### 組み込み例

```ts
import { Character } from "@tetra-mix/character-runtime"

const character = await Character.create({
  canvas: document.querySelector("canvas")!,
  package: "/characters/cat/character.json",
  profile: { idleFrequency: 1.5 },
})
await character.accessories.preload("/accessories/glasses/accessory.json")
character.interactions.configure({
  enabled: true,
  followPointer: true,
  actions: { click: { mode: "sequence", animations: [{ animation: "Wave" }] } },
})
character.on(event => {
  if (event.type === "interaction" && event.interaction === "doubleClick") openMenu()
})
character.setActivity("Working")
```

## 2. 範囲

- **必須**　追加 19 動作と全 55 動作のカタログ、割り込み時の連続性、Profile、Interaction（クリック・ダブルクリック・ホバー・長押し・ドラッグ・追従）、Asset Package の形式と読み込み、React コンポーネント、npm パッケージとしての導入。
- **対象外**　外部モーション、汎用キーフレームエンジン、物理、モデル生成、Playground、CLI、レンダラーの刷新、メッシュ単位の当たり判定、パッケージのアーカイブやレジストリ、パッケージに Behavior を含めること（§9）。

## 3. 構成と互換性

C++20・Emscripten・WebGL2 の構成を続ける。新しい実行ループやシーングラフは作らない。

```
React（react/）→ TypeScript SDK（runtime/src）→ Wasm 境界
                                   ↓
  Activity・Interaction → Scheduler（cpp/core/controller）
  Profile → 動作ライブラリ（cpp/core/motions）→ Mixer
                                   ↓ Pose
  Model・Anchor → Attachment Manager → Renderer
```

- Profile は動作要求を始める時点（明示再生・Behavior・Interaction のすべて）で掛ける。
- Interaction の単発反応は Mixer に要求を出すだけで、Activity は変えない。
- 装着物は最終 Pose を見るので、追加動作・遷移・ドラッグの傾きにもそのまま付いていく。

| 場所 | 変更 |
|---|---|
| `runtime/cpp/core` | 追加動作、眉チャンネル、Profile、Interaction の再生と追従、終了時の遷移 |
| `runtime/cpp/model` | 眉のモーフ割り当て（式の番号を 2 から 4 に） |
| `runtime/cpp/wasm` | Profile・Interaction・カタログの受け渡し |
| `runtime/src` | Profile の層、ポインター入力の判定、package の検査と読み込み |
| `react/` | `@tetra-mix/character-react`（React の包み） |
| `runtime/test`・`react/test` | 固定時計（native）・ブラウザ・SSR・npm 導入テスト |

**互換性**　`Character.create`・`loadModel`・`setActivity`・`play`・`setExpression`・`pause`・`resume`・`stop`・`destroy` と v0.2 の `behaviors`・`accessories` は意味を変えない。version 1・2 の設定はそのまま読める（Profile は既定値）。Interaction は既定で無効で、v0.2 のアプリがクリックで急に跳ねることはない。パッケージ名 `@tetra-mix/character-runtime` は変えない。

## 4. 動作カタログ

動作 ID は文字列のまま公開し、C++ では列挙値に解決する。既存 36 種の曲線と時間は v0.1・v0.2 のまま変えない。追加 19 種のうち RaiseABrow・Wave・Backflip・BarrelRoll は v0.1 で見送った候補、残り 15 種は名前から設計したもので、他の製品の動きを再現するものではない。

### 共通の約束

- 時間は秒、移動はキャラクターの高さを 1 とした比、角度は度。yaw の正はキャラクターの左向き、pitch の正はうつむき、roll の正は v0.1 の CuriousTilt と同じ向き。
- `S(u) = u²(3−2u)`（u は 0〜1 に収める）、`H(u) = S(1−|2u−1|)`（0→1→0 の山）、`E(t; a, b, d)` は a 秒で 0→1、終わりの b 秒で 1→0 の台形。キーの間は S で補う。
- 振幅は強さ（intensity）に比例し、時間は速さ（speed）で縮む。ミラーでは yaw・roll・横移動の符号と左右の目・眉が入れ替わる。
- 評価は時刻・強さ・ミラー・モデル設定だけで決まる純粋関数で、毎フレーム乱数を引かない。
- 全 55 動作は時刻 d で中立（移動 0、回転なし、倍率 1、目と眉 0）に戻る。テストで全動作を確かめる。
- 一周する回転は角度を連続に評価する（始点と終点の quaternion 補間にはしない）。一周の角度は強さで縮めない（Pirouette・Backflip・BarrelRoll・BusyAugerWalk）。縮めると強さ 0.5 で半回転のまま終わり、終了時に跳ぶため。強さは高さと横移動だけに掛ける。v0.2 の Pirouette はこの点を直した（強さ 1 の出力は同じ）。

### 追加 19 動作

B は身体、E は目、Br は眉。値は intensity 1・speed 1 のとき。

| ID | 時間 | ch | 動き |
|---|---|---|---|
| RaiseABrow | 1.2 | Br | 片眉 0→0.8（0.25 秒）→保持（0.85 秒まで）→0。左眉を使い、左がなければ右。両方なければ unsupported |
| Wave | 1.8 | B | roll 9°·sin(2π·2t)·H(t/d)。手がなくても身体を揺らして挨拶する |
| Backflip | 1.5 | B | pitch −360°·S(t/d)、高さ jumpHeight·H(t/d)、1.25→1.4 秒で縦倍率 0.92 に沈んで 1.5 秒で戻る |
| BarrelRoll | 1.4 | B | roll 360°·S(t/d)、高さ 0.4·jumpHeight·H(t/d) |
| TraceATriangle | 2.4 | B | 位置 (0,0)→(−0.06,0.03)→(0,0.10)→(0.06,0.03)→(0,0)、各辺 0.6 秒 |
| LowSweep | 1.8 | B | x を −0.08→+0.08、pitch 12°、全体を E(0.3,0.4) で包む |
| BankAtTheEdge | 1.6 | B | x 0.08、roll −18°、E(0.4,0.4) |
| Unfold | 1.5 | B | 縦倍率 1→0.84（0.3 秒）→1.10（1.2 秒）→1 |
| BlossieLookAround | 2.6 | B | yaw 0→−18°（0.5）→18°（1.2）→−8°（1.8、2.2 まで保持）→0、pitch −5°·E(0.3,0.4) |
| StudyFindTheMiddle | 2.4 | B | yaw 0→−18°（0.6）→18°（1.3）→0（1.8）、pitch 1.6→1.85 で 8°、2.15 まで保持、2.4 で 0 |
| StudyFactorDown | 2.1 | B | pitch 5°・10°・15° の 3 段（各 0.25 秒で移り 0.25 秒保持）、1.5→2.1 で 0 |
| StudyOddOneLeft | 1.8 | B+E | yaw −20°、roll 8°、左目 0.35（目は任意）、E(0.3,0.4) |
| WorkCountThrough | 2.0 | B | pitch 7°·H の山を 0.4 秒ごとに 4 回、1.6 秒以降は中立 |
| WorkProofTwoColumns | 2.8 | B | yaw −15° と +15° を交互に 4 回（各 0.3 秒で移り 0.3 秒保持）、2.45→2.8 で 0、pitch 8°·E(0.4,0.4) |
| WorkWorkTheEraser | 1.6 | B | x 0.035·sin(2π·3t)·H(t/d)、pitch 10°·H(t/d) |
| WorkUnderline | 1.6 | B | x を −0.07→+0.07、pitch 10°、E(0.3,0.3) |
| PulseTwoTicksAndAHold | 1.6 | B | 縦倍率 1+0.045·g。g は 0.3 秒の山を 2 回、0.6→0.7 で 1、1.2 まで保持、1.6 で 0 |
| BusyTwoLaneDash | 2.0 | B | x 0→0.09→−0.09→0.09→0（各 0.5 秒）、roll は進む向きへ最大 10° 傾く（区間の速さに比例） |
| BusyAugerWalk | 2.4 | B | yaw 360°·S(t/d)、x 0.05·sin(2πt/d)、高さ 0.04·H(t/d) |

宙返りの高さは固定値ではなく `motion.jumpHeight` に比例させ、跳ねる動作と同じ高さを上限にする。

### 眉

`setExpression` の対象に `browLeft`・`browRight` を足し、設定の `expressions` で目と同じ形式のモーフ割り当てを書く（§7 の version 3）。眉は身体・左目・右目と別のチャンネル（左眉・右眉）を持ち、優先度と固定の規則は目と同じ。自動まばたきと構え（posture）の目の閉じ具合は眉に掛からない。RaiseABrow は始める時点で使う眉を 1 つ決め（ミラーなら右を先に見る）、その眉が固定されていれば `blocked` になる（反対の眉には移らない）。`Expression` の型に 2 つ増えるので、TypeScript で `Expression` を網羅する switch を書いているアプリは型の更新が要る。

### カタログ

```ts
interface MotionInfo {
  motion: Motion
  duration: number                // 秒。Breathe・Float は 0（続けて動く）
  channels: Channel[]             // 'body' | 'eyeLeft' | 'eyeRight' | 'browLeft' | 'browRight'
  requires: Channel[]             // 無いと unsupported になるチャンネル
  supported: boolean              // 今のモデルで再生できるか
}
character.getMotionCatalog(): MotionInfo[]   // 55 件、Motion の定義順
```

`getAnimations()` は従来どおり今のモデルで再生できる ID だけを返す。RaiseABrow の `requires` は `[]` とし、どちらかの眉があれば `supported` になる。

### 描画範囲

枠（正射影の範囲）はモデルと装着物の大きさに加え、全動作の最大の動きを先に見込んで決め、動作の再生中に変えない。

- 回転は中心の周りなので、一周する動作も外接球の半径に収まる。
- 上方向の余白は `max(jumpHeight, 0.10)`（0.10 は TraceATriangle と DriftUp の高さ）。
- 横方向の余白は 0.09（BusyTwoLaneDash の最大横移動）を左右に足す。
- Profile と reduced motion は振幅を小さくする方向にしか働かない（§7）ので、余白は強さ 1 で決めれば足りる。

## 5. 割り込みと遷移

v0.1 の割り込み補間（身体 120 ms、目 40 ms）を、眉にも同じ 40 ms で広げる。新しいエンジンは作らない。

```
割り込み時：そのチャンネルの今の出力（補間中なら補間後の値）を from に保存
毎フレーム：w = S(経過 / 補間時間)
  移動     mix(from, 新しい出力, w)
  回転     slerp（短い方の弧）
  縦倍率・拡大  exp(mix(log from, log 新しい出力, w))
```

| 状況 | 扱い |
|---|---|
| 通常終了 | 全動作が中立で終わるので補間しない |
| 割り込み | 上の式。補間中にさらに割り込まれたら、その時点の補間後の値を新しい from にする |
| Activity 変更 | Behavior が始めた動作だけを取り消す。明示再生と Interaction は続く |
| 表情固定 | 対象の目・眉の動作を取り消して固定。解除は 40 ms で今の動作へ |
| pause・hidden | 時計と補間を止める。再開の最初のフレームは dt = 0 |
| stop | 補間せず中立へ戻す |
| モデル交換 | 前のモデルの姿勢を持ち越さず、継続の状態から始める |

呼吸と浮遊の位相は Activity を変えても初期化しない。明示再生の `start` と `end` は 1 対 1 で、取り消しの `end`（cancelled）は次の `start` より先に届く。dt の上限 0.1 秒は変えない。

## 6. 優先度

| 優先 | 出どころ | 中身 |
|---|---|---|
| 5 | 表情固定 | `setExpression`（目・眉） |
| 4 | 明示再生 | `play` |
| 3 | Interaction | クリックなどへの単発反応 |
| 2 | 活動状態 | Behavior の onEnter・idle・onExit |
| 1 | 自動まばたき | 3〜7 秒ごとの両目のまばたき |

同じチャンネルを使う動作は、優先が同じか高いときだけ前の動作を取り消して始まる。低いときは始まらない（`blocked`）。番号は順序だけを表し、公開 API には出ない。

追従とドラッグの傾き（§8）は単発の動作ではなく、身体の出力に上から掛ける回転で、上の表には入らない。

## 7. Character Profile

Profile はキャラクターの性格を表す倍率で、どの動作を選ぶかは Behavior が決める。別のスケジューラーは作らない。

```ts
interface CharacterProfile {
  animationSpeed?: number      // 0.5〜2
  animationIntensity?: number  // 0〜1.5
  idleFrequency?: number       // 0.25〜4
  blinkFrequency?: number      // 0.25〜4
}
character.setProfile(profile)   // 部分更新
character.getProfile()          // 4 項目すべての実効値
character.resetProfile()        // 実行時の指定を捨てる
```

- すべて既定 1。既定のままなら v0.2 と同じ出力になる。
- 動作の実効値は `speed = clamp(要求 × animationSpeed, 0.25, 3)`、`intensity = clamp(要求 × animationIntensity, 0, 1)`。強さは 1 を超えない。1.5 は「控えめに指定された要求（例 0.6）を持ち上げる」ためにある。`motion.jumpHeight`・`tiltDegrees` はモデル固有の振幅としてそのまま使う。
- Behavior の継続の間隔は設定値を `idleFrequency` で割り、自動まばたきの間隔（3〜7 秒）は `blinkFrequency` で割る。
- 単発の動作の速さと強さは始めた時点で決まり、途中で Profile を変えても跳ばない。呼吸と浮遊の速さと強さは 0.5 秒で新しい値に寄せ、位相は保つ。`play("Breathe", { speed })` で変えた速さも同じく 0.5 秒で寄せる（v0.2 ではすぐ切り替わっていた）。待っている継続とまばたきの残り時間は `旧倍率 / 新倍率` を掛けて換算する。
- 値の決まり方は、実行時の `setProfile` ＞ `create` の `profile` ＞ モデル設定の `profile` ＞ 既定値（項目ごと）。`resetProfile` は実行時の指定だけを捨てる。モデル交換ではモデル設定の層だけを入れ替え、実行時の指定は残す。
- 未知の項目・数でない値・範囲外は `RangeError`（未知の項目は `TypeError`）で、何も変えない。

### モデル設定 version 3

version 2 に `profile` と眉の割り当てを足したもの。version 1・2 に `profile` や `browLeft`・`browRight` を書くと `INVALID_CONFIG`。

```json
{
  "version": 3,
  "expressions": {
    "blinkLeft": [{ "node": "Head", "target": "Blink.L" }],
    "browLeft": [{ "node": "Head", "target": "BrowUp.L" }]
  },
  "profile": { "animationSpeed": 0.9 },
  "anchors": { "face": { "node": "Head", "position": [0, 12, 395] } }
}
```

## 8. Interaction

DOM の Pointer Events を TypeScript が受けて判定し、正規化した値と種別を C++ に渡す。Canvas 全体を 1 つの対象として扱い、メッシュ単位の当たり判定はしない。

```ts
type Interaction = "click" | "doubleClick" | "pointerEnter" | "pointerLeave" | "longPress" | "dragStart" | "dragEnd"
interface InteractionConfig {
  enabled?: boolean        // 既定 false
  actions?: Partial<Record<Interaction, AnimationGroup | null>>
  followPointer?: boolean  // 既定 false
  drag?: boolean           // 既定 false
}
character.interactions.configure(config)  // 書いたキーだけ変える
character.interactions.get()              // 今の設定（actions は 7 種すべて）
character.interactions.reset()            // 既定に戻す（無効に戻る）
```

`AnimationGroup` は v0.2 と同じ sequence・parallel の型で、検査も同じ（`INVALID_BEHAVIOR`）。`actions` の各キーは既定を置き換え、`null` はその反応を無くす。

| 入力 | 既定の反応 | 判定 |
|---|---|---|
| click | LittleHop | 押してから離すまで 500 ms 未満、移動 8 CSS px 未満 |
| doubleClick | DoubleBlink | 2 回目の押下が 1 回目の離しから 300 ms 以内 |
| pointerEnter | CuriousTilt | マウスとペンだけ（タッチは無視） |
| pointerLeave | なし | 追従の目標を中立へ |
| longPress | EyesClosed | 押したまま 500 ms、移動 8 px 未満 |
| dragStart・dragEnd | なし | `drag` が有効なとき、押したまま 8 px 動かすと開始。離す・取り消しで終了 |

- doubleClick に反応がある（`null` でない）ときだけ、click は 300 ms 待ってから確定する。doubleClick に反応がなければ doubleClick は判定せず、素早い 2 回の押下は click 2 回になる。
- 長押しとドラッグが成立したら、その押下で click は出ない。ドラッグが無効なら、8 px 動いた時点でその押下は何にもならない。
- 複数の指は最初の primary pointer だけを見る。
- 認識した入力は、反応の有無にかかわらずイベント `{ type: "interaction", interaction }` で知らせる。Canvas の DOM イベントの伝播は止めない。
- 新しい単発反応は、まだ動いている前の Interaction の反応を取り消して始まる。

### 追従とドラッグ

- 追従はポインターの位置を Canvas の `getBoundingClientRect` で [−1, 1] に直し、yaw ±12°・pitch ±8° を目標にする。マウスとペンだけで、Canvas から出たら目標は中立。
- ドラッグは押下位置からの差分を Canvas の幅と高さで割り、yaw ±20°・pitch ±12° を目標にする（追従より優先）。離すと目標は中立。
- 目標は範囲に収めてから、`a = 1 − exp(−dt / 0.10)` で毎フレーム近づける（固定時計で検査できるよう C++ で計算）。
- この回転は身体の出力の上に掛ける。明示再生か Interaction の反応が身体を使っている間は、掛け具合を 120 ms で 0 に下げ、終われば戻す。Behavior の動作とは重ねる。
- タッチのスクロールを妨げないため、Canvas の `touch-action` は `drag` が有効な間だけ `none` にし、無効にすると元の値に戻す。pointer capture もドラッグ中だけ使い、`pointerup`・`pointercancel`・`lostpointercapture` で必ず放す。

### 止まっているとき

pause・hidden・コンテキスト喪失・destroy・無効化では、押下中・ドラッグ中・click の確定待ちを捨て、目標を中立にする。止まっている間の入力は反応を予約しない（イベントも出さない）。reduced motion では追従とドラッグの傾きを止め、単発反応の身体の動作は Behavior と同じく飛ばす（目の動作だけが動く）。

### アクセシビリティ

Canvas をアプリの操作の唯一の手段にしない。React の `onClick` を使う場合も、キーボードで押せるボタンを外に置けるよう、コンポーネントはフォーカスやキー操作を奪わない。

## 9. Asset Package

配布の単位は「manifest と GLB を置いたディレクトリ」。独自アーカイブ、レジストリ、モデル制作の機能は持たない。URL の直接指定（v0.2 の `model` + `config`）と併用できる。

```
cat/character.json      cat/model.glb      cat/thumbnail.png（任意）  cat/LICENSE（任意）
glasses/accessory.json  glasses/model.glb  glasses/LICENSE（任意）
```

```json
{
  "packageVersion": 1, "kind": "character",
  "id": "cat", "name": "Cat", "model": "./model.glb",
  "license": "CC-BY-4.0", "licenseFile": "./LICENSE", "thumbnail": "./thumbnail.png",
  "config": { "version": 3, "profile": { "animationSpeed": 0.8 },
              "anchors": { "face": { "node": "Head", "position": [0, 12, 395] } } }
}
```

```json
{
  "packageVersion": 1, "kind": "accessory",
  "id": "glasses", "name": "Glasses", "model": "./model.glb",
  "anchor": "face", "slot": "eyewear", "followMode": "rigid",
  "transform": { "position": [0, 0, 10] },
  "license": "CC-BY-4.0", "licenseFile": "./LICENSE"
}
```

- `packageVersion`・`kind`・`id`・`model` は必須。`name`・`license`・`licenseFile`・`thumbnail` は任意で、ランタイムは取得しない（配布物の権利表示のための項目）。
- `config` は設定そのもの（オブジェクト）か、同じディレクトリの JSON への相対パス。無ければ `{ "version": 1 }`。
- アクセサリーの項目は v0.2 の Asset 定義（`anchor`・`slot`・`transform`・`followMode`）と同じ。
- `packageVersion` と設定の `version` は別々に数える。`id` はパッケージの中での名前で、世界で一意である必要はない。アクセサリーの `id` は v0.2 の Asset ID になる。
- 例のライセンスは説明用で、実際の配布物では作者の権利に従って書く。
- Behavior はパッケージに含めない。どの状態で何をするかはアプリの体験の設計で、キャラクター素材の性質ではないため。Profile はキャラクターの性格なので含める。

## 10. Package の読み込み

```ts
Character.create({ canvas, package: "/cat/character.json" })
await character.loadPackage("/dog/character.json")
await character.accessories.preload("/glasses/accessory.json")   // v0.2 の preload が manifest も受ける
```

- `package` と `model`・`config` は一緒に書けない（`TypeError`）。
- manifest の URL は明示する（ディレクトリから推測しない）。相対 URL は `document.baseURI` から、manifest の中の参照は `new URL(参照, manifest の URL)` で解決する。
- http・https だけを受ける。manifest の中の参照は、manifest と同じ origin で、manifest のディレクトリの下に限る（`..` で外に出る参照、`data:`・`blob:`、別 origin は `INVALID_PACKAGE`）。リダイレクトされた応答も、最終 URL が同じ規則を満たすか確かめる。
- manifest は 1 MiB まで（`accessories.preload` が URL から読む JSON も同じ上限）。GLB はキャラクター 256 MB、アクセサリー 64 MB（既存の上限）。
- `accessories.preload(url)` は、読んだ JSON に `kind` か `packageVersion` があれば manifest、なければ v0.2 の Asset 定義として扱う。JSON として読めないときは、どちらか分からないので v0.2 と同じ `INVALID_ATTACHMENT` になる。
- 取得は fetch の既定（認証情報は same-origin）に従い、CORS はブラウザの規則に任せる。パッケージの中のコードは実行しない（JSON と GLB しか読まない）。
- manifest の形・kind・version・必須項目・URL・設定をすべて検査してから GLB を取得する。

| エラー | いつ |
|---|---|
| `INVALID_PACKAGE` | JSON でない、1 MiB 超、kind・packageVersion・必須項目・参照先の URL が不正 |
| `FETCH_FAILED` | 取得の失敗、CORS、HTTP のエラー |
| `INVALID_CONFIG` | 中の設定の検査に失敗 |
| `INVALID_MODEL`・`UNSUPPORTED_MODEL` | 既存の GLB の規則に反する |
| `AbortError`（DOMException） | 新しい `loadModel`・`loadPackage`、または `destroy` で取り消された |

`loadPackage` と `loadModel` は同じ世代番号を使い、最後に呼ばれたものだけが反映される。失敗しても、モデル・Profile・Behavior・装着は変わらない。成功したときの装着の引き継ぎは v0.2 の `loadModel` と同じ（同じ名前の Anchor に移す）。

## 11. React SDK

`react/` に `@tetra-mix/character-react` を置く。React 18・19 を peer dependency にし、`@tetra-mix/character-runtime` は React に依存しない。

```tsx
interface AmbitCharacterProps {
  model?: Model; config?: Config; package?: string
  activity?: Activity
  profile?: CharacterProfile
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
  accessories?: Record<string, AttachmentOptions | null>   // キーは Slot
  interactions?: InteractionConfig
  fps?: 30 | 60
  paused?: boolean
  onReady?: (character: Character) => void
  onError?: (error: Error) => void
  onEvent?: (event: RuntimeEvent) => void
  onClick?: React.MouseEventHandler<HTMLCanvasElement>
  className?: string; style?: React.CSSProperties
}
const AmbitCharacter: React.ForwardRefExoticComponent<AmbitCharacterProps & React.RefAttributes<Character | null>>

<AmbitCharacter package="/cat/character.json" activity={status} profile={{ animationSpeed: 0.8 }} />
```

- 描画時は `<canvas>` を返すだけで、`window`・`document` に触れない。`@tetra-mix/character-runtime` も effect の中で動的 import するので、SSR でそのまま読み込める。
- 作成は Canvas のマウント時に 1 回。StrictMode の mount → cleanup → mount では、1 回目の effect は runtime の動的 import を待つ間に取り消されるので作成まで進まない。古い作成が後から終わった場合も直ちに `destroy` し、生きているインスタンスは常に 1 つ。
- 作成中に変わった props は最新の値を覚えておき、作成後にまとめて反映する。
- `model`・`config`・`package` の変更は `loadModel`・`loadPackage` を呼ぶ。`activity`・`profile`・`behaviors`・`accessories`・`interactions`・`paused` の変更では Wasm を作り直さない。`fps` はマウント時の値で決まる。
- `accessories` は Slot ごとに差分を取り、値が変わった Slot だけ `equip`、`null` か消えたキーは `unequip`。
- `behaviors` は Activity ごとに差分を取り、消えたキーは `reset`。
- `profile` と `interactions` は props を完全な指定として扱う（`resetProfile` → `setProfile`、`reset` → `configure` を同じフレームの中で行う）。消えた項目はモデル設定と既定に戻る。そのため `profile` は `create` の `profile`（resetProfile で消えない層）には渡さず、実行時の層だけで扱う。
- `paused` は SDK の停止理由（`pause`・`resume`）だけを動かす。タブの非表示などほかの停止理由とは独立している。
- コールバックは最新の値を参照し、変わっても作り直さない。ref は生きている `Character` か `null`。
- アンマウントで購読の解除、取得の取り消し、`destroy`（GPU 資源の解放）を行う。
- 非同期の失敗（作成・読み込み・装着）は `onError` に渡す。`AbortError` は渡さない。

## 12. 配布と導入

- `@tetra-mix/character-runtime` は ESM・型定義・Wasm・依存ライセンス表（`THIRD_PARTY_LICENSES.md`）を含める。
- `@tetra-mix/character-react` は ESM・型定義を含め、`@tetra-mix/character-runtime`・`react` を peer dependency にする。
- `npm pack` で作った 2 つの tarball を、別ディレクトリの新しいアプリに入れ、型検査し、バンドラー（esbuild）で組み、ブラウザで表示できることをテストする（§14）。
- `runtime.mjs` は `new URL("./runtime.wasm", import.meta.url)` で Wasm を読む。Vite などはこの形を見て `runtime.wasm` を出力に含めるが、esbuild は含めないので、バンドルの隣に `runtime.wasm` を置く。

## 13. エラーと警告

v0.2 の `ErrorCode` に `INVALID_PACKAGE` を足す。Interaction の `actions` の検査失敗は `INVALID_BEHAVIOR`、Profile の値は `RangeError`・`TypeError`。イベントに `{ type: "interaction"; interaction: Interaction }` を足す。

## 14. 受け入れテスト

| テスト | 合格条件 | 方法 |
|---|---|---|
| 動作 | 55 件すべてに定義と曲線があり、時刻 d で中立。眉のないモデルで RaiseABrow が unsupported。既存 36 件の値が v0.2 と一致 | native |
| 枠 | 全動作のどの時刻でも、外接球が枠からはみ出さない | native |
| 遷移 | 割り込みの前後で 1 フレームの姿勢差が補間なしの場合より小さい。補間中の再割り込みで跳ばない。cancelled が次の start より先 | native |
| Profile | 既定値で v0.2 と同じ出力。速さ・強さ・継続間隔・まばたき間隔がそれぞれ倍率どおり。範囲外は拒否して変えない。途中の変更で位相が飛ばない | native・unit |
| Interaction の判定 | click と doubleClick が二重に出ない、長押し後に click が出ない、ドラッグ中に Canvas 外へ出ても終わる、cancel で状態が残らない、タッチのスクロールを止めない、Activity が変わらない、destroy でリスナーが外れる | browser |
| Interaction の合成 | 反応が Behavior より優先され play より劣後。追従が play の間は効かず、終わると戻る | native |
| Package | 相対参照で読める。別 origin・`..`・data: を拒否。失敗で前の状態が残る。最後の要求だけが反映 | browser・unit |
| React | StrictMode で生きているインスタンスが 1 つ。activity・profile の変更で作り直さない。SSR で例外なし | browser・node |
| 装着の追従 | 追加動作・ドラッグの傾き・遷移の間も装着物が付いていく | native |
| 導入 | npm pack した 2 つを別アプリに入れて表示できる | browser |
| 性能 | 512×512 で 30 秒描いたフレーム時間の中央値と 95 パーセンタイル、20 回のモデル交換後のメモリを記録する | browser |
| 後方互換 | v0.1・v0.2 のテストがそのまま通る | 全部 |

### 性能の記録

性能は端末で大きく変わるので、合否ではなく測った環境と値を記録する。ここで測れるのは GPU のないヘッドレス Chrome（SwiftShader）だけで、その値は CPU 描画の下限の目安として扱う。95 万三角形の猫は負荷試験、軽い球体（2,304 三角形）は通常の判定に使う。Chrome 以外のブラウザと実機（iOS Safari・Android Chrome を含む）は、測った結果がある環境だけを対応済みと書く。

`node runtime/test/browser/bench.mjs` の結果（2026-12-18、ヘッドレス Chrome + SwiftShader、512×512、Working で 30 秒）:

| モデル | 最初の表示 | フレーム数 | 中央値 | 95 パーセンタイル | JS ヒープ（交換前 → 20 回交換後） |
|---|---|---|---|---|---|
| 球体 | 205 ms | 1,801 | 16.7 ms | 16.8 ms | 1.3 → 2.2 MB |
| 猫（95 万三角形） | 1,242 ms | 97 | 299.9 ms | 400 ms | 30.8 → 30.9 MB |

球体は 60 fps の上限で描けている。猫は CPU 描画で約 3 fps で、GPU のある端末の値の目安にはならない。球体のヒープ増加は最初の交換で JIT とキャッシュが温まる分で、50 回ごとに測ると 3.51 → 3.52 → 3.53 → 3.53 MB と増え続けない。Wasm のメモリは JS ヒープに入らないので、この表には含まない。2〜5 万三角形の評価用モデルはリポジトリにないため測っていない。

## 15. 実装の配置

| ファイル | 中身 |
|---|---|
| `runtime/cpp/core/types.hpp` | 55 動作、チャンネル（身体・左右の目・左右の眉）、Source（Interaction を追加）、Profile |
| `runtime/cpp/core/motions.cpp` | 追加 19 動作の定義と曲線 |
| `runtime/cpp/core/controller.cpp` | Profile の適用、Interaction のグループ再生、追従、眉 |
| `runtime/cpp/core/frame.cpp` | 上と横の余白 |
| `runtime/cpp/wasm/exports.cpp` | `ace_set_profile`・`ace_interact`・`ace_pointer`・`ace_motion_required`・`ace_motion_duration` |
| `runtime/src/profile.ts` | Profile の検査と層 |
| `runtime/src/interactions.ts` | Pointer Events の判定と InteractionController |
| `runtime/src/package.ts` | manifest の検査と URL の規則 |
| `react/src/index.tsx` | `AmbitCharacter` |
| `react/test/` | SSR・StrictMode・props の差分・npm 導入のテスト |
| `runtime/test/fixtures/packages/` | テスト用のパッケージ（正しいものと、拒否されるべきもの） |
| `runtime/test/browser/bench.mjs` | §14 の性能の記録 |

## 付録 A　TypeScript 型定義

[index.d.ts](index.d.ts) を正とする。
