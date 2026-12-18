# Character Runtime 設計書

**v0.1　設計案（セルフレビュー反映版）　｜　Web・TypeScript 向け**

アプリが「考え中」と伝えると、キャラクターが少し首を傾け、間を置いて周囲を見回す。処理が終わると正面に戻り、軽く跳ねる。アプリ側は動作の順番や各フレームの角度を計算しない。

レビューで見つけた問題と直した箇所は [Review.md](Review.md) にまとめた。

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

パッケージ名は仮称。

```ts
import { Character } from "@character/runtime"

const canvas = document.querySelector<HTMLCanvasElement>("#assistant")!
const cat = await Character.create({
  canvas, model: "/cat.glb", config: "/cat.json"
})
cat.on(event => {
  if (event.type === "warning") console.warn(event.code, event.message)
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
- **初版の範囲**　CSV の全 11 状態を受け付け、12 動作を共用する。状態ごとの演技、時間、優先順位は調整可能な初期値。猫と、モーフを持たない簡単な別モデルで成立させる。
- **後続候補**　複合感情、視線追従、耳用ボーン、モデル内クリップ、外部モーション JSON。LLM、エディタ、アクセサリー、Worker、独自モデル形式は初版に含めない。
- **根拠**　動作と状態の一覧は [coverage.csv](coverage.csv)。動作の時間と形は §2 の数値を正とする。Orbit の内部構造や動作仕様は参照していない。この文書は独自実装の仕様とする。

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
Renderer    仮想ルートに姿勢、目のモーフに閉眼率を渡し、WebGL2 で描画
```

### 出どころとチャンネル

動作は 4 つの出どころから来て、4 つのチャンネルを占有する。

| 出どころ | 優先 | 中身 |
|---|---|---|
| 表情固定 | 4 | `setExpression` で固定した目。解除するまで続く |
| 明示再生 | 3 | `play` で始めた単発動作 |
| 活動状態 | 2 | 状態の入場動作と、継続中に間隔を空けて出す仕草 |
| 待機 | 1 | 自動まばたき |

| チャンネル | 動作 |
|---|---|
| 基本 | Breathe・Float。常に動き、占有の競合はない |
| 身体 | LookAround・CuriousTilt・SlowNod・LittleHop・SquishAndStretch・LittleShiver・TurnToProfile |
| 左目 | Wink・DoubleBlink・EyesClosed・自動まばたき |
| 右目 | DoubleBlink・EyesClosed・自動まばたき |

新しい動作は、使うチャンネルすべてについて次を満たすときだけ始まる。

1. そのチャンネルが表情固定されていない。
2. そのチャンネルが空いている、または今の動作の優先が新しい動作の優先以下。

始まるときは、使うチャンネルの今の動作をすべて取り消す（明示再生なら cancelled を通知）。モデルが動かせない動作（目のないモデルの DoubleBlink など）は、どの出どころでも始めない。始まらないとき、明示再生は blocked を返し、活動状態の入場動作は省略し、継続中の仕草と自動まばたきはその時点から新しい間隔を引き直す。どの出どころも要求をためない。

### 状態の対応表

継続中の間隔は、入場動作の終了（入場動作がなければ入場の時刻）または前の仕草の終了から数え、範囲内の一様乱数で決める。候補が複数あれば先頭から順に交互に選ぶ。状態を変えるまで継続し、入場動作は繰り返さない。

| Activity | 入った直後 | 継続中 |
|---|---|---|
| None | 中立へ戻る | 8〜14 秒ごとに LookAround |
| Working | SlowNod | 5〜9 秒ごとに CuriousTilt |
| Searching | LookAround | 2〜4 秒ごとに LookAround。毎回左右を反転し、入場が左回りなので最初の継続は右回り |
| Creating | CuriousTilt | 4〜8 秒ごとに SlowNod と CuriousTilt |
| Payment | 中立へ戻る | 基本動作のみ。決済の成否は表現しない |
| Thinking | CuriousTilt | 3〜6 秒ごとに LookAround と CuriousTilt |
| NeedsInput | 中立へ戻る | 6〜10 秒ごとに DoubleBlink |
| Ready | LittleHop | 基本動作のみ |
| Paused | その姿勢で静止 | 時計を止め、状態変更を待つ |
| Error | LittleShiver | 中立で待機。震えは繰り返さない |
| Throttled | 浮遊を止める | 呼吸の周期を 1.5 倍にする |

