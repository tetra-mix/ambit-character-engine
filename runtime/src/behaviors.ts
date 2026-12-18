import { Check, NAME, isRecord } from './check.js'
import {
  ACTIVITIES, CharacterError, MOTIONS, POSTURES,
  type Activity, type AnimationAction, type AnimationGroup, type AnimationName, type BehaviorController,
  type BehaviorDefinition, type IdleBehavior, type WeightedAnimationAction,
} from './types.js'
import type { Runtime } from './wasm.js'

const MODES = ['sequence', 'parallel'] as const
const SELECTIONS = ['random', 'sequence'] as const
const MIRRORS = ['none', 'random', 'alternate'] as const
const ANIMATIONS = MOTIONS.filter(m => m !== 'Breathe' && m !== 'Float') as AnimationName[]
const MAX_GROUP = 8
const MAX_IDLE = 32
const MAX_SLOTS = 16
const MAX_INTERVAL = 600000

const check: Check = new Check('INVALID_BEHAVIOR')

export interface AssetLookup {
  behaviorAsset(id: string, where: string): number
}

interface Parsed {
  definition: BehaviorDefinition
  encoded: number[]
  slots: [string, number][]
}

export function activityIndex(activity: unknown): number {
  const i = ACTIVITIES.indexOf(activity as Activity)
  if (i < 0) throw new TypeError(`Unknown activity: ${String(activity)}`)
  return i
}

class Parser {
  readonly encoded: number[] = []

  constructor(private readonly runtime: Runtime) {}

  action(value: unknown, where: string, weighted: boolean): WeightedAnimationAction {
    const keys = weighted ? ['animation', 'speed', 'intensity', 'weight'] : ['animation', 'speed', 'intensity']
    const a = check.record(value, where, keys)
    const animation = check.oneOf(a.animation, `${where}.animation`, ANIMATIONS)
    const out: WeightedAnimationAction = { animation }
    const speed = a.speed === undefined ? 1 : check.number(a.speed, `${where}.speed`, 0.25, 3)
    const intensity = a.intensity === undefined ? 1 : check.number(a.intensity, `${where}.intensity`, 0, 1)
    if (a.speed !== undefined) out.speed = speed
    if (a.intensity !== undefined) out.intensity = intensity
    this.encoded.push(MOTIONS.indexOf(animation), speed, intensity)
    if (weighted) {
      const weight = a.weight === undefined ? 1 : check.number(a.weight, `${where}.weight`, 0, 1000, true)
      if (a.weight !== undefined) out.weight = weight
      this.encoded.push(weight)
    }
    return out
  }

  list(value: unknown, where: string, max: number): unknown[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > max) {
      check.fail(`${where} must be an array of 1 to ${max} animations`)
    }
    return value
  }

  group(value: unknown, where: string): AnimationGroup | undefined {
    if (value === undefined) {
      this.encoded.push(0)
      return undefined
    }
    const g = check.record(value, where, ['mode', 'animations', 'mirror'])
    const mode = check.oneOf(g.mode, `${where}.mode`, MODES)
    const mirror = g.mirror === undefined ? false : check.boolean(g.mirror, `${where}.mirror`)
    const list = this.list(g.animations, `${where}.animations`, MAX_GROUP)
    this.encoded.push(1, MODES.indexOf(mode), mirror ? 1 : 0, list.length)
    const animations: AnimationAction[] = list.map((a, i) => this.action(a, `${where}.animations[${i}]`, false))
    if (mode === 'parallel') {
      let used = 0
      animations.forEach((a, i) => {
        const channels = this.runtime.motionChannels(MOTIONS.indexOf(a.animation))
        if (used & channels) check.fail(`${where}.animations[${i}] uses a channel that another parallel animation uses`)
        used |= channels
      })
    }
    const out: AnimationGroup = { mode, animations }
    if (g.mirror !== undefined) out.mirror = mirror
    return out
  }

  idle(value: unknown, where: string): IdleBehavior | undefined {
    if (value === undefined) {
      this.encoded.push(0)
      return undefined
    }
    const d = check.record(value, where, ['selection', 'interval', 'animations', 'mirror', 'avoidRepeat'])
    const selection = check.oneOf(d.selection, `${where}.selection`, SELECTIONS)
    const mirror = d.mirror === undefined ? 'random' : check.oneOf(d.mirror, `${where}.mirror`, MIRRORS)
    const avoidRepeat = d.avoidRepeat === undefined ? false : check.boolean(d.avoidRepeat, `${where}.avoidRepeat`)
    if (!Array.isArray(d.interval) || d.interval.length !== 2) check.fail(`${where}.interval must be [min, max] in milliseconds`)
    const lo = check.number(d.interval[0], `${where}.interval[0]`, 0, MAX_INTERVAL)
    const hi = check.number(d.interval[1], `${where}.interval[1]`, lo, MAX_INTERVAL)
    const list = this.list(d.animations, `${where}.animations`, MAX_IDLE)
    this.encoded.push(1, SELECTIONS.indexOf(selection), MIRRORS.indexOf(mirror), avoidRepeat ? 1 : 0, lo, hi, list.length)
    const animations = list.map((a, i) => this.action(a, `${where}.animations[${i}]`, true))
    const out: IdleBehavior = { selection, interval: [lo, hi], animations }
    if (d.mirror !== undefined) out.mirror = mirror
    if (d.avoidRepeat !== undefined) out.avoidRepeat = avoidRepeat
    return out
  }
}

