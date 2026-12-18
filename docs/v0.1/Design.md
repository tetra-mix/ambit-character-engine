# Character Runtime 設計書

**v0.1　実装前の設計案　｜　Web・TypeScript 向け**

アプリが「考え中」と伝えると、キャラクターが少し首を傾け、間を置いて周囲を見回す。処理が終わると正面に戻り、軽く跳ねる。アプリ側は動作の順番や各フレームの角度を計算しない。

## 1. 利用者に提供するもの

Web アプリ開発者が、Canvas と GLB を渡して使う npm ライブラリ。1 インスタンスが 1 枚の Canvas と 1 体のキャラクターを管理する。React への依存は持たない。

| 利用者の目的 | 呼び出し | 画面で起きること |
|---|---|---|
| 表示する | `Character.create(...)` | 全体が収まる位置に表示し、呼吸とまばたきを始める |
| 処理中であることを示す | `setActivity("Thinking")` | 状態が続く間、間隔を空けて仕草を選ぶ |
| クリックに反応する | `play("Wink")` | 片目を閉じて開く。活動状態は保持する |
| 表情を固定する | `setExpression("blinkLeft", 0.5)` | 左目と反射を半閉じの位置で保つ |
| キャラクターを替える | `loadModel(url, config)` | 同じ Canvas 上で、新しいモデルに現在の活動状態を引き継ぐ |

### 組み込み例

パッケージ名は仮称。以下は目標 API であり、現行プレイヤーではまだ利用できない。

```ts
import { Character } from "@character/runtime"

const canvas = document.querySelector<HTMLCanvasElement>("#assistant")!
const cat = await Character.create({
  canvas, model: "/cat.glb", config: "/cat.json"
})

async function respond(run: () => Promise<void>) {
  cat.setActivity("Thinking")
  try {
    await run()
    cat.setActivity("Ready") // 入場時に一度だけ跳ねる
  } catch (error) {
    cat.setActivity("Error")
    throw error
  }
}

canvas.onclick = () => { cat.play("Wink") }
// コンポーネントを外すときに canvas.onclick = null と cat.destroy() を実行
```

### 範囲と前提

- **合意した方針**　活動状態・単発動作・表情・自律動作を提供する。TypeScript を窓口とし、C++20 を Emscripten で Wasm 化する。描画は WebGL2 を直接使う。
- **初版の提案**　CSV の全 11 状態を受け付け、12 動作を共用する。状態ごとの演技、時間、優先順位は調整可能な初期値。猫とモーフを持たない簡単な別モデルで成立させる。
- **後続候補**　複合感情、視線追従、耳用ボーン、モデル内クリップ、外部モーション JSON。LLM、エディタ、アクセサリー、Worker、独自モデル形式は初版に含めない。
- **根拠**　入力は提供された dots_animations.csv、猫の GLB、既存プレイヤー。Orbit の内部構造や動作仕様は未検証。この文書は独自実装の仕様とする。

## 2. 動作の決め方

**Activity → Behavior → Animation → Rendering** の順に処理する。Behavior は C++ 内の小さな対応表とタイマーで実装する。

```text
アプリ      setActivity("Thinking")       play("Wink")
                    ↓                         │
Behavior    首かしげを選択、次回時刻を予約        │
                    ↓                         ↓
Animation   基本動作 ＋ 身体の動作 ＋ 左右の目の開閉
                    ↓
Pose        移動量・回転・伸縮率・左右の閉眼率
                    ↓
Renderer    モデルの各ノードに割り当て、WebGL2 で描画
```

### 状態の対応表

時間は前の仕草が終了してから数える。候補が複数あれば先頭から順に交互に選ぶ。状態を変えるまで継続し、単発の入場動作は繰り返さない。

| Activity | 入った直後 | 継続中 |
|---|---|---|
| None | 中立姿勢へ | 8〜14 秒ごとに LookAround |
| Working | SlowNod | 5〜9 秒ごとに CuriousTilt |
| Searching | LookAround | 2〜4 秒ごとに LookAround、左右を反転 |
| Creating | CuriousTilt | 4〜8 秒ごとに SlowNod と CuriousTilt |
| Payment | 正面を向く | 基本動作のみ。決済の成否は表現しない |
| Thinking | CuriousTilt | 3〜6 秒ごとに LookAround と CuriousTilt |
| NeedsInput | 正面を向く | 6〜10 秒ごとに DoubleBlink |
| Ready | LittleHop | 基本動作のみ |
| Paused | 現在の姿勢で静止 | 状態変更を待つ |
| Error | LittleShiver | 正面で待機。震えは繰り返さない |
| Throttled | 浮遊を抑える | 呼吸の周期を 1.5 倍にする |