「中立へ戻る」は、活動状態から出た身体の動作を取り消し、120 ms で中立に戻すこと。明示再生には触れない。

状態を変えると、旧状態の予約と、旧状態が出した身体と目の動作を取り消す。同じ状態の再指定は無視する。アプリは処理結果を文字やアクセシブルな UI でも通知する。キャラクターの仕草だけで成功、失敗、確認要求を伝えない。

### 初版の動作カタログ

値はすべて intensity と speed が 1 のとき。intensity は振幅（目は閉じる深さ）に掛け、speed は時間を割る。キーフレームの間は smoothstep で補間する。角度の向きは次のとおり。

- yaw は +Y 軸まわりで、正がキャラクター自身の左を向く向き。
- pitch は +X 軸まわりで、正がうつむく向き。
- roll は +Z 軸まわりで、正がカメラから見て反時計回り。

| 動作 | チャンネル | 時間 | 形 |
|---|---|---|---|
| Breathe | 基本 | 周期 3.6 秒 | 縦倍率 1 + 0.017 × (1 − cos 2πφ) / 2 |
| Float | 基本 | 周期 4.8 秒 | 高さ 0.015 × sin 2πφ（全高比） |
| DoubleBlink | 両目 | 0.58 秒 | 0.29 秒の閉じて開く山を 2 回 |
| EyesClosed | 両目 | 1.1 秒 | 0.15 秒で閉じ、0.7 秒保持、0.25 秒で開く |
| Wink | 左目 | 0.55 秒 | 閉じて開く山を 1 回 |
| LookAround | 身体 | 2.4 秒 | yaw 0 → +22°（0.5 秒）→ 保持（0.9 秒まで）→ −22°（1.5 秒）→ 保持（1.9 秒まで）→ 0。反転時は符号を逆にする |
| CuriousTilt | 身体 | 1.4 秒 | roll 0 → tiltDegrees（0.4 秒）→ 保持（0.9 秒まで）→ 0 |
| SlowNod | 身体 | 1.3 秒 | pitch 0 → 12°（0.45 秒）→ 保持（0.75 秒まで）→ 0 |
| LittleHop | 身体 | 0.86 秒 | 縦倍率 1 → 0.9（0.18 秒）→ 1.06（0.24 秒）。0.24〜0.66 秒は高さ 4h·u(1−u) の放物線で縦倍率は 1 へ戻る。0.76 秒で縦倍率 0.92、0.86 秒で 1。h は jumpHeight |
| SquishAndStretch | 身体 | 0.75 秒 | 縦倍率 1 → 0.85（0.25 秒）→ 1.1（0.5 秒）→ 1 |
| LittleShiver | 身体 | 0.45 秒 | 横移動 0.02 × sin(2π·8t) と roll −3° × sin(2π·8t)。どちらも (1 − t/0.45)² で減衰 |
| TurnToProfile | 身体 | 2 秒 | yaw 0 → 90°（0.6 秒）→ 保持（1.4 秒まで）→ 0 |

閉じて開く山は、u を 0〜1 に正規化した時間として smoothstep(1 − |2u − 1|)。自動まばたきは 3〜7 秒間隔、0.25 秒の山を両目に使う。

基本動作は位相 φ を毎フレーム経過時間 ÷ 周期だけ進める。周期を変えても姿勢は跳ばない。呼吸と浮遊の振幅（play の intensity を含む）は 0.5 秒かけて目標に寄せる。Throttled では浮遊の振幅を 0、呼吸の周期を 1.5 倍にする。

### 割り込みと合成

1. チャンネルの動作が途中で取り消されたら、その時点の値から次の値（新しい動作、なければ中立）へ、身体は 120 ms、目は 40 ms で smoothstep で移る。
2. 移動は加算、伸縮は乗算、回転は yaw・pitch・roll から作った四元数を Ry·Rx·Rz の順で掛ける。補間は四元数の最短経路を使う。毎フレーム基準姿勢から計算し、変形を累積させない。
3. 左右の閉眼率は別々に解決する。表情固定した側は固定値をそのまま使う。
4. 進行中の明示再生は状態変更で止めない。活動状態 Paused では時計ごと止まり、解除後に続きから動く。