export function parseBehavior(value: unknown, where: string, runtime: Runtime, assets: AssetLookup): Parsed {
  const d = check.record(value, where, ['posture', 'onEnter', 'idle', 'onExit', 'accessories'])
  const p = new Parser(runtime)
  const posture = d.posture === undefined ? 'neutral' : check.oneOf(d.posture, `${where}.posture`, POSTURES)
  p.encoded.push(POSTURES.indexOf(posture))
  const definition: BehaviorDefinition = {}
  if (d.posture !== undefined) definition.posture = posture
  const onEnter = p.group(d.onEnter, `${where}.onEnter`)
  const idle = p.idle(d.idle, `${where}.idle`)
  const onExit = p.group(d.onExit, `${where}.onExit`)
  if (onEnter) definition.onEnter = onEnter
  if (idle) definition.idle = idle
  if (onExit) definition.onExit = onExit

  const slots: [string, number][] = []
  if (d.accessories !== undefined) {
    if (!isRecord(d.accessories)) check.fail(`${where}.accessories must be an object`)
    const entries = Object.entries(d.accessories)
    if (entries.length > MAX_SLOTS) check.fail(`${where}.accessories has more than ${MAX_SLOTS} slots`)
    const accessories: Record<string, string | null> = {}
    for (const [slot, id] of entries) {
      check.text(slot, `the slot name ${JSON.stringify(slot)} in ${where}.accessories`, NAME)
      if (id !== null && typeof id !== 'string') check.fail(`${where}.accessories.${slot} must be an asset ID or null`)
      slots.push([slot, id === null ? 0 : assets.behaviorAsset(id, `${where}.accessories.${slot}`)])
      accessories[slot] = id
    }
    definition.accessories = accessories
  }
  return { definition, encoded: p.encoded, slots }
}

function decodeBehavior(values: number[]): BehaviorDefinition {
  let at = 0
  const next = () => values[at++]
  const action = (weighted: boolean): WeightedAnimationAction => {
    const out: WeightedAnimationAction = { animation: MOTIONS[next()] as AnimationName }
    const speed = next()
    const intensity = next()
    if (speed !== 1) out.speed = speed
    if (intensity !== 1) out.intensity = intensity
    if (weighted) {
      const weight = next()
      if (weight !== 1) out.weight = weight
    }
    return out
  }
  const group = (): AnimationGroup | undefined => {
    if (!next()) return undefined
    const mode = MODES[next()]
    const mirror = next() === 1
    const n = next()
    const out: AnimationGroup = { mode, animations: Array.from({ length: n }, () => action(false)) }
    if (mirror) out.mirror = true
    return out
  }
  const out: BehaviorDefinition = { posture: POSTURES[next()] }
  const onEnter = group()
  if (onEnter) out.onEnter = onEnter
  if (next()) {
    const selection = SELECTIONS[next()]
    const mirror = MIRRORS[next()]
    const avoidRepeat = next() === 1
    const interval: [number, number] = [Math.round(next()), Math.round(next())]
    const n = next()
    out.idle = { selection, interval, animations: Array.from({ length: n }, () => action(true)), mirror, avoidRepeat }
  }
  const onExit = group()
  if (onExit) out.onExit = onExit
  return out
}

export class Behaviors implements BehaviorController {
  readonly #overrides = new Map<Activity, BehaviorDefinition>()

  constructor(
    private readonly runtime: Runtime,
    private readonly assets: AssetLookup,
    private readonly alive: () => void,
    private readonly changed: () => void,
  ) {}

  override(activity: Activity, definition: BehaviorDefinition): void {
    this.alive()
    const index = activityIndex(activity)
    const parsed = parseBehavior(definition, 'definition', this.runtime, this.assets)
    if (!this.runtime.setBehavior(index, parsed.encoded, parsed.slots)) {
      throw new CharacterError('INVALID_BEHAVIOR', 'the definition was rejected by the runtime')
    }
    this.#overrides.set(activity, parsed.definition)
    this.changed()
  }

  get(activity: Activity): BehaviorDefinition {
    this.alive()
    activityIndex(activity)
    const o = this.#overrides.get(activity)
    return o ? structuredClone(o) : this.getDefault(activity)
  }

  getDefault(activity: Activity): BehaviorDefinition {
    this.alive()
    return decodeBehavior(this.runtime.behaviorDefault(activityIndex(activity)))
  }

  reset(activity: Activity): void {
    this.alive()
    this.runtime.resetBehavior(activityIndex(activity))
    this.#overrides.delete(activity)
    this.changed()
  }

  resetAll(): void {
    this.alive()
    for (const activity of [...this.#overrides.keys()]) this.reset(activity)
  }
}

export function parseGroup(value: unknown, where: string, runtime: Runtime): { group: AnimationGroup; encoded: number[] } {
  const p = new Parser(runtime)
  const group = p.group(value, where)
  if (!group) check.fail(`${where} must be an animation group`)
  return { group, encoded: p.encoded }
}
