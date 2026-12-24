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
  | 'RaiseABrow' | 'Wave' | 'Backflip' | 'BarrelRoll' | 'TraceATriangle' | 'LowSweep' | 'BankAtTheEdge' | 'Unfold'
  | 'BlossieLookAround' | 'StudyFindTheMiddle' | 'StudyFactorDown' | 'StudyOddOneLeft' | 'WorkCountThrough'
  | 'WorkProofTwoColumns' | 'WorkWorkTheEraser' | 'WorkUnderline' | 'PulseTwoTicksAndAHold' | 'BusyTwoLaneDash'
  | 'BusyAugerWalk'
export type Expression = 'blinkLeft' | 'blinkRight' | 'browLeft' | 'browRight'
export type Channel = 'body' | 'eyeLeft' | 'eyeRight' | 'browLeft' | 'browRight'
export interface MotionInfo {
  motion: Motion
  duration: number
  channels: Channel[]
  requires: Channel[]
  supported: boolean
}
export interface CharacterProfile {
  animationSpeed?: number
  animationIntensity?: number
  idleFrequency?: number
  blinkFrequency?: number
}
export type Binding = { node: string; target: string }
export type Vector3 = [number, number, number]
export type Quaternion = [number, number, number, number]
export interface AnchorDefinition { node?: string; position?: Vector3; rotation?: Quaternion }
export interface CharacterConfig {
  version: 1 | 2 | 3 | 4
  expressions?: Partial<Record<Expression, Binding[]>>
  motion?: { jumpHeight?: number; tiltDegrees?: number }
  anchors?: Record<string, AnchorDefinition>
  profile?: CharacterProfile
  measurements?: Record<string, number>
  accessoryOverrides?: Record<string, Transform>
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
  accessories?: Record<string, BehaviorAccessory>
}
export type BehaviorAccessory = string | AccessoryEquipOptions | null
export interface BehaviorPatch {
  posture?: Posture
  onEnter?: AnimationGroup | null
  idle?: IdleBehavior | null
  onExit?: AnimationGroup | null
  accessories?: Record<string, BehaviorAccessory>
}
export interface BehaviorController {
  override(activity: Activity, definition: BehaviorDefinition): void
  patch(activity: Activity, patch: BehaviorPatch): void
  get(activity: Activity): BehaviorDefinition
  getDefault(activity: Activity): BehaviorDefinition
  reset(activity: Activity): void
  resetAll(): void
}

export type Interaction = 'click' | 'doubleClick' | 'pointerEnter' | 'pointerLeave' | 'longPress' | 'dragStart' | 'dragEnd'
export interface InteractionConfig {
  enabled?: boolean
  actions?: Partial<Record<Interaction, AnimationGroup | null>>
  followPointer?: boolean
  drag?: boolean
}
export interface InteractionSettings {
  enabled: boolean
  actions: Record<Interaction, AnimationGroup | null>
  followPointer: boolean
  drag: boolean
}
export interface InteractionController {
  configure(config: InteractionConfig): void
  get(): InteractionSettings
  reset(): void
}

export interface CharacterPackageManifest {
  packageVersion: 1
  kind: 'character'
  id: string
  name?: string
  model: string
  config?: CharacterConfig | string
  license?: string
  licenseFile?: string
  thumbnail?: string
}
export interface AccessoryPackageManifest {
  packageVersion: 1 | 2
  kind: 'accessory'
  id: string
  name?: string
  model: string
  anchor?: string
  slot?: string
  followMode?: FollowMode
  transform?: Transform
  fit?: AccessoryFit
  dynamics?: AttachmentDynamics
  license?: string
  licenseFile?: string
  thumbnail?: string
}

