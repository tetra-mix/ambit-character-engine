import type { Character } from '../character.js'
import type {
  AccessoryAssetOptions, Activity, AppearancePreset, AppearancePresetV2, AttachmentOptions, BehaviorDefinition, BehaviorPatch, CharacterProfile, Config, InteractionConfig,
  Model, Motion, PartCatalog, Result, RuntimeEvent,
} from '../types.js'

export type CharacterSource =
  | { package: string; model?: never; config?: never }
  | { model: Model; config?: Config; package?: never }

export interface CharacterState {
  source: CharacterSource
  /** Where the parts of the character are. See Options.catalog. */
  catalog?: string | PartCatalog
  /** The whole look. A slot that is also in `accessories` is taken from there. */
  appearance?: AppearancePreset | AppearancePresetV2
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
  | 'source' | 'assets' | 'appearance' | 'behaviors' | 'accessories' | 'profile' | 'interactions' | 'activity' | 'paused' | 'fps' | 'context'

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