同じ状態の再指定は無視する。アプリは処理結果を文字やアクセシブルな UI でも通知する。キャラクターの仕草だけで成功、失敗、確認要求を伝えない。

### 初版の動作カタログ

| 動作 | 制御対象 | 初期値と終了条件 |
|---|---|---|
| Breathe | 伸縮 | 3.6 秒周期、縦に最大 1.7% 伸びる |
| Float | 高さ | 4.8 秒周期、上下にモデル高の 1.5% |
| DoubleBlink | 両目 | 0.58 秒で 2 回閉じて開く |
| EyesClosed | 両目 | 0.15 秒で閉じ、0.7 秒保持、0.25 秒で開く |
| Wink | 左目 | 0.55 秒で閉じて開く |
| LookAround | 左右回転 | 2.4 秒で左右 22° を見て戻る |
| CuriousTilt | 傾き | 1.4 秒で約 16° 傾け一拍置いて戻る |
| SlowNod | 上下回転 | 1.3 秒で 12° うなずく |
| LittleHop | 高さ・伸縮 | 0.86 秒。予備動作、放物線、着地の順 |
| SquishAndStretch | 伸縮 | 0.75 秒。縦倍率 0.85 → 1.1 → 1 |
| LittleShiver | 水平移動・傾き | 0.45 秒で小刻みに揺れて減衰 |
| TurnToProfile | 左右回転 | 2 秒。90° 回転し、横顔を見せて戻る |

Breathe と Float は初期状態で同時にループし、個別に位相を持つ。それ以外は単発。自動まばたきは 3〜7 秒間隔で約 0.25 秒の閉眼曲線を使う内部処理。テストでは乱数と時計を差し替える。

### 重なりと割り込み

1. 基本動作は継続。身体の単発動作は同時に 1 本。目の動作は身体と並行できる。
2. 同じ部位の優先順は、手動で固定した表情、明示した play、状態による仕草、自律動作。左右の閉眼率は別に解決する。両目を使う命令は片側でも固定中なら開始しない。
3. 同順位は後着を優先し、現在の姿勢から 120 ms で滑らかに移行する。目の短い動きには 40 ms を使う。低順位の要求は蓄積しない。自動まばたきは目の手動操作が終わってから再予約する。
4. 状態変更時は旧状態の予約と自動演技を取り消す。進行中の明示動作は完走させ、競合した入場動作は省略する。Paused では時計を止め、解除後に明示動作を続ける。
5. 移動は加算、伸縮は乗算、回転は基準姿勢に相対回転を掛ける。補間に smoothstep と四元数の最短経路補間を使う。毎フレーム基準姿勢から計算し、変形を累積させない。

**例**　Thinking 中に Wink を再生すると、首の傾きは続き、左目だけが閉じる。Wink 中に Ready になれば首かしげからジャンプへ移り、左目は予定どおり開く。Ready が連続通知されても再度跳ねない。

## 3. TypeScript 公開契約

同梱の `index.d.ts` を型定義の原案とする。内部の Wasm ポインタや描画 API は公開しない。

| 操作 | 規約 |
|---|---|
| create | GLB と任意の設定を取得し、GPU 転送と初回描画の後に解決。既定は自動再生、60 fps 上限、透明背景、None |
| play | speed は 0.25〜3、intensity は 0〜1、既定は両方 1。開始時は started、部位不足なら unsupported、停止中や固定中は blocked。基本動作を再指定しても重複せず、速度と強度を更新 |
| setExpression | 0 は開眼、1 は閉眼。null で手動固定を解除。対応しないモデルは false。競合する目の動作は取り消す |
| getAnimations / getExpressions | 現在のモデルで再生可能な動作と表情を返す。リストの順序には依存しない |
| pause / resume | SDK の時計停止を切り替える。活動状態 Paused、タブ非表示、描画コンテキスト喪失は独立した停止理由。すべて解除されるまで時間を進めない |
| stop | 予約・再生・固定表情を解除し、None の中立姿勢を表示して停止。resume で待機を再開。autoPlay が false の場合も初回は中立姿勢で停止 |
| loadModel | 新モデルの準備完了まで旧モデルを維持。成功時に動作と固定表情を解除し、状態と停止理由を保持。入場動作は再発火しない。競合時は最後の要求だけを採用し旧要求を AbortError で終了 |
| on | 明示再生の開始・終了と非同期エラーを通知し、購読解除関数を返す。開始ごとに終了は 1 回。割り込み・交換・停止・破棄は cancelled |
| destroy | 予約・通信を取り消し、終了通知後に監視・イベント・GPU・Wasm 資源を解放。複数回呼んでも安全。以降の他の操作は InvalidStateError |