export type FollowMode = 'rigid' | 'deform'
export type AttachmentTransition = 'instant' | 'pop' | 'scale'
export interface Transform { position?: Vector3; rotation?: Quaternion; scale?: Vector3 }
export interface AccessoryFit {
  measurement: string
  reference: number
  referenceHeight: number
  minScale?: number
  maxScale?: number
}
export interface AttachmentDynamics {
  frequency?: number
  dampingRatio?: number
  maxOffset?: number
  maxAngle?: number
  translationAxes?: [boolean, boolean, boolean]
  rotationAxes?: [boolean, boolean, boolean]
}
export interface MaterialOverride { color?: string; opacity?: number }
export type MaterialOverrides = Record<string, MaterialOverride>
export interface AccessoryAssetOptions {
  id: string
  model: string | ArrayBuffer
  anchor?: string
  slot?: string
  transform?: Transform
  followMode?: FollowMode
  fit?: AccessoryFit
  dynamics?: AttachmentDynamics
}
export interface AccessoryEquipOptions {
  asset: string
  anchor?: string
  transform?: Transform
  followMode?: FollowMode
  transition?: AttachmentTransition
  visible?: boolean
  materials?: MaterialOverrides
  dynamics?: AttachmentDynamics | null
}
export type CompatibilityStatus = 'compatible' | 'requires-adjustment' | 'incompatible'
export interface AccessoryCompatibility {
  status: CompatibilityStatus
  missingAnchors: string[]
  missingMeasurements: string[]
  warnings: string[]
  scale: number | null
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
  materials?: MaterialOverrides
  dynamics?: AttachmentDynamics | null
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
  materials: MaterialOverrides
}
export interface AccessoryController {
  preload(options: AccessoryAssetOptions | string): Promise<string>
  unload(assetId: string): void
  attach(options: AttachmentOptions): Promise<string>
  equip(slot: string, options: AttachmentOptions): Promise<string>
  detach(id: string): boolean
  unequip(slot: string): boolean
  setVisible(id: string, visible: boolean): boolean
  setTransform(id: string, transform: Transform): boolean
  setMaterial(id: string, material: string, override: MaterialOverride): boolean
  resetMaterial(id: string, material?: string): boolean
  get(id: string): AttachmentInfo | undefined
  list(): AttachmentInfo[]
  clear(): void
  checkCompatibility(assetId: string): AccessoryCompatibility
}
export interface AppearancePreset {
  version: 1
  accessories: Record<string, AccessoryEquipOptions>
}
export interface AppearanceController {
  export(): AppearancePreset
  apply(preset: AppearancePreset): Promise<void>
}
export type Model = string | ArrayBuffer
export type Config = string | CharacterConfig
interface CommonOptions {
  canvas: HTMLCanvasElement
  autoPlay?: boolean
  fps?: 30 | 60
  assets?: (AccessoryAssetOptions | string)[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
  profile?: CharacterProfile
  signal?: AbortSignal
}
export type Options = CommonOptions & (
  | { model: Model; config?: Config; package?: never }
  | { package: string; model?: never; config?: never }
)
export type Result = 'started' | 'unsupported' | 'blocked'
export type ErrorCode =
  | 'WEBGL_UNAVAILABLE' | 'FETCH_FAILED' | 'INVALID_MODEL' | 'UNSUPPORTED_MODEL' | 'INVALID_CONFIG' | 'CONTEXT_LOST'
  | 'INVALID_BEHAVIOR' | 'INVALID_ATTACHMENT' | 'UNKNOWN_ASSET' | 'UNKNOWN_ANCHOR' | 'DUPLICATE_ID' | 'LIMIT_EXCEEDED'
  | 'INVALID_PACKAGE' | 'UNKNOWN_MATERIAL' | 'AMBIGUOUS_MATERIAL' | 'INVALID_APPEARANCE'
export type WarningCode = 'BINDING_MISSING' | 'ANCHOR_MISSING' | 'MEASUREMENT_MISSING' | 'MATERIAL_DUPLICATED'
export declare class CharacterError extends Error {
  readonly code: ErrorCode
}
export type RuntimeEvent =
  | { type: 'start'; motion: Motion }
  | { type: 'end'; motion: Motion; reason: 'finished' | 'cancelled' }
  | { type: 'warning'; code: WarningCode; message: string }
  | { type: 'error'; code: ErrorCode; message: string }
  | { type: 'interaction'; interaction: Interaction }
export interface LoadOptions { signal?: AbortSignal }
export declare class Character {
  private constructor()
  readonly behaviors: BehaviorController
  readonly accessories: AccessoryController
  readonly appearance: AppearanceController
  readonly interactions: InteractionController
  static create(options: Options): Promise<Character>
  loadModel(model: Model, config?: Config, options?: LoadOptions): Promise<void>
  loadPackage(url: string, options?: LoadOptions): Promise<void>
  setProfile(profile: CharacterProfile): void
  getProfile(): Required<CharacterProfile>
  resetProfile(): void
  getMotionCatalog(): MotionInfo[]
  setActivity(activity: Activity): void
  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result
  setExpression(key: Expression, weight: number | null): boolean
  getAnimations(): Motion[]
  getExpressions(): Expression[]
  getAnchors(): string[]
  on(listener: (event: RuntimeEvent) => void): () => void
  pause(): void
  resume(): void
  setFps(fps: 30 | 60): void
  stop(): void
  destroy(): void
}

export type ValidationKind = 'character' | 'accessory' | 'config'
export interface ValidationIssue {
  severity: 'error' | 'warning'
  code: ErrorCode | WarningCode
  path?: string
  message: string
}
export interface ValidationReport { kind: ValidationKind; issues: ValidationIssue[] }
export interface ValidationOptions { against?: string | object }
export declare function validateAsset(source: string | object, options?: ValidationOptions): Promise<ValidationReport>

export type CharacterSource =
  | { package: string; model?: never; config?: never }
  | { model: Model; config?: Config; package?: never }

export interface CharacterState {
  source: CharacterSource
  activity?: Activity
  profile?: CharacterProfile
  assets?: readonly (AccessoryAssetOptions | string)[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
  behaviorPatches?: Partial<Record<Activity, BehaviorPatch>>
  accessories?: Readonly<Record<string, AttachmentOptions | null>>
  interactions?: InteractionConfig
  paused?: boolean
  fps?: 30 | 60
}

export type SessionPhase = 'idle' | 'loading' | 'ready' | 'error' | 'disposed'
export type SessionStep =
  | 'source' | 'assets' | 'behaviors' | 'accessories' | 'profile' | 'interactions' | 'activity' | 'paused' | 'fps' | 'context'

export interface SessionFailure {
  step: SessionStep
  key?: string
  error: Error
  revision: number
}

export interface SessionSnapshot {
  phase: SessionPhase
  desiredRevision: number
  appliedRevision: number
  pending: boolean
  character: Character | null
  /** Everything that has not been applied. The rest of the state is. */
  failures: readonly SessionFailure[]
  /** The first of `failures`. */
  failure: SessionFailure | null
}

export interface CharacterSession {
  mount(canvas: HTMLCanvasElement): Promise<void>
  update(next: CharacterState): void
  subscribe(listener: () => void): () => void
  getSnapshot(): SessionSnapshot
  onEvent(listener: (event: RuntimeEvent) => void): () => void
  retry(): void
  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result
  dispose(): void
}
export declare function createCharacterSession(initial: CharacterState): CharacterSession

// ambit-character/web-component
export interface AmbitCharacterEventMap {
  'ambit-ready': CustomEvent<Character>
  'ambit-error': CustomEvent<Error>
  'ambit-statechange': CustomEvent<SessionSnapshot>
  'ambit-event': CustomEvent<RuntimeEvent>
}
export declare class AmbitCharacterElement extends HTMLElement {
  get src(): string | null
  set src(value: string | null | undefined)
  get activity(): Activity
  set activity(value: Activity | null | undefined)
  paused: boolean
  get fps(): 30 | 60
  set fps(value: 30 | 60 | null | undefined)
  get size(): string | null
  set size(value: string | number | null | undefined)
  model?: Model
  config?: Config
  profile?: CharacterProfile
  assets?: readonly (AccessoryAssetOptions | string)[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
  behaviorPatches?: Partial<Record<Activity, BehaviorPatch>>
  accessories?: Readonly<Record<string, AttachmentOptions | null>>
  interactions?: InteractionConfig
  readonly character: Character | null
  readonly snapshot: SessionSnapshot | null
  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result
  retry(): void
}
export declare function defineAmbitCharacter(name?: string): void

// ambit-character-react
export interface AmbitCharacterProps {
  src?: string
  model?: Model
  config?: Config
  package?: string
  activity?: Activity
  profile?: CharacterProfile
  assets?: readonly (AccessoryAssetOptions | string)[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
  behaviorPatches?: Partial<Record<Activity, BehaviorPatch>>
  accessories?: Record<string, AttachmentOptions | null>
  interactions?: InteractionConfig
  fps?: 30 | 60
  paused?: boolean
  onReady?: (character: Character) => void
  onError?: (error: Error) => void
  onEvent?: (event: RuntimeEvent) => void
  onStateChange?: (snapshot: SessionSnapshot) => void
  onClick?: (event: MouseEvent) => void
  size?: number | string
  className?: string
  style?: Record<string, string | number>
  'aria-label'?: string
}