**例**　Thinking 中に Wink を再生すると、首の傾き（身体）は続き、左目だけが閉じる。Wink 中に Ready になれば、首かしげ（活動状態）を取り消してジャンプへ移り、左目は予定どおり開く。Ready が連続通知されても再度跳ねない。SlowNod を play した直後に Ready になると、身体が明示再生に使われているのでジャンプは省略する。

## 3. TypeScript 公開契約

同梱の `index.d.ts` を型定義とする。内部の Wasm ポインタや描画 API は公開しない。

| 操作 | 規約 |
|---|---|
| create | GLB と任意の設定を取得し、GPU 転送と初回描画の後に解決。既定は自動再生、60 fps 上限、透明背景、None |
| play | speed は 0.25〜3、intensity は 0〜1、既定は両方 1。開始時は started、チャンネルやモーフが足りなければ unsupported、停止中・活動状態 Paused・§2 の開始条件を満たさないときは blocked。基本動作を指定すると、速度と強度を更新して started を返す |
| setActivity | 未知の名前は TypeError。停止中も即座に反映し、時計が進み始めたときから入場動作を始める |
| setExpression | 0 は開眼、1 は閉眼。null で固定を解除。対応しないモデルは false。固定した側を使う目の動作は取り消す |
| getAnimations / getExpressions | 今のモデルで再生できる動作と表情を返す。順序に意味はない |
| pause / resume | SDK の停止理由を立てる・下ろす。停止理由は SDK（pause・stop・autoPlay: false）、タブ非表示、描画コンテキスト喪失の 3 つで独立。すべて下りるまで時間を進めない |
| stop | 予約・再生・固定表情と、play で変えた基本動作の速度・強度を解除し、活動状態を None にして中立姿勢を描画し、SDK の停止理由を立てる。resume で待機を再開 |
| loadModel | 新モデルの準備完了まで旧モデルを維持。成功時に動作と固定表情（基本動作の速度・強度を含む）を解除し、活動状態と停止理由を保持。入場動作は再発火しない。重なったときは最後の要求だけを採用し、古い要求は AbortError で reject |
| on | 明示再生の開始・終了、警告、非同期エラーを通知し、購読解除関数を返す。基本動作は通知しない。開始 1 回に終了は必ず 1 回。割り込み・交換・停止・破棄は cancelled |
| destroy | 予約・通信を取り消し、cancelled を配信してから監視・イベント・GPU・Wasm 資源を解放。何度呼んでも安全。以降の他の操作は InvalidStateError |

**例外**　有限でない数値・範囲外の値は RangeError、未知の名前は TypeError。どちらも今の姿勢を変えない。create と loadModel の失敗は `CharacterError`（`code` を持つ Error）で reject し、code は WEBGL_UNAVAILABLE、FETCH_FAILED、INVALID_MODEL、UNSUPPORTED_MODEL、INVALID_CONFIG のいずれか。GPU への転送の失敗は WEBGL_UNAVAILABLE、ランタイムの Wasm を取得できないときは FETCH_FAILED。

**イベントの配信**　命令は呼んだ時点で処理し、そこで生まれたイベントは次の配信でまとめて送る。配信はフレームの更新が終わった後と、stop・loadModel の完了・destroy の直後に行う。リスナーの中から命令を呼んでもよい。その結果は次の配信で届く。同じ配信の中では cancelled の end を新しい start より先に送る。create と loadModel の途中で出た警告は、Promise の解決後の最初の配信で届く。

## 4. モデル作者との取り決め

**必須は全体の移動・回転・伸縮だけ。** GLB 単体でも 9 動作が使える。目のモーフを設定で割り当てたモデルに表情を追加する。猫固有のノード名は設定ファイルに閉じ込める。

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

### 設定

