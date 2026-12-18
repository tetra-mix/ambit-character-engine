export type Activity = 'None' | 'Working' | 'Searching' | 'Creating' | 'Payment' | 'Thinking' | 'NeedsInput' | 'Ready' | 'Paused' | 'Error' | 'Throttled'
export type Motion = 'Breathe' | 'Float' | 'DoubleBlink' | 'EyesClosed' | 'Wink' | 'LookAround' | 'CuriousTilt' | 'SlowNod' | 'LittleHop' | 'SquishAndStretch' | 'LittleShiver' | 'TurnToProfile'
  | 'RockToRest'
  | 'Peek'
  | 'LeanCloser'
  | 'ComeCloser'
  | 'WatchOverhead'
  | 'ReadBelow'
  | 'EyeSmile'
  | 'Squint'
  | 'SlowToOpen'
  | 'OneEyeAtATime'
  | 'DoubleTake'
  | 'LookUpAndNod'
  | 'ChinDip'
  | 'TakeABow'
  | 'PerkLittleHop'
  | 'Shimmy'
  | 'Pirouette'
  | 'DriftUp'
  | 'KeyPress'
  | 'LeanInToRead'
  | 'MeetingListen'
  | 'ThinkingInspecting'
  | 'ThinkingConsideringTwoOptions'
  | 'ThinkingDisagreeing'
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
