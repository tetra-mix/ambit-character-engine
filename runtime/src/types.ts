export const ACTIVITIES = [
  'None', 'Working', 'Searching', 'Creating', 'Payment', 'Thinking', 'NeedsInput', 'Ready', 'Paused', 'Error', 'Throttled',
] as const
export const MOTIONS = [
  'Breathe', 'Float', 'DoubleBlink', 'EyesClosed', 'Wink', 'LookAround', 'CuriousTilt', 'SlowNod', 'LittleHop',
  'SquishAndStretch', 'LittleShiver', 'TurnToProfile',
  'RockToRest', 'Peek', 'LeanCloser', 'ComeCloser', 'WatchOverhead', 'ReadBelow', 'EyeSmile', 'Squint', 'SlowToOpen',
  'OneEyeAtATime', 'DoubleTake', 'LookUpAndNod', 'ChinDip', 'TakeABow', 'PerkLittleHop', 'Shimmy', 'Pirouette', 'DriftUp',
  'KeyPress', 'LeanInToRead', 'MeetingListen', 'ThinkingInspecting', 'ThinkingConsideringTwoOptions', 'ThinkingDisagreeing',
] as const
export const EXPRESSIONS = ['blinkLeft', 'blinkRight'] as const

export type Activity = (typeof ACTIVITIES)[number]
export type Motion = (typeof MOTIONS)[number]
export type Expression = (typeof EXPRESSIONS)[number]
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
export type ErrorCode =
  | 'WEBGL_UNAVAILABLE' | 'FETCH_FAILED' | 'INVALID_MODEL' | 'UNSUPPORTED_MODEL' | 'INVALID_CONFIG' | 'CONTEXT_LOST'
export type WarningCode = 'BINDING_MISSING'
export type RuntimeEvent =
  | { type: 'start'; motion: Motion }
  | { type: 'end'; motion: Motion; reason: 'finished' | 'cancelled' }
  | { type: 'warning'; code: WarningCode; message: string }
  | { type: 'error'; code: ErrorCode; message: string }

export class CharacterError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'CharacterError'
    this.code = code
  }
}