- 左右はキャラクター自身から見た方向で、左が +X。同じ側の目と白い反射に同じ重みを与える。対応先がすべて見つかった側だけを有効にする。ノードやモーフの欠落、同名ノードの重複、同じモーフを左右の両方に割り当てた場合（後の側）は BINDING_MISSING の警告を出し、他は動かす。
- 左だけ対応なら Wink が使える。DoubleBlink、EyesClosed、自動まばたきは両側必須。表情が使えない状態でも呼吸は続ける。
- jumpHeight は全高比で 0〜0.3、tiltDegrees は 0〜30 度。既定値は上例。範囲外、未知のキー、version が 1 でない設定は INVALID_CONFIG。設定ファイルは動作コードを含まない。

### 受け付ける GLB

- GLB 2.0、内蔵バッファ 1 つ、256 MB まで。256 MB の判定は Wasm へ渡す前に行う。scene が指定されていればそのシーン、なければ先頭のシーンを使う。
- プリミティブは三角形だけ。インデックスは 8・16・32 ビット、またはインデックスなし。
- POSITION と NORMAL は float の VEC3 で必須。COLOR_0 は任意で、float または正規化整数の VEC3・VEC4。他の属性は読み飛ばす。
- 材質は基本色の係数だけを使い、頂点色と掛ける。材質がテクスチャを参照する場合、スキン、疎アクセサ、外部リソース、extensionsRequired の拡張は UNSUPPORTED_MODEL。任意の拡張（猫の KHR_materials_specular など）は無視して標準の光沢を使う。
- モーフはモーフ名を mesh.extras.targetNames から解決する。設定で割り当てたモーフの POSITION と NORMAL の差分だけを GPU に送り、1 プリミティブ 4 個まで。割り当てないモーフは既定の重み（node.weights、なければ mesh.weights）で読み込み時に形状へ焼き込む。アニメーション（猫の Blink クリップなど）は読み飛ばし、モーフを直接制御する。
- 参照範囲と個数は cgltf の検査を通してから使う。壊れた GLB は INVALID_MODEL。

### 座標と枠

- Y 上、正面 +Z、カメラは +Z 側の正投影。ノード階層と元の姿勢はそのまま使い、ランタイムはその上の仮想ルートにだけ姿勢を掛ける。
- 静止時（モーフは既定値）の全頂点の境界箱から全高を 1 に正規化する。回転は境界箱の中心、伸縮は底面の中心を基準にする。縦倍率 s のとき横と奥行きは 1/√s にして体積を保つ。
- 枠は回転中心からの外接球の半径 r で決める。左右と下に 1.1r を取る。上は 1.1r と、底から全高の 1.12 倍（最大の伸びと呼吸）の高さの大きいほうに jumpHeight を足す。Canvas の縦横比に合わせて短い側を広げる。どの回転でもはみ出さず、動作中に枠は動かない。

## 5. 実装の境界

| 部分 | 責務 |
|---|---|
| TypeScript SDK | URL 取得、型と値の検証、設定の解析、Canvas と DPI の監視、可視性、reduced motion、requestAnimationFrame、イベント配信 |
| C++ core | 状態、乱数、予約、チャンネル、割り込み、動作曲線、Pose の合成、イベントの待ち行列。WebGL と Emscripten に依存せず、ネイティブでも単体テストする |
| C++ model | cgltf で GLB を検査・解析し、描画用の頂点配列、ノード行列、境界箱、モーフの割り当てを作る。ネイティブでも単体テストする |
| C++ renderer | WebGL2（GLSL ES 3.00）への転送と描画、コンテキスト復旧 |
| Emscripten 境界 | インスタンス生成、C 関数の公開、バイト列の受け渡し、WebGL2 コンテキストの接続 |

### 描画

- 頂点シェーダーで割り当てたモーフの POSITION と NORMAL の差分を足し、法線は逆転置行列で変換する。
- 色は線形値で計算する。頂点色と基本色を掛け、柔らかい主光・半球の環境光・弱い縁取り光・控えめな光沢を当て、最後に sRGB へ変換する。透明背景なので乗算済みアルファで出力する。
- アンチエイリアスは有効、裏面も描く。

### 1 フレームの処理

