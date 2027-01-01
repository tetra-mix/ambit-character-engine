---
title: 値の範囲と上限
description: 設定に書ける値の範囲と、数や大きさの上限です。
---

範囲の外の値を渡すとエラーになり、前の設定が残ります。

## 値の範囲

| 項目 | 範囲 | 既定 |
|---|---|---|
| `play` と仕草の `speed` | 0.25〜3 | 1 |
| `play` と仕草の `intensity` | 0〜1 | 1 |
| `setExpression` の強さ | 0〜1 | |
| `idle.interval` | 0〜600,000 ミリ秒 | |
| `idle` の動作の `weight` | 0 より大きく 1,000 以下 | 1 |
| `profile.animationSpeed` | 0.5〜2 | 1 |
| `profile.animationIntensity` | 0〜1.5 | 1 |
| `profile.idleFrequency`・`blinkFrequency` | 0.25〜4 | 1 |
| `dynamics.frequency` | 0.5〜20 | 5 |
| `dynamics.dampingRatio` | 0.1〜2 | 0.7 |
| `dynamics.maxOffset` | 0〜0.2（モデルの高さに対する比） | 0.03 |
| `dynamics.maxAngle` | 0〜45 度 | 8 |
| Material の `opacity` | 0〜1 | |

色は `#RRGGBB` か `#RGB` で書きます。

## 数と大きさの上限

| 項目 | 上限 |
|---|---|
| キャラクターの GLB | 256 MiB |
| 小物とパーツの GLB | それぞれ 64 MiB |
| `character.json` などの JSON | 1 MiB |
| `onEnter`・`onExit` と反応の動作 | 8 個 |
| `idle` の動作 | 32 個 |
| 1 つの状態で付ける小物 | 16 スロット |
| 1 つの小物で色を変える Material | 16 個 |
| 自分で名付けた表情 | 28 個 |
| 1 つのノードに結び付けるモーフターゲット | 4 つ |
| カタログのパーツ | 1,024 個 |

画面の画素が細かいときも、描く細かさは CSS の大きさの 2 倍までです。1 回に進む時間は最大 0.1 秒で、止まっていた時間を後から取り戻すことはありません。