停止中の setActivity は最新状態だけ記録し、再開時に反映する。setExpression は停止中の姿勢確認にも利用できる。有限でない数値・範囲外の指定・未知の名前は例外とし、現在の姿勢を壊さない。

## 4. モデル作者との取り決め

**必須は全体の移動・回転・伸縮だけ。** GLB 単体でも 9 動作が使える。目の形状を登録したモデルに表情を追加する。猫固有のノード名は設定ファイルに閉じ込める。

```json
{
  "version": 1,
  "expressions": {
    "blinkLeft": [
      {"node": "Eye.L", "target": "Blink"},
      {"node": "Glint.L", "target": "Blink"}
    ],
    "blinkRight": [
      {"node": "Eye.R", "target": "Blink"},
      {"node": "Glint.R", "target": "Blink"}
    ]
  },
  "motion": {"jumpHeight": 0.15, "tiltDegrees": 16}
}
```

- 左右はキャラクター自身から見た方向。同じ側の目と白い反射に同じ重みを与える。全対応先を解決できた側だけを有効化。対象欠落や同名ノードの重複は BINDING_MISSING を通知し、他の部位は動かす。
- 左だけ対応なら Wink が使える。DoubleBlink、EyesClosed、自動まばたきは両側必須。表情が使えない状態でも呼吸は続ける。
- jumpHeight は静止時の全高比で 0〜0.3、tiltDegrees は 0〜30 度。既定値は上例。設定ファイルは動作コードを含まない。
- GLB 2.0 の単一内蔵バッファ、既定シーン、複数の三角形メッシュ、ノード階層、POSITION、NORMAL、任意の COLOR_0、材質の基本色、POSITION のモーフ差分を対象とする。モーフ名は mesh.extras.targetNames から解決する。
- Y 上、正面 +Z、カメラは +Z 側。静止時の境界箱の中心を回転基準とし、全高を 1 に正規化。正投影でジャンプの余白を取る。ノードの元の姿勢は保存する。
- テクスチャ、スキン、外部リソース、圧縮メッシュ、必須の未対応拡張は UNSUPPORTED_MODEL とする。任意の KHR_materials_specular は無視し標準の光沢を使う。既存猫の Blink クリップは読み飛ばし、モーフを直接制御する。

## 5. 実装の境界

| 部分 | 責務 |
|---|---|
| TypeScript SDK | URL 取得、型と値の検証、Canvas と DPI の監視、可視性、requestAnimationFrame、通知 |
| Emscripten | インスタンス生成、バイト列の受け渡し、WebGL2 への接続。GLB 転送用メモリは成功・失敗ともに解放 |
| C++ Controller | 状態、乱数、次回の仕草、レイヤー、割り込み、終了通知 |
| C++ Animator | 経過時間から部位別の値を計算し、共通姿勢を合成。フレーム間でモデルの頂点配列を JS に返さない |
| cgltf・GLM | GLB の検査と解析、ノード行列、補間。GPU 転送前に参照範囲と個数を検査 |
| WebGL2・GLSL ES 3.00 | 頂点シェーダーで形状差分を加算。頂点色と基本色を掛け、柔らかい主光・環境光・弱い縁取り光を適用 |

### 1 フレームの処理

SDK が時刻を渡す → C++ が停止理由と経過時間を確認 → 自動動作を選択 → レイヤーを合成 → Transform とモーフを適用 → 描画 → SDK がイベントを配信。コールバックからの追加命令は次の更新で処理する。

- 経過時間は秒。再開初回は 0、通常は最大 0.1 秒。停止中はリサイズなど必要時だけ再描画する。prefers-reduced-motion では自律移動と状態による移動を止め、明示再生は可能にする。
- 1 Canvas ごとに独立した Wasm インスタンスを持つ。共有するのはコンパイル済みモジュールまで。初版はメインスレッドで動作し、SharedArrayBuffer を要求しない。
- ResizeObserver で表示サイズを追従し、描画倍率は最大 2。サイズが 0 の間は描画を見送る。コンテキスト喪失時は CPU 側に保持した GLB から復旧し、失敗時は CONTEXT_LOST を通知する。
- 初期化・交換の失敗は Promise の reject で返す。WebGL2 非対応、通信失敗、不正 GLB、不正設定はそれぞれ WEBGL_UNAVAILABLE、FETCH_FAILED、INVALID_MODEL、INVALID_CONFIG で区別する。

## 6. 移行と受け入れテスト

