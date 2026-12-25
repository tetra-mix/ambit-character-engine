import type { AccessoryAssetOptions, Activity, AppearanceStyle, AttachmentOptions, BehaviorDefinition, BehaviorPatch, CharacterProfile, InteractionConfig, PartCatalog } from '../types.js'
import type { CharacterSource, CharacterState } from './types.js'

export interface Keyed<T> {
  key: string
  value: T
}
export interface BehaviorState {
  definition?: BehaviorDefinition
  patch?: BehaviorPatch
}

export type Source = CharacterSource & { catalog?: string | PartCatalog }
export interface Look {
  characterId: string
  parts: Map<string, Keyed<string | null>>
  style: Keyed<AppearanceStyle>
}

export interface Desired {
  key: string
  /** Covers what may need the network. Failures in it are retried when it changes. */
  workKey: string
  source: Keyed<Source>
  /** Undefined when only accessories are wanted, or nothing. */
  look: Look | undefined
  assets: Map<string, AccessoryAssetOptions | string>
  behaviors: Map<Activity, Keyed<BehaviorState>>
  accessories: Map<string, Keyed<AttachmentOptions | null>>
  activity: Keyed<Activity>
  profile: Keyed<CharacterProfile>
  interactions: Keyed<InteractionConfig | undefined>
  fps: Keyed<30 | 60>
  paused: Keyed<boolean>
}

const buffers = new WeakMap<ArrayBuffer, number>()
let nextBuffer = 1

/** The same value gives the same key whatever the order of its keys. An ArrayBuffer is compared by identity. */
export function keyOf(value: unknown): string {
  return JSON.stringify(value ?? null, (_, v) => {
    if (v instanceof ArrayBuffer) {
      if (!buffers.has(v)) buffers.set(v, nextBuffer++)
      return `ArrayBuffer#${buffers.get(v)}`
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return v
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
  })
}

function copy<T>(value: T): T {
  if (typeof value !== 'object' || value === null || value instanceof ArrayBuffer) return value
  if (Array.isArray(value)) return value.map(copy) as T
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, copy(v)])) as T
}

function keyed<T>(value: T): Keyed<T> {
  return { key: keyOf(value), value: copy(value) }
}

function sourceOf(source: CharacterSource | undefined): CharacterSource {
  if (typeof source !== 'object' || source === null) throw new TypeError('source is required')
  if (source.package !== undefined) {
    if (source.model !== undefined || source.config !== undefined) throw new TypeError('package cannot be combined with model or config')
    return { package: source.package }
  }
  if (source.model === undefined) throw new TypeError('model or package is required')
  return source.config === undefined ? { model: source.model } : { model: source.model, config: source.config }
}

function lookOf({ appearance }: CharacterState): Look | undefined {
  if (appearance === undefined) return undefined
  if (typeof appearance !== 'object' || appearance === null) throw new TypeError('appearance must be an object')
  if (appearance.version === 1) return undefined
  if (appearance.version !== 2) throw new TypeError('appearance.version must be 1 or 2')
  const { characterId, parts = {}, morphs = {}, materials = {} } = appearance
  return {
    characterId,
    parts: new Map(Object.entries(parts).filter(([, part]) => part !== undefined).map(([slot, part]) => [slot, keyed(part)])),
    style: keyed({ morphs, materials }),
  }
}

export function normalize(state: CharacterState): Desired {
  const from = sourceOf(state.source)
  const source = keyed<Source>(state.catalog === undefined ? from : { ...from, catalog: state.catalog })
  const look = lookOf(state)
  const assets = new Map((state.assets ?? []).map(entry => [keyOf(entry), copy(entry)]))

  const definitions = state.behaviors ?? {}
  const patches = state.behaviorPatches ?? {}
  const behaviors: Desired['behaviors'] = new Map()
  for (const activity of new Set([...Object.keys(definitions), ...Object.keys(patches)]) as Set<Activity>) {
    const definition = definitions[activity]
    const patch = patches[activity]
    if (definition !== undefined || patch !== undefined) behaviors.set(activity, keyed({ definition, patch }))
  }

  const accessories: Desired['accessories'] = new Map()
  for (const [slot, options] of Object.entries({ ...state.appearance?.accessories, ...state.accessories })) {
    if (options !== undefined) accessories.set(slot, keyed(options))
  }

  const activity = keyed(state.activity ?? 'None')
  const profile = keyed(state.profile ?? {})
  const interactions = keyed(state.interactions)
  const fps = keyed(state.fps ?? 60)
  const paused = keyed(state.paused ?? false)

  const keys = (map: Map<string, Keyed<unknown>>) => [...map].map(([name, { key }]) => [name, key]).sort(([a], [b]) => (a < b ? -1 : 1))
  const partsKey = look && [look.characterId, keys(look.parts)]
  const workKey = keyOf([source.key, partsKey, [...assets.keys()], keys(behaviors), keys(accessories)])
  const key = keyOf([workKey, look?.style.key, activity.key, profile.key, interactions.key, fps.key, paused.key])
  return { key, workKey, source, look, assets, behaviors, accessories, activity, profile, interactions, fps, paused }
}
