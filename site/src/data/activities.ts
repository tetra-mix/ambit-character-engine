import type { Activity, AnimationName, Posture } from 'ambit-character'

/** `npm test` compares everything but `means` with the runtime. */
export const ACTIVITIES: { name: Activity; means: string; posture: Posture; enter?: AnimationName; idle: AnimationName[]; seconds: [number, number] }[] = [
  { name: 'None', means: '何もしていない', posture: 'neutral', idle: ['LookAround', 'RockToRest', 'DoubleBlink', 'EyeSmile'], seconds: [8, 14] },
  { name: 'Working', means: '作業中', posture: 'neutral', enter: 'KeyPress', idle: ['KeyPress', 'LeanInToRead', 'SlowNod', 'ChinDip'], seconds: [4, 8] },
  { name: 'Searching', means: '検索中', posture: 'neutral', enter: 'LookAround', idle: ['LookAround', 'Peek', 'ReadBelow'], seconds: [2, 4] },
  { name: 'Creating', means: '作成中', posture: 'neutral', enter: 'SquishAndStretch', idle: ['Shimmy', 'PerkLittleHop', 'CuriousTilt', 'DriftUp'], seconds: [3, 6] },
  { name: 'Payment', means: '支払いの手続き中', posture: 'bowed', enter: 'TakeABow', idle: ['MeetingListen', 'DoubleBlink'], seconds: [6, 10] },
  { name: 'Thinking', means: '考え中', posture: 'neutral', enter: 'CuriousTilt', idle: ['ThinkingConsideringTwoOptions', 'WatchOverhead', 'ThinkingInspecting', 'LookUpAndNod'], seconds: [3, 6] },
  { name: 'NeedsInput', means: '返事を待っている', posture: 'attentive', enter: 'ComeCloser', idle: ['LeanCloser', 'DoubleTake', 'CuriousTilt', 'DoubleBlink'], seconds: [4, 7] },
  { name: 'Ready', means: '終わった、準備ができた', posture: 'neutral', enter: 'LittleHop', idle: ['EyeSmile', 'SquishAndStretch'], seconds: [6, 10] },
  { name: 'Paused', means: '一時停止', posture: 'drowsy', enter: 'SlowToOpen', idle: ['ChinDip', 'SlowToOpen'], seconds: [6, 10] },
  { name: 'Error', means: '失敗した', posture: 'neutral', enter: 'LittleShiver', idle: ['ThinkingDisagreeing', 'ChinDip'], seconds: [5, 8] },
  { name: 'Throttled', means: '制限がかかって遅い', posture: 'tired', enter: 'ChinDip', idle: ['RockToRest', 'Squint'], seconds: [6, 10] },
]
