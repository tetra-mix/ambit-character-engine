export const ACTIVITIES = [
  'None', 'Working', 'Searching', 'Creating', 'Payment', 'Thinking', 'NeedsInput', 'Ready', 'Paused', 'Error', 'Throttled',
] as const
export const MOTIONS = [
  'Breathe', 'Float', 'DoubleBlink', 'EyesClosed', 'Wink', 'LookAround', 'CuriousTilt', 'SlowNod', 'LittleHop',
  'SquishAndStretch', 'LittleShiver', 'TurnToProfile',
  'RockToRest', 'Peek', 'LeanCloser', 'ComeCloser', 'WatchOverhead', 'ReadBelow', 'EyeSmile', 'Squint', 'SlowToOpen',
  'OneEyeAtATime', 'DoubleTake', 'LookUpAndNod', 'ChinDip', 'TakeABow', 'PerkLittleHop', 'Shimmy', 'Pirouette', 'DriftUp',
  'KeyPress', 'LeanInToRead', 'MeetingListen', 'ThinkingInspecting', 'ThinkingConsideringTwoOptions', 'ThinkingDisagreeing',
  'RaiseABrow', 'Wave', 'Backflip', 'BarrelRoll', 'TraceATriangle', 'LowSweep', 'BankAtTheEdge', 'Unfold',
  'BlossieLookAround', 'StudyFindTheMiddle', 'StudyFactorDown', 'StudyOddOneLeft', 'WorkCountThrough',
  'WorkProofTwoColumns', 'WorkWorkTheEraser', 'WorkUnderline', 'PulseTwoTicksAndAHold', 'BusyTwoLaneDash', 'BusyAugerWalk',
] as const
export const EXPRESSIONS = ['blinkLeft', 'blinkRight', 'browLeft', 'browRight'] as const
export const CHANNELS = ['body', 'eyeLeft', 'eyeRight', 'browLeft', 'browRight'] as const
export const INTERACTIONS = ['click', 'doubleClick', 'pointerEnter', 'pointerLeave', 'longPress', 'dragStart', 'dragEnd'] as const
export const POSTURES = ['neutral', 'bowed', 'attentive', 'drowsy', 'tired'] as const

export type Activity = (typeof ACTIVITIES)[number]
export type Motion = (typeof MOTIONS)[number]
export type Expression = (typeof EXPRESSIONS)[number]
export type Channel = (typeof CHANNELS)[number]
export type Interaction = (typeof INTERACTIONS)[number]
export type Binding = { node: string; target: string }
export type Vector3 = [number, number, number]
export type Quaternion = [number, number, number, number]
export interface AnchorDefinition { node?: string; position?: Vector3; rotation?: Quaternion }
export interface CharacterProfile {
  animationSpeed?: number
  animationIntensity?: number
  idleFrequency?: number
  blinkFrequency?: number
}
export interface CharacterConfig {
  version: 1 | 2 | 3 | 4 | 5
  /** From version 5 on also with names of its own. An empty list declares a name that only parts are bound to. */
  expressions?: { [name in Expression]?: Binding[] } & { [name: string]: Binding[] | undefined }
  /** The own expressions that shape the eyes. Blinking fades out as they come in. */
  overrideBlink?: string[]
  motion?: { jumpHeight?: number; tiltDegrees?: number }
  anchors?: Record<string, AnchorDefinition>
  profile?: CharacterProfile
  measurements?: Record<string, number>
  accessoryOverrides?: Record<string, Transform>
}
export interface MotionInfo {
  motion: Motion
  duration: number
  channels: Channel[]
  requires: Channel[]
  supported: boolean
}

export type AnimationName = Exclude<Motion, 'Breathe' | 'Float'>
export type Posture = (typeof POSTURES)[number]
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
export interface MaterialOverride { color?: string; opacity?: number }
export type MaterialOverrides = Record<string, MaterialOverride>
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
export type BehaviorAccessory = string | AccessoryEquipOptions | null
export interface BehaviorDefinition {
  posture?: Posture
  onEnter?: AnimationGroup
  idle?: IdleBehavior
  onExit?: AnimationGroup
  accessories?: Record<string, BehaviorAccessory>
}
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

