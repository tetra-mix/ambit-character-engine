import { Character } from '../character.js'
import {
  CharacterError,
  type AccessoryAssetOptions, type Activity, type AttachmentOptions, type Motion, type Options, type Result, type RuntimeEvent,
} from '../types.js'
import { keyOf, normalize, type BehaviorState, type Desired, type Keyed, type Look } from './normalize.js'
import { attachmentUses, behaviorUses, difference } from './reconcile.js'
import type { CharacterSession, CharacterState, SessionFailure, SessionPhase, SessionSnapshot, SessionStep } from './types.js'

const PRELOAD_TRIES = 3

type Setting = 'activity' | 'profile' | 'interactions' | 'fps' | 'paused'
const SETTINGS: readonly SessionStep[] = ['activity', 'profile', 'interactions', 'fps', 'paused']
const WORK: readonly SessionStep[] = ['assets', 'appearance', 'behaviors', 'accessories']

interface Deferred {
  promise: Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
}
interface Load {
  key: string
  abort: AbortController
  done: Promise<void>
}
interface Asset {
  id: string | undefined
  ready: boolean
  done: Promise<void>
}
interface Fitting extends Keyed<string | null> {
  done: Promise<void>
}
interface Equip extends Keyed<AttachmentOptions> {
  done: Promise<void>
}

/** The key of the style a character starts with. */
const PLAIN = keyOf({ morphs: {}, materials: {} })

const canvases = new WeakMap<HTMLCanvasElement, { session: Session; freed: Promise<void> }>()