SDK が経過時間を渡す → C++ が停止理由を確認 → 予約した仕草と自動まばたきを始める → チャンネルを進めて Pose を合成 → 仮想ルートとモーフに適用 → 描画 → SDK がイベントを配信。

- 経過時間は秒。再開後の最初は 0、通常は最大 0.1 秒。fps が 30 のときは前回から 1/30 秒経つまで更新しない。
- 停止中は時間を進めない。リサイズ、setExpression、stop の後だけ 1 回描画する。
- prefers-reduced-motion では、浮遊と活動状態の身体動作を止める。呼吸、まばたき、明示再生は続ける。設定の変更にも追従する。
- 1 Canvas ごとに独立した Wasm インスタンスを持つ。共有するのはコンパイル済みモジュールまで。初版はメインスレッドで動作し、SharedArrayBuffer を要求しない。
- ResizeObserver で表示サイズを追従し、描画倍率は最大 2。サイズが 0 の間は描画しない。
- GLB のバイト列は Wasm 側にコピーし、成功したモデルの分は交換または破棄まで保持する。コンテキストを失ったら停止理由を立て、復旧したらそのバイト列から GPU 資源を作り直す。作り直しに失敗したら CONTEXT_LOST を通知する。読み込みに失敗した分と交換で外れた分はすぐに解放する。

## 6. 受け入れテスト

| 段階 | 実装と合格条件 |
|---|---|
| 1　表示 | npm のパッケージを空の TypeScript アプリに導入。Three.js なしで猫の正面・側面に目と反射が表示され、背景が透過する |
| 2　動作 | 固定時計で 12 動作の開始・極値・終了を検査。ジャンプの頂点は設定高、着地後に変形が残らない。Wink 中は左目と左反射だけが変形する |
| 3　振る舞い | 全 11 状態を順に切り替える。Thinking → Wink → Ready の重なり、Ready の重複、同一チャンネルの割り込み、終了通知の回数、Throttled 切り替えで姿勢が跳ばないことを検査 |
| 4　モデル交換 | 猫 → モーフのない球体 → 猫で 12 → 9 → 12 動作。球体で Wink は unsupported。交換失敗時は直前のモデルを操作可能 |
| 5　安定性 | pause と非表示を重ねてから復帰。停止時間の早送りなし。2 体の状態が独立。破棄後に描画やイベントが残らない |
| 6　配布 | ESM、型定義、Wasm、サンプル、依存ライセンスを同梱。Chrome・Safari・Firefox・Edge と iOS Safari・Android Chrome の検証結果を記録 |

段階 2 と 3 は C++ のネイティブ単体テストで、時計と乱数の種を固定して行う。段階 1・4・5 はヘッドレス Chrome で実際のパッケージを読み込み、画素とイベントを検査する。

**性能の評価案**　高精細な猫は約 29 MB、約 95 万三角形。配布用に 2〜5 万三角形、1〜3 MB の軽量モデルも作り、見た目と負荷を比較する。基準は 1 体、描画バッファ 512 × 512、30 秒。端末名・ブラウザ・初回表示時間・フレーム間隔の中央値と 95 パーセンタイル・20 回交換後のメモリを記録する。目標は PC 60 fps、モバイル 30 fps。合格基準は対応端末を決めてから定める。

## 7. 判断を保留する項目

初版の検証後、同じ動作を複数モデルで作り直す頻度を見て外部モーション定義を判断する。耳やしっぽを独立に動かす必要が出たらスキニングを追加する。フレーム処理の実測で UI の遅延が確認された場合に Worker を検討する。

## 付録 A　TypeScript 型定義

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
export type ErrorCode = 'WEBGL_UNAVAILABLE' | 'FETCH_FAILED' | 'INVALID_MODEL' | 'UNSUPPORTED_MODEL' | 'INVALID_CONFIG' | 'CONTEXT_LOST'
export type WarningCode = 'BINDING_MISSING'
export declare class CharacterError extends Error {
  readonly code: ErrorCode
}
export type RuntimeEvent =
  | { type: 'start'; motion: Motion }
  | { type: 'end'; motion: Motion; reason: 'finished' | 'cancelled' }
  | { type: 'warning'; code: WarningCode; message: string }
  | { type: 'error'; code: ErrorCode; message: string }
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
