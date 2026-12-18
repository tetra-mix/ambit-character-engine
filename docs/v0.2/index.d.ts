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
export type Vector3 = [number, number, number]
export type Quaternion = [number, number, number, number]
export interface AnchorDefinition { node?: string; position?: Vector3; rotation?: Quaternion }
export interface CharacterConfig {
  version: 1 | 2
  expressions?: Partial<Record<Expression, Binding[]>>
  motion?: { jumpHeight?: number; tiltDegrees?: number }
  anchors?: Record<string, AnchorDefinition>
}

export type AnimationName = Exclude<Motion, 'Breathe' | 'Float'>
export type Posture = 'neutral' | 'bowed' | 'attentive' | 'drowsy' | 'tired'
export interface AnimationAction { animation: AnimationName; speed?: number; intensity?: number }
export interface WeightedAnimationAction extends AnimationAction { weight?: number }
export interface AnimationGroup { mode: 'sequence' | 'parallel'; animations: AnimationAction[]; mirror?: boolean }
export interface IdleBehavior {
  selection: 'random' | 'sequence'
  interval: [number, number]
  animations: WeightedAnimationAction[]
  mirror?: 'none' | 'random' | 'alternate'
  avoidRepeat?: boolean
}
export interface BehaviorDefinition {
  posture?: Posture
  onEnter?: AnimationGroup
  idle?: IdleBehavior
  onExit?: AnimationGroup
  accessories?: Record<string, string | null>
}
export interface BehaviorController {
  override(activity: Activity, definition: BehaviorDefinition): void
  get(activity: Activity): BehaviorDefinition
  getDefault(activity: Activity): BehaviorDefinition
  reset(activity: Activity): void
  resetAll(): void
}

export type FollowMode = 'rigid' | 'deform'
export type AttachmentTransition = 'instant' | 'pop' | 'scale'
export interface Transform { position?: Vector3; rotation?: Quaternion; scale?: Vector3 }
export interface AccessoryAssetOptions {
  id: string
  model: string | ArrayBuffer
  anchor?: string
  slot?: string
  transform?: Transform
  followMode?: FollowMode
}
export type AttachmentSource = { model: string | ArrayBuffer; asset?: never } | { asset: string; model?: never }
export type AttachmentOptions = AttachmentSource & {
  id?: string
  anchor?: string
  slot?: string
  transform?: Transform
  followMode?: FollowMode
  visible?: boolean
  transition?: AttachmentTransition
}
export interface AttachmentInfo {
  id: string
  asset: string | null
  anchor: string
  slot: string | null
  transform: Required<Transform>
  followMode: FollowMode
  visible: boolean
  shown: boolean
}
export interface AccessoryController {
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
export type Model = string | ArrayBuffer
export type Config = string | CharacterConfig
export interface Options {
  canvas: HTMLCanvasElement
  model: Model
  config?: Config
  autoPlay?: boolean
  fps?: 30 | 60
  assets?: AccessoryAssetOptions[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
}
export type Result = 'started' | 'unsupported' | 'blocked'
export type ErrorCode =
  | 'WEBGL_UNAVAILABLE' | 'FETCH_FAILED' | 'INVALID_MODEL' | 'UNSUPPORTED_MODEL' | 'INVALID_CONFIG' | 'CONTEXT_LOST'
  | 'INVALID_BEHAVIOR' | 'INVALID_ATTACHMENT' | 'UNKNOWN_ASSET' | 'UNKNOWN_ANCHOR' | 'DUPLICATE_ID' | 'LIMIT_EXCEEDED'
export type WarningCode = 'BINDING_MISSING' | 'ANCHOR_MISSING'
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
  readonly behaviors: BehaviorController
  readonly accessories: AccessoryController
  static create(options: Options): Promise<Character>
  loadModel(model: Model, config?: Config): Promise<void>
  setActivity(activity: Activity): void
  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result
  setExpression(key: Expression, weight: number | null): boolean
  getAnimations(): Motion[]
  getExpressions(): Expression[]
  getAnchors(): string[]
  on(listener: (event: RuntimeEvent) => void): () => void
  pause(): void
  resume(): void
  stop(): void
  destroy(): void
}