現在の player は C++ の sample が高さ・伸縮・傾き・閉眼率を計算し、JavaScript と Three.js が読み込み・再生・描画を担う。初版では動作曲線と猫の GLB を再利用し、左右の閉眼率を分離する。既存の試作品は比較用に残す。

| 段階 | 実装と合格条件 |
|---|---|
| 1　表示 | npm のパッケージを空の TypeScript アプリに導入。Three.js なしで猫の正面・側面に目と反射が表示され、背景が透過する |
| 2　動作 | 固定時計で 12 動作の開始・極値・終了を検査。ジャンプの頂点は設定高、着地後に変形が残らない。Wink 中は左目と左反射だけが変形する |
| 3　振る舞い | 全 11 状態を順に切り替える。Thinking → Wink → Ready の重なり、Ready の重複、同一部位の割り込み、終了通知の回数を検証 |
| 4　モデル交換 | 猫 → モーフのない球体 → 猫で 12 → 9 → 12 動作。球体で Wink は unsupported。交換失敗時は直前のモデルを操作可能 |
| 5　安定性 | pause と非表示を重ねてから復帰。停止時間の早送りなし。2 体の状態が独立。破棄後に描画やイベントが残らない |
| 6　配布 | ESM、型定義、Emscripten の JS、Wasm、サンプル、依存ライセンスを同梱。Chrome・Safari・Firefox・Edge と iOS Safari・Android Chrome の検証結果を記録 |

**性能の評価案**　高精細な猫は約 29 MB。配布用に 2〜5 万三角形、1〜3 MB の軽量モデルも作り、見た目と負荷を比較する。基準は 1 体、描画バッファ 512 × 512、30 秒。端末名・ブラウザ・初回表示時間・フレーム間隔の中央値と 95 パーセンタイル・20 回交換後のメモリを記録する。目標は PC 60 fps、モバイル 30 fps。数値は未測定で、対応端末の確定後に合格基準を定める。

## 7. 判断を保留する項目

初版の検証後、同じ動作を複数モデルで作り直す頻度を見て外部モーション定義を判断する。耳やしっぽを独立に動かす必要が出たらスキニングを追加する。フレーム処理の実測で UI の遅延が確認された場合に Worker を検討する。

## 付録 A　TypeScript 型定義案

```ts
export type Activity = 'None' | 'Working' | 'Searching' | 'Creating' | 'Payment' | 'Thinking' | 'NeedsInput' | 'Ready' | 'Paused' | 'Error' | 'Throttled'
export type Motion = 'Breathe' | 'Float' | 'DoubleBlink' | 'EyesClosed' | 'Wink' | 'LookAround' | 'CuriousTilt' | 'SlowNod' | 'LittleHop' | 'SquishAndStretch' | 'LittleShiver' | 'TurnToProfile'
export type Expression = 'blinkLeft' | 'blinkRight'
export type Binding = { node: string; target: string }
export interface CharacterConfig {
  version: 1
  expressions?: Partial<Record<Expression, Binding[]>>
  motion?: { jumpHeight?: number; tiltDegrees?: number }
}
export type Model = string | ArrayBuffer
export type Config = string | CharacterConfig
export interface Options {
  canvas: HTMLCanvasElement
  model: Model
  config?: Config
  autoPlay?: boolean
  fps?: 30 | 60
}
export type Result = 'started' | 'unsupported' | 'blocked'
export type RuntimeEvent =
  | { type: 'start'; motion: Motion }
  | { type: 'end'; motion: Motion; reason: 'finished' | 'cancelled' }
  | { type: 'error'; code: string; message: string }
export declare class Character {
  private constructor()
  static create(options: Options): Promise<Character>
  loadModel(model: Model, config?: Config): Promise<void>
  setActivity(activity: Activity): void
  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result
  setExpression(key: Expression, weight: number | null): boolean
  getAnimations(): Motion[]
  getExpressions(): Expression[]
  on(listener: (event: RuntimeEvent) => void): () => void
  pause(): void
  resume(): void
  stop(): void
  destroy(): void
}

```

## 付録 B　CSV 全 66 件の対応

動作 55 件のうち初版 12 件、次期候補 28 件、仕様未確認 15 件。活動状態 11 件は初版で全件を扱う。説明列は提供 CSV の記述を保持した。

