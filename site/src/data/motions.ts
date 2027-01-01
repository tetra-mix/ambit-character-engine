import type { Motion } from 'ambit-character'

/** [name, what it looks like, seconds, what it moves]. `npm test` compares all but the second with the runtime. */
export const MOTION_GROUPS: { title: string; motions: [Motion, string, number, string][] }[] = [
  { title: 'ずっと続く', motions: [
    ['Breathe', '呼吸する', 0, '体'], ['Float', 'ゆっくり浮き沈みする', 0, '体'],
  ] },
  { title: '待つ', motions: [
    ['LookAround', '周りを見回す', 2.4, '体'], ['BlossieLookAround', '少し上を向いて見回し、途中で止まる', 2.6, '体'],
    ['RockToRest', '左右に揺れて落ち着く', 2.4, '体'], ['DoubleBlink', '2 回まばたきする', 0.58, '目'], ['EyesClosed', '目を閉じる', 1.1, '目'],
  ] },
  { title: '目で追う、近づく', motions: [
    ['Peek', 'のぞき込む', 1.6, '体'], ['CuriousTilt', '首を傾ける', 1.4, '体'], ['LeanCloser', '身を乗り出す', 1.8, '体'], ['ComeCloser', '近づく', 2, '体'],
    ['WatchOverhead', '上を見る', 2, '体'], ['ReadBelow', '下を読む', 2.6, '体'], ['TurnToProfile', '横を向く', 2, '体'],
  ] },
  { title: '表情で見せる', motions: [
    ['Wink', 'ウインクする', 0.55, '目'], ['EyeSmile', '目で笑う', 1.4, '体・目'], ['Squint', '目を細める', 1.4, '目'], ['RaiseABrow', '片方の眉を上げる', 1.2, '眉'],
    ['SlowToOpen', 'ゆっくり目を開く', 1.6, '目'], ['OneEyeAtATime', '片目ずつ閉じる', 0.9, '目'],
  ] },
  { title: '返事をする、あいさつする', motions: [
    ['SlowNod', 'ゆっくりうなずく', 1.3, '体'], ['LookUpAndNod', '見上げてからうなずく', 1.8, '体'], ['ChinDip', 'あごを引く', 0.7, '体'], ['DoubleTake', '二度見する', 1.6, '体'],
    ['LittleShiver', '小さく震える', 0.45, '体'], ['Wave', '体を揺らしてあいさつする', 1.8, '体'], ['TakeABow', 'おじぎする', 2, '体'],
  ] },
  { title: '体を動かす', motions: [
    ['LittleHop', '小さく跳ねる', 0.86, '体'], ['PerkLittleHop', '元気よく跳ねる', 1.1, '体'], ['SquishAndStretch', 'つぶれて伸びる', 0.75, '体'], ['Unfold', '縮んでから大きく伸びる', 1.5, '体'],
    ['Shimmy', '小刻みに揺れる', 1.2, '体'], ['DriftUp', 'ふわりと浮き上がる', 2.4, '体'], ['Pirouette', 'くるりと回る', 1.4, '体'], ['Backflip', '後ろに宙返りする', 1.5, '体'],
    ['BarrelRoll', '横に 1 回転する', 1.4, '体'], ['TraceATriangle', '三角形を描くように動く', 2.4, '体'], ['LowSweep', '前かがみで横に動く', 1.8, '体'], ['BankAtTheEdge', '端に寄って傾く', 1.6, '体'],
  ] },
  { title: '考える', motions: [
    ['ThinkingInspecting', 'じっくり調べる', 2.2, '体・目'], ['ThinkingConsideringTwoOptions', '2 つを見比べる', 2.8, '体'], ['ThinkingDisagreeing', '納得がいかない様子を見せる', 1.2, '体・目'],
    ['StudyFindTheMiddle', '左右を見てから真ん中を見る', 2.4, '体'], ['StudyFactorDown', '3 段階に下を向く', 2.1, '体'], ['StudyOddOneLeft', '横を向いて片目を細める', 1.8, '体・目'],
  ] },
  { title: '作業する', motions: [
    ['KeyPress', 'キーを押すように動く', 1.2, '体'], ['LeanInToRead', '身を乗り出して読む', 2.4, '体'], ['MeetingListen', '話を聞く', 3, '体'], ['WorkCountThrough', '4 回うなずいて数える', 2, '体'],
    ['WorkProofTwoColumns', '左右の列を交互に見る', 2.8, '体'], ['WorkWorkTheEraser', '消しゴムをかけるように動く', 1.6, '体'], ['WorkUnderline', '線を引くように横へ動く', 1.6, '体'],
    ['PulseTwoTicksAndAHold', '2 回ふくらんで、そのまま保つ', 1.6, '体'], ['BusyTwoLaneDash', '左右に走る', 2, '体'], ['BusyAugerWalk', '回りながら左右に動く', 2.4, '体'],
  ] },
]