export type FollowMode = 'rigid' | 'deform'
export type AttachmentTransition = 'instant' | 'pop' | 'scale'
export interface Transform { position?: Vector3; rotation?: Quaternion; scale?: Vector3 }
export interface AttachmentDynamics {
  frequency?: number
  dampingRatio?: number
  maxOffset?: number
  maxAngle?: number
  translationAxes?: [boolean, boolean, boolean]
  rotationAxes?: [boolean, boolean, boolean]
}
export interface AccessoryFit {
  measurement: string
  reference: number
  referenceHeight: number
  minScale?: number
  maxScale?: number
}
export interface AccessoryAssetOptions {
  id: string
  model: string | ArrayBuffer
  anchor?: string
  slot?: string
  transform?: Transform
  followMode?: FollowMode
  fit?: AccessoryFit
  dynamics?: AttachmentDynamics
  /** The places it covers, such as `scalp`. The `under` of a part says what changes there. */
  covers?: string[]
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
/** Everything about how a character looks. What is left out has its default, also in a slot, a morph or a material. */
export interface AppearancePresetV2 {
  version: 2
  /** The ID of the character package. */
  characterId: string
  /** The ID of a part for each slot, with or without its revision, as in "hair-bob@2". */
  parts?: Record<string, string | null>
  morphs?: Record<string, number>
  materials?: MaterialOverrides
  accessories: Record<string, AccessoryEquipOptions>
}
export interface AppearanceStyle {
  morphs?: Record<string, number>
  materials?: MaterialOverrides
}
export interface CustomizationSlot { name?: string; default: string | null; required: boolean }
export interface CustomizationMorph {
  name?: string
  /** The slot whose parts it is about. An editor shows it there. */
  slot?: string
  /** The morph target, on the character and on every part that has it. */
  target: string
  min: number
  max: number
  default: number
  /** What a weight of 1 adds to the measurements of the character. */
  measurements: Record<string, number>
}
export interface CustomizationMaterial {
  name?: string
  /** As for a morph. */
  slot?: string
  material: string
  swatches: string[]
}
export interface CustomizationPreset { name?: string; morphs: Record<string, number> }
/** What can be changed about a character. */
export interface Customization {
  characterId: string
  family: string
  slots: Record<string, CustomizationSlot>
  morphs: Record<string, CustomizationMorph>
  materials: Record<string, CustomizationMaterial>
  presets: Record<string, CustomizationPreset>
}
/** Where the parts are: the ID and the URL of the part.json of each. */
export interface PartCatalog { parts: Record<string, string> }
export interface PartInfo {
  id: string
  revision: number
  name?: string
  family: string
  slot: string
  url: string
  thumbnail?: string
}
export interface AppearanceController {
  export(): AppearancePreset
  export(options: { version: 1 }): AppearancePreset
  export(options: { version: 2 }): AppearancePresetV2
  apply(preset: AppearancePreset | AppearancePresetV2): Promise<void>
  /** Null when the package of the character has no customization. */
  describe(): Customization | null
  setPart(slot: string, part: string | null): Promise<void>
  setMorph(key: string, value: number): void
  /** Null gives the material its own color back. */
  setMaterial(key: string, override: MaterialOverride | null): void
  /** Replaces all morphs and materials at once. What is left out has its default. */
  setStyle(style: AppearanceStyle): void
}
/** How the page looks at the character. What is left out has its default. */
export interface CharacterView {
  /** Degrees from -360 to 360 around the vertical axis. Positive turns the character to the right of the picture. */
  yaw?: number
  /** Degrees from -90 to 90. Positive shows the top. */
  pitch?: number
  /** From 0.25 to 8, around the middle of the character. */
  zoom?: number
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
  /** The URL of a catalog.json, or the parts themselves. Needed for a character with parts. */
  catalog?: string | PartCatalog
  appearance?: AppearancePreset | AppearancePresetV2
  signal?: AbortSignal
}
export interface LoadOptions {
  signal?: AbortSignal
  /** Replaces the catalog. Without it the one from before stays. */
  catalog?: string | PartCatalog
}
export type Options = CommonOptions & (
  | { model: Model; config?: Config; package?: never }
  | { package: string; model?: never; config?: never }
)
export type Result = 'started' | 'unsupported' | 'blocked'
export type ErrorCode =
  | 'WEBGL_UNAVAILABLE' | 'FETCH_FAILED' | 'INVALID_MODEL' | 'UNSUPPORTED_MODEL' | 'INVALID_CONFIG' | 'CONTEXT_LOST'
  | 'INVALID_BEHAVIOR' | 'INVALID_ATTACHMENT' | 'UNKNOWN_ASSET' | 'UNKNOWN_ANCHOR' | 'DUPLICATE_ID' | 'LIMIT_EXCEEDED'
  | 'INVALID_PACKAGE' | 'UNKNOWN_MATERIAL' | 'AMBIGUOUS_MATERIAL' | 'INVALID_APPEARANCE' | 'UNKNOWN_PART' | 'INCOMPATIBLE_PART'
export type WarningCode = 'BINDING_MISSING' | 'ANCHOR_MISSING' | 'MEASUREMENT_MISSING' | 'MATERIAL_DUPLICATED' | 'PART_REVISION' | 'CUSTOMIZATION_MISSING'
export type RuntimeEvent =
  | { type: 'start'; motion: Motion }
  | { type: 'end'; motion: Motion; reason: 'finished' | 'cancelled' }
  | { type: 'warning'; code: WarningCode; message: string }
  | { type: 'error'; code: ErrorCode; message: string }
  | { type: 'interaction'; interaction: Interaction }

export type ValidationKind = 'character' | 'accessory' | 'part' | 'config'
export interface ValidationIssue {
  severity: 'error' | 'warning'
  code: ErrorCode | WarningCode
  path?: string
  message: string
}
export interface ValidationReport { kind: ValidationKind; issues: ValidationIssue[] }
export interface ValidationOptions { against?: string | object }

export class CharacterError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'CharacterError'
    this.code = code
  }
}