function deferred(): Deferred {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'
const invalidState = (message: string) => new DOMException(message, 'InvalidStateError')

export class Session implements CharacterSession {
  readonly #make: (options: Options) => Promise<Character>
  readonly #listeners = new Set<() => void>()
  readonly #eventListeners = new Set<(event: RuntimeEvent) => void>()
  readonly #failures = new Map<string, SessionFailure>()
  readonly #mounted = deferred()
  #desired: Desired
  #desiredRevision = 1
  #appliedRevision = 0
  #snapshot: SessionSnapshot
  #disposed = false

  #canvas: HTMLCanvasElement | undefined
  #canvasFree: Promise<void> | undefined
  #freeCanvas = () => {}
  #creating: { key: string; abort: AbortController } | undefined
  #character: Character | null = null
  #unsubscribe = () => {}

  #running = false
  #again = false
  #interrupt = deferred()

  // What the character really holds. Only finished operations are written here.
  #source: string | undefined
  #settings = new Map<Setting, string>()
  #assets = new Map<string, Asset>()
  #behaviors = new Map<Activity, Keyed<BehaviorState>>()
  #accessories = new Map<string, Keyed<AttachmentOptions | null>>()

  #parts = new Map<string, Keyed<string | null>>()
  #style = PLAIN
  /** The last one that was tried, so that one the character refuses is tried once. */
  #triedStyle = PLAIN

  #load: Load | undefined
  #fittings = new Map<string, Fitting>()
  #equips = new Map<string, Equip>()
  /** Preloads that are no longer wanted but whose ID is not known yet. */
  #strays = new Map<string, Asset>()
  /** IDs this session has unloaded. */
  #retired = new Set<string>()

  constructor(initial: CharacterState, make: (options: Options) => Promise<Character>) {
    this.#make = make
    this.#desired = normalize(initial)
    this.#mounted.promise.catch(() => {})
    this.#snapshot = this.#take()
  }

  mount(canvas: HTMLCanvasElement): Promise<void> {
    this.#alive()
    if (this.#canvas) throw invalidState('The session is already mounted.')
    const before = canvases.get(canvas)
    if (before && !before.session.#disposed) throw invalidState('Another session is using this canvas.')
    const freed = deferred()
    this.#canvas = canvas
    this.#canvasFree = before?.freed
    this.#freeCanvas = freed.resolve
    canvases.set(canvas, { session: this, freed: freed.promise })
    this.#kick()
    this.#publish()
    return this.#mounted.promise
  }

  update(next: CharacterState): void {
    this.#alive()
    const desired = normalize(next)
    const last = this.#desired
    if (desired.key === last.key) return
    this.#desired = desired
    this.#desiredRevision++
    if (desired.source.key !== last.source.key) {
      this.#failures.delete('source')
      if (this.#creating && this.#creating.key !== desired.source.key) this.#creating.abort.abort()
      this.#stopOldLoad()
    }
    const work = desired.workKey !== last.workKey
    if (work) {
      for (const [name, { step }] of this.#failures) {
        if (WORK.includes(step)) this.#failures.delete(name)
      }
    }
    this.#applySettings()
    if (work) this.#kick()
    else if (!this.#running) this.#settle()
    this.#publish()
  }

  subscribe(listener: () => void): () => void {
    this.#alive()
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  getSnapshot(): SessionSnapshot {
    return this.#snapshot
  }

  onEvent(listener: (event: RuntimeEvent) => void): () => void {
    this.#alive()
    this.#eventListeners.add(listener)
    return () => { this.#eventListeners.delete(listener) }
  }

  retry(): void {
    this.#alive()
    if (this.#failures.size === 0) return
    const lost = this.#failures.has('context')
    for (const { step } of this.#failures.values()) {
      if (SETTINGS.includes(step)) this.#settings.delete(step as Setting)
    }
    this.#failures.clear()
    if (lost) this.#drop()
    this.#applySettings()
    this.#kick()
    this.#publish()
  }

  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result {
    this.#alive()
    return this.#character ? this.#character.play(motion, options) : 'blocked'
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#creating?.abort.abort()
    this.#drop()
    this.#interrupt.resolve()
    if (!this.#creating) this.#freeCanvas()
    this.#mounted.reject(new DOMException('The session was disposed.', 'AbortError'))
    this.#publish()
    this.#listeners.clear()
    this.#eventListeners.clear()
  }

  #alive() {
    if (this.#disposed) throw invalidState('The session was disposed.')
  }

  #drop() {
    const character = this.#character
    this.#character = null
    this.#load?.abort.abort()
    this.#load = undefined
    this.#unsubscribe()
    character?.destroy()
  }

  #kick() {
    if (!this.#canvas || this.#disposed) return
    this.#again = true
    this.#interrupt.resolve()
    if (!this.#running) void this.#run()
  }

  async #run() {
    this.#running = true
    try {
      while (this.#again && !this.#disposed) {
        this.#again = false
        this.#interrupt = deferred()
        await this.#pass()
      }
    } finally {
      this.#running = false
    }
    if (this.#disposed) return
    this.#settle()
    if (this.#character) this.#mounted.resolve()
    else this.#mounted.reject(this.#failures.get('source')?.error)
    this.#publish()
  }

  async #pass() {
    const outdated = () => this.#again || this.#disposed
    if (!this.#character) await this.#create()
    if (outdated() || !this.#character) return
    const character = this.#character
    const desired = this.#desired
    await this.#wait(this.#syncSource(character, desired))
    if (outdated()) return
    await this.#wait([...this.#syncAssets(character, desired), ...this.#syncAppearance(character, desired)])
    if (outdated()) return
    this.#syncBehaviors(character, desired)
    await this.#wait(this.#syncAccessories(character, desired))
  }

  /** Waits for the work, or until a newer state makes waiting pointless. The work itself goes on and records its result. */
  async #wait(work: Promise<void>[]) {
    if (work.length) await Promise.race([Promise.all(work), this.#interrupt.promise])
  }

  #settle() {
    if (this.#character && this.#failures.size === 0) this.#appliedRevision = this.#desiredRevision
  }

  async #create() {
    if (this.#failures.has('source')) return
    const { source, fps, paused } = this.#desired
    const abort = new AbortController()
    this.#creating = { key: source.key, abort }
    try {
      await this.#canvasFree
      this.#canvasFree = undefined
      abort.signal.throwIfAborted()
      const options = { canvas: this.#canvas!, ...source.value, fps: fps.value, autoPlay: !paused.value, signal: abort.signal }
      const [character, dressed] = await this.#makeDressed(options as Options)
      if (this.#disposed) {
        character.destroy()
        return
      }
      this.#character = character
      this.#source = source.key
      this.#settings = new Map<Setting, string>([
        ['activity', keyOf('None')], ['profile', keyOf({})], ['interactions', keyOf(undefined)],
        ['fps', fps.key], ['paused', paused.key],
      ])
      for (const held of [this.#assets, this.#behaviors, this.#accessories, this.#equips, this.#strays, this.#retired]) held.clear()
      this.#undressed()
      if (dressed) {
        this.#parts = new Map(dressed.parts)
        this.#style = dressed.style.key
      }
      this.#unsubscribe = character.on(event => this.#event(event))
      this.#applySettings()
      this.#publish()
    } catch (error) {
      if (!abort.signal.aborted) this.#fail('source', error)
    } finally {
      this.#creating = undefined
      if (this.#disposed) this.#freeCanvas()
    }
  }

  /** Starts in the wanted look, so that the default one does not flash up. When that fails, the later steps tell why. */
  async #makeDressed(options: Options): Promise<[Character, Look | undefined]> {
    const { look } = this.#desired
    if (look) {
      const appearance = {
        version: 2 as const, characterId: look.characterId, accessories: {}, ...look.style.value,
        parts: Object.fromEntries([...look.parts].map(([slot, part]) => [slot, part.value])),
      }
      try {
        return [await this.#make({ ...options, appearance }), look]
      } catch (error) {
        if (options.signal!.aborted) throw error
      }
    }
    return [await this.#make(options), undefined]
  }

  #undressed() {
    this.#fittings.clear()
    this.#parts.clear()
    this.#style = PLAIN
  }

  /** These need no network, so they never wait for a load: activity shows the state of the app. */
  #applySettings() {
    const c = this.#character
    if (!c) return
    const d = this.#desired
    this.#set('profile', d.profile, profile => {
      c.resetProfile()
      c.setProfile(profile)
    })
    this.#set('interactions', d.interactions, config => {
      c.interactions.reset()
      if (config) c.interactions.configure(config)
    })
    if (this.#source === d.source.key) this.#syncStyle(c, d)
    const loaded = this.#source === d.source.key && [...d.assets.keys()].every(key => this.#assets.get(key)?.ready)
    if (loaded) this.#syncBehaviors(c, d)
    this.#set('activity', d.activity, activity => c.setActivity(activity))
    this.#set('fps', d.fps, fps => c.setFps(fps))
    this.#set('paused', d.paused, paused => (paused ? c.pause() : c.resume()))
  }

  #set<T>(step: Setting, { key, value }: Keyed<T>, apply: (value: T) => void) {
    if (this.#settings.get(step) === key) return
    this.#settings.set(step, key)
    this.#failures.delete(step)
    this.#attempt(step, undefined, () => apply(value))
  }

  #stopOldLoad() {
    if (!this.#load || this.#load.key === this.#desired.source.key) return
    this.#load.abort.abort()
    this.#load = undefined
  }

  #syncSource(c: Character, d: Desired): Promise<void>[] {
    const { key, value } = d.source
    this.#stopOldLoad()
    if (this.#source === key || this.#failures.has('source')) return []
    if (!this.#load) {
      const abort = new AbortController()
      const { signal } = abort
      const loading = value.package !== undefined
        ? c.loadPackage(value.package, { signal, catalog: value.catalog })
        : c.loadModel(value.model, value.config, { signal })
      const load: Load = { key, abort, done: Promise.resolve() }
      load.done = loading.then(() => {
        if (c !== this.#character) return
        this.#source = key
        this.#undressed()
        if (this.#load === load) this.#load = undefined
        // The abort came too late and the model was replaced after all.
        if (this.#desired.source.key !== key) this.#kick()
      }, error => {
        if (this.#load !== load) return
        this.#load = undefined
        if (this.#desired.source.key === key) this.#fail('source', error)
      })
      this.#load = load
    }
    return [this.#load.done]
  }

  /** Colors and morphs need no network, so an editor can change them while parts are loading. */
  #syncStyle(c: Character, d: Desired) {
    const key = d.look?.style.key ?? PLAIN
    if (this.#style === key) {
      this.#failures.delete('appearance:style')
      return
    }
    if (!this.#fits(c, d) || (this.#triedStyle === key && this.#failures.has('appearance:style'))) return
    this.#triedStyle = key
    this.#failures.delete('appearance:style')
    this.#attempt('appearance', 'style', () => {
      c.appearance.setStyle(d.look?.style.value ?? {})
      this.#style = key
    })
  }

  /** False when the look is for another character. */
  #fits(c: Character, d: Desired): boolean {
    if (!d.look) return true
    const custom = c.appearance.describe()
    if (custom?.characterId === d.look.characterId) return true
    if (!this.#failures.has('appearance')) {
      this.#fail('appearance', new CharacterError('INVALID_APPEARANCE', custom
        ? `the appearance is for ${d.look.characterId}, not for ${custom.characterId}` : 'this character has no customization'))
    }
    return false
  }

  #syncAppearance(c: Character, d: Desired): Promise<void>[] {
    if (this.#source !== d.source.key || !this.#fits(c, d)) return []
    this.#syncStyle(c, d)
    const wanted = d.look?.parts ?? new Map<string, Keyed<string | null>>()
    const { remove, apply } = difference(this.#parts, wanted)
    const work: Promise<void>[] = []
    const fit = (slot: string, part: Keyed<string | null>, applied: () => void) => {
      if (this.#failures.has(`appearance:${slot}`)) return
      const flying = this.#fittings.get(slot)
      if (flying?.key === part.key) {
        work.push(flying.done)
        return
      }
      const fitting: Fitting = { ...part, done: Promise.resolve() }
      this.#fittings.set(slot, fitting)
      const current = () => {
        if (this.#fittings.get(slot) !== fitting) return false
        this.#fittings.delete(slot)
        return true
      }
      fitting.done = c.appearance.setPart(slot, part.value).then(() => {
        if (current()) applied()
      }, error => {
        if (current()) this.#fail('appearance', error, slot)
      })
      work.push(fitting.done)
    }
    // A slot that is no longer mentioned goes back to its default, also when a part for it is still on its way.
    for (const slot of new Set([...remove, ...[...this.#fittings.keys()].filter(slot => !wanted.has(slot))])) {
      const value = c.appearance.describe()?.slots[slot]?.default ?? null
      fit(slot, { key: `default ${value}`, value }, () => this.#parts.delete(slot))
    }
    const redo = [...this.#fittings].filter(([slot, f]) => wanted.has(slot) && wanted.get(slot)!.key !== f.key).map(([slot]) => slot)
    for (const slot of new Set([...apply, ...redo])) {
      const part = wanted.get(slot)!
      fit(slot, part, () => this.#parts.set(slot, part))
    }
    return work
  }

  #syncAssets(c: Character, d: Desired): Promise<void>[] {
    for (const [key, asset] of [...this.#assets]) {
      if (d.assets.has(key)) continue
      this.#assets.delete(key)
      if (asset.id === undefined) this.#strays.set(key, asset)
      else this.#unload(c, asset.id)
    }
    const work: Promise<void>[] = []
    for (const [key, entry] of d.assets) {
      if (this.#failures.has(`assets:${key}`)) continue
      const stray = this.#strays.get(key)
      if (stray) {
        this.#strays.delete(key)
        this.#assets.set(key, stray)
      }
      const asset = this.#assets.get(key) ?? this.#preload(c, key, entry)
      if (!asset.ready) work.push(asset.done)
    }
    return work
  }

  #preload(c: Character, key: string, entry: AccessoryAssetOptions | string): Asset {
    const asset: Asset = { id: typeof entry === 'string' ? undefined : entry?.id, ready: false, done: Promise.resolve() }
    this.#assets.set(key, asset)
    const wanted = () => c === this.#character && this.#assets.get(key) === asset
    const load = async () => {
      for (let tries = 1; ; tries++) {
        try {
          asset.id = await c.accessories.preload(entry)
          if (wanted()) {
            this.#retired.delete(asset.id)
            asset.ready = true
          } else if (c === this.#character && this.#strays.get(key) === asset) {
            this.#strays.delete(key)
            this.#unload(c, asset.id)
          }
          return
        } catch (error) {
          if (this.#strays.get(key) === asset) this.#strays.delete(key)
          if (!wanted()) return
          if (tries >= PRELOAD_TRIES || !this.#blockedByRetired(error, asset.id)) {
            this.#assets.delete(key)
            if (this.#desired.assets.has(key)) this.#fail('assets', error, key)
            return
          }
          this.#releaseRetired(c)
        }
      }
    }
    asset.done = load()
    return asset
  }

  #unload(c: Character, id: string) {
    if ([...this.#assets.values()].some(other => other.id === id)) return
    this.#retired.add(id)
    this.#attempt('assets', id, () => c.accessories.unload(id))
  }

  #blockedByRetired(error: unknown, id: string | undefined): boolean {
    if (isAbort(error)) return true
    if (!(error instanceof CharacterError) || error.code !== 'DUPLICATE_ID') return false
    return id === undefined ? this.#retired.size > 0 : this.#retired.has(id)
  }

  /** Takes away what still uses an unloaded asset, so that another asset can have its ID. */
  #releaseRetired(c: Character) {
    for (const [slot, { value }] of [...this.#accessories]) {
      if (!attachmentUses(value, this.#retired)) continue
      this.#accessories.delete(slot)
      this.#attempt('accessories', slot, () => c.accessories.unequip(slot))
    }
    for (const [activity, { value }] of [...this.#behaviors]) {
      if (!behaviorUses(value, this.#retired)) continue
      this.#behaviors.delete(activity)
      this.#attempt('behaviors', activity, () => c.behaviors.reset(activity))
    }
  }

  #syncBehaviors(c: Character, d: Desired) {
    const { remove, apply } = difference(this.#behaviors, d.behaviors)
    for (const activity of remove) {
      this.#behaviors.delete(activity)
      this.#attempt('behaviors', activity, () => c.behaviors.reset(activity))
    }
    for (const activity of apply) {
      if (this.#failures.has(`behaviors:${activity}`)) continue
      const { key, value } = d.behaviors.get(activity)!
      // An empty key marks it as touched, so that a half-applied one is reset later.
      this.#behaviors.set(activity, { key: '', value })
      this.#attempt('behaviors', activity, () => {
        c.behaviors.reset(activity)
        if (value.definition !== undefined) c.behaviors.override(activity, value.definition)
        if (value.patch !== undefined) c.behaviors.patch(activity, value.patch)
        this.#behaviors.set(activity, { key, value })
      })
    }
  }

  #syncAccessories(c: Character, d: Desired): Promise<void>[] {
    const { remove, apply } = difference(this.#accessories, d.accessories)
    const unequip = (slot: string) => {
      this.#equips.delete(slot)
      this.#accessories.delete(slot)
      this.#attempt('accessories', slot, () => c.accessories.unequip(slot))
    }
    for (const slot of new Set([...remove, ...[...this.#equips.keys()].filter(slot => !d.accessories.has(slot))])) unequip(slot)

    const redo = [...this.#equips].filter(([slot, equip]) => d.accessories.get(slot)?.key !== equip.key).map(([slot]) => slot)
    const work: Promise<void>[] = []
    for (const slot of new Set([...apply, ...redo])) {
      if (this.#failures.has(`accessories:${slot}`)) continue
      const { key, value } = d.accessories.get(slot)!
      const flying = this.#equips.get(slot)
      if (flying?.key === key) {
        work.push(flying.done)
        continue
      }
      if (value === null) {
        unequip(slot)
        this.#accessories.set(slot, { key, value })
        continue
      }
      if (value.id !== undefined) {
        for (const [other, held] of [...this.#accessories, ...this.#equips]) {
          if (held.value?.id === value.id) unequip(other)
        }
      }
      if (flying) this.#accessories.delete(slot)
      const equip: Equip = { key, value, done: Promise.resolve() }
      this.#equips.set(slot, equip)
      equip.done = c.accessories.equip(slot, value).then(() => {
        if (this.#equips.get(slot) !== equip) return
        this.#equips.delete(slot)
        this.#accessories.set(slot, { key, value })
      }, error => {
        if (this.#equips.get(slot) !== equip) return
        this.#equips.delete(slot)
        if (this.#desired.accessories.get(slot)?.key === key) this.#fail('accessories', error, slot)
      })
      work.push(equip.done)
    }
    return work
  }

  #attempt(step: SessionStep, key: string | undefined, fn: () => void) {
    try {
      fn()
    } catch (error) {
      this.#fail(step, error, key)
    }
  }

  #fail(step: SessionStep, error: unknown, key?: string) {
    if (isAbort(error) || this.#disposed) return
    const name = key === undefined ? step : `${step}:${key}`
    const failure: SessionFailure = {
      step, error: error instanceof Error ? error : new Error(String(error)), revision: this.#desiredRevision,
    }
    if (key !== undefined) failure.key = key
    this.#failures.delete(name)
    this.#failures.set(name, failure)
    this.#publish()
  }

  #event(event: RuntimeEvent) {
    for (const listener of [...this.#eventListeners]) this.#call(() => listener(event))
    if (event.type === 'error' && event.code === 'CONTEXT_LOST') this.#fail('context', new CharacterError(event.code, event.message))
  }

  #call(fn: () => void) {
    try {
      fn()
    } catch (error) {
      reportError(error)
    }
  }

  #phase(): SessionPhase {
    if (this.#disposed) return 'disposed'
    if (!this.#canvas) return 'idle'
    if (this.#failures.size > 0) return 'error'
    return this.#character && this.#appliedRevision > 0 && this.#source === this.#desired.source.key ? 'ready' : 'loading'
  }

  #take(): SessionSnapshot {
    const last = this.#snapshot?.failures ?? []
    const now = [...this.#failures.values()]
    const failures = now.length === last.length && now.every((failure, i) => failure === last[i]) ? last : now
    return {
      phase: this.#phase(),
      desiredRevision: this.#desiredRevision,
      appliedRevision: this.#appliedRevision,
      pending: this.#running && !this.#disposed,
      character: this.#character,
      failures,
      failure: failures[0] ?? null,
    }
  }

  #publish() {
    const next = this.#take()
    const last = this.#snapshot
    if ((Object.keys(next) as (keyof SessionSnapshot)[]).every(key => next[key] === last[key])) return
    this.#snapshot = next
    for (const listener of [...this.#listeners]) this.#call(listener)
  }
}

export function createCharacterSession(initial: CharacterState): CharacterSession {
  return new Session(initial, options => Character.create(options))
}