|区分|名称|説明|計画|制御|
|---|---|---|---|---|
|待機|Breathe|呼吸する|実装対象|基本|
|待機|Float|浮遊する|実装対象|基本|
|待機|LookAround|周囲を見回す|実装対象|身体|
|待機|DoubleBlink|2回瞬きする|実装対象|表情|
|待機|EyesClosed|目を閉じる|実装対象|表情|
|待機|RockToRest|揺れて落ち着く|次期候補|—|
|視線・関心|Peek|覗く|次期候補|—|
|視線・関心|CuriousTilt|興味深そうに首を傾ける|実装対象|身体|
|視線・関心|LeanCloser|身を乗り出す|次期候補|—|
|視線・関心|ComeCloser|近づく|次期候補|—|
|視線・関心|WatchOverhead|上方を見る|次期候補|—|
|視線・関心|ReadBelow|下方を読む|次期候補|—|
|表情|Wink|ウインクする|実装対象|表情|
|表情|EyeSmile|目で笑う|次期候補|—|
|表情|Squint|目を細める|次期候補|—|
|表情|RaiseABrow|眉を上げる|次期候補|—|
|表情|SlowToOpen|ゆっくり目を開くと推測|次期候補|—|
|表情|OneEyeAtATime|片目ずつ動かすと推測|次期候補|—|
|反応|DoubleTake|二度見する|次期候補|—|
|反応|SlowNod|ゆっくり頷く|実装対象|身体|
|反応|LookUpAndNod|見上げて頷く|次期候補|—|
|反応|ChinDip|顎を引く|次期候補|—|
|反応|LittleShiver|小さく震える|実装対象|身体|
|挨拶|Wave|手を振るような挨拶|次期候補|—|
|挨拶|TakeABow|お辞儀する|次期候補|—|
|身体|LittleHop|小さく跳ねる|実装対象|身体|
|身体|PerkLittleHop|活気よく小さく跳ねる|次期候補|—|
|身体|SquishAndStretch|潰れて伸びる|実装対象|身体|
|身体|Shimmy|身体を小刻みに揺らす|次期候補|—|
|身体|TurnToProfile|横を向く|実装対象|身体|
|身体|Backflip|後方宙返りする|次期候補|—|
|身体|Pirouette|くるりと回転する|次期候補|—|
|身体|BarrelRoll|横方向にロールする|次期候補|—|
|身体|DriftUp|上方へ漂う|次期候補|—|
|作業|KeyPress|キーを押すしぐさ|次期候補|—|
|作業|LeanInToRead|身を乗り出して読む|次期候補|—|
|作業|MeetingListen|会議を聞く|次期候補|—|
|思考|ThinkingInspecting|精査する|次期候補|—|
|思考|ThinkingConsideringTwoOptions|2つの選択肢を検討する|次期候補|—|
|思考|ThinkingDisagreeing|異論・疑念を示す|次期候補|—|
|詳細不明|TraceATriangle|具体的な動作は未確認|仕様未確認|—|
|詳細不明|LowSweep|具体的な動作は未確認|仕様未確認|—|
|詳細不明|BankAtTheEdge|具体的な動作は未確認|仕様未確認|—|
|詳細不明|Unfold|具体的な動作は未確認|仕様未確認|—|
|詳細不明|BlossieLookAround|具体的な動作は未確認|仕様未確認|—|
|詳細不明|StudyFindTheMiddle|具体的な動作は未確認|仕様未確認|—|
|詳細不明|StudyFactorDown|具体的な動作は未確認|仕様未確認|—|
|詳細不明|StudyOddOneLeft|具体的な動作は未確認|仕様未確認|—|
|詳細不明|WorkCountThrough|具体的な動作は未確認|仕様未確認|—|
|詳細不明|WorkProofTwoColumns|具体的な動作は未確認|仕様未確認|—|
|詳細不明|WorkWorkTheEraser|具体的な動作は未確認|仕様未確認|—|
|詳細不明|WorkUnderline|具体的な動作は未確認|仕様未確認|—|
|詳細不明|PulseTwoTicksAndAHold|具体的な動作は未確認|仕様未確認|—|
|詳細不明|BusyTwoLaneDash|具体的な動作は未確認|仕様未確認|—|
|詳細不明|BusyAugerWalk|具体的な動作は未確認|仕様未確認|—|
|活動状態|None|活動指定なし|状態|setActivity|
|活動状態|Working|作業中|状態|setActivity|
|活動状態|Searching|検索中|状態|setActivity|
|活動状態|Creating|作成中|状態|setActivity|
|活動状態|Payment|支払い関連|状態|setActivity|
|活動状態|Thinking|思考中|状態|setActivity|
|活動状態|NeedsInput|入力待ち|状態|setActivity|
|活動状態|Ready|準備完了|状態|setActivity|
|活動状態|Paused|一時停止|状態|setActivity|
|活動状態|Error|エラー|状態|setActivity|
|活動状態|Throttled|処理制限中と推測|状態|setActivity|
