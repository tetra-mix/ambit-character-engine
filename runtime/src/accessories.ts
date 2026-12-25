import type { AssetDefaults } from './behaviors.js'
import { Check, NAME, isRecord } from './check.js'
import { checkFinalUrl, isPackage, manifestUrl, parseAccessoryManifest } from './package.js'
import {
  CharacterError,
  type AccessoryAssetOptions, type AccessoryCompatibility, type AccessoryController, type AccessoryEquipOptions, type AccessoryFit,
  type AppearancePreset, type AttachmentDynamics,
  type AttachmentInfo, type AttachmentOptions, type AttachmentTransition, type FollowMode, type MaterialOverride,
  type MaterialOverrides, type Transform, type WarningCode,
} from './types.js'
import { encodeDynamics, parseDynamics } from './dynamics.js'
import { encodeMaterials, materialIndex, mergeMaterial, parseMaterial, parseMaterials } from './materials.js'
import type { Runtime, TransformArray } from './wasm.js'

const FOLLOW: FollowMode[] = ['rigid', 'deform']
const TRANSITIONS: AttachmentTransition[] = ['instant', 'pop', 'scale']
const MAX_ASSET_BYTES = 64 * 1024 * 1024
const MAX_BASE = 16
const MAX_COVERS = 8
const EQUIP_KEYS = ['asset', 'anchor', 'transform', 'followMode', 'transition', 'visible', 'materials', 'dynamics']
const ATTACH_KEYS = ['model', 'asset', 'id', 'anchor', 'slot', 'transform', 'followMode', 'visible', 'transition', 'materials',
  'dynamics'] as const

const check: Check = new Check('INVALID_ATTACHMENT')

type Full = Required<Transform>

export interface Defaults {
  anchor?: string
  slot?: string
  transform?: Transform
  followMode?: FollowMode
  fit?: Required<AccessoryFit>
  dynamics?: AttachmentDynamics
  covers?: string[]
}

interface Asset {
  id: string
  url: string | null
  within?: URL
  key: string
  defaults: Defaults
  held: boolean
  handle?: number
  loading?: Promise<void>
  abort?: AbortController
}

interface Attachment {
  id: string
  num: number
  asset: string | null
  handle: number
  anchor: string
  slot: string | null
  transform: Full
  followMode: FollowMode
  visible: boolean
  materials: MaterialOverrides
  own: Own
}

interface Own {
  anchor?: string
  transform?: Transform
  followMode?: FollowMode
  dynamics?: AttachmentDynamics | null
}

export interface Plan {
  id: string
  asset?: Asset
  model?: string | ArrayBuffer
  anchor: string
  slot: string | null
  transform: Full
  followMode: FollowMode
  visible: boolean
  transition: AttachmentTransition
  materials: MaterialOverrides
  dynamics?: AttachmentDynamics | null
  own: Own
}

interface Request {
  slot: string | null
  abort: AbortController
}

export interface Host {
  alive(): void
  destroyed(): boolean
  lost(): boolean
  changed(): void
  warn(code: WarningCode, message: string): void
  fetchBytes(url: string, signal: AbortSignal, within?: URL): Promise<ArrayBuffer>
  fetchJson(url: string, signal: AbortSignal): Promise<{ value: unknown; url: string }>
}

function abortError(message: string): DOMException {
  return new DOMException(message, 'AbortError')
}

function identity(): Full {
  return { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }
}

function toArray(t: Full): TransformArray {
  return [...t.position, ...t.rotation, ...t.scale]
}

function parseTransform(value: unknown, where: string): Transform {
  const t = check.record(value, where, ['position', 'rotation', 'scale'])
  const out: Transform = {}
  if (t.position !== undefined) out.position = check.vector(t.position, `${where}.position`)
  if (t.rotation !== undefined) out.rotation = check.quaternion(t.rotation, `${where}.rotation`)
  if (t.scale !== undefined) out.scale = check.vector(t.scale, `${where}.scale`, 0, 100, true)
  return out
}

function parseDefaults(o: Record<string, unknown>, where: string): Defaults {
  const out: Defaults = {}
  if (o.anchor !== undefined) out.anchor = check.text(o.anchor, `${where}.anchor`)
  if (o.slot !== undefined) out.slot = check.text(o.slot, `${where}.slot`, NAME)
  if (o.transform !== undefined) out.transform = parseTransform(o.transform, `${where}.transform`)
  if (o.followMode !== undefined) out.followMode = check.oneOf(o.followMode, `${where}.followMode`, FOLLOW)
  return out
}

function parseFit(value: unknown, where: string): Required<AccessoryFit> {
  const f = check.record(value, where, ['measurement', 'reference', 'referenceHeight', 'minScale', 'maxScale'])
  const minScale = f.minScale === undefined ? 0.5 : check.number(f.minScale, `${where}.minScale`, 0.1, 10)
  const maxScale = f.maxScale === undefined ? 2 : check.number(f.maxScale, `${where}.maxScale`, minScale, 10)
  return {
    measurement: check.text(f.measurement, `${where}.measurement`, NAME),
    reference: check.number(f.reference, `${where}.reference`, 0, 1e6, true),
    referenceHeight: check.number(f.referenceHeight, `${where}.referenceHeight`, 0, 1e6, true),
    minScale,
    maxScale,
  }
}

function parseCovers(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_COVERS) check.fail(`${where} must be an array of up to ${MAX_COVERS} names`)
  return value.map((name, i) => check.text(name, `${where}[${i}]`, NAME))
}

function parseModel(value: unknown, where: string): string | ArrayBuffer {
  if (value instanceof ArrayBuffer) return value
  if (typeof value !== 'string' || value === '') check.fail(`${where} must be a URL string or an ArrayBuffer`)
  return value
}

export function parseAsset(source: unknown, where: string): { id: string; model: string | ArrayBuffer; defaults: Defaults } {
  const o = check.record(source, where, ['id', 'model', 'anchor', 'slot', 'transform', 'followMode', 'fit', 'dynamics', 'covers'])
  const id = check.text(o.id, `${where}.id`)
  const model = parseModel(o.model, `${where}.model`)
  const defaults = parseDefaults(o, where)
  if (o.fit !== undefined) defaults.fit = parseFit(o.fit, `${where}.fit`)
  if (o.dynamics !== undefined) defaults.dynamics = parseDynamics(o.dynamics, `${where}.dynamics`, check)
  if (o.covers !== undefined) defaults.covers = parseCovers(o.covers, `${where}.covers`)
  return { id, model, defaults }
}

function copy<T>(value: T): T {
  return structuredClone(value)
}

export class Accessories implements AccessoryController {
  readonly #assets = new Map<string, Asset>()
  readonly #attachments = new Map<string, Attachment>()
  readonly #pending = new Map<string, Request>()
  readonly #manifests = new Set<AbortController>()
  #nextId = 1
  #nextNum = 1

  constructor(private readonly runtime: Runtime, private readonly host: Host) {}

  behaviorAsset(id: string, where: string): AssetDefaults {
    const asset = this.#ready(id)
    if (!asset) throw new CharacterError('UNKNOWN_ASSET', `${where}: asset ${id} has not been preloaded`)
    const { anchor, transform, followMode, dynamics } = asset.defaults
    return { handle: asset.handle!, anchor, transform, followMode, dynamics, materials: this.runtime.materials(asset.handle!) }
  }

  async preload(options: AccessoryAssetOptions | string): Promise<string> {
    this.host.alive()
    let source = options as unknown
    let base: string | undefined
    let within: URL | undefined
    if (typeof options === 'string') {
      base = new URL(options, document.baseURI).href
      const controller = new AbortController()
      this.#manifests.add(controller)
      let fetched
      try {
        fetched = await this.host.fetchJson(base, controller.signal)
        controller.signal.throwIfAborted()
      } finally {
        this.#manifests.delete(controller)
      }
      source = fetched.value
      if (isPackage(source)) {
        within = manifestUrl(options)
        checkFinalUrl(fetched.url, within)
        source = parseAccessoryManifest(source, within)
      } else {
        const o = check.record(source, options,
          ['version', 'id', 'model', 'anchor', 'slot', 'transform', 'followMode', 'fit', 'dynamics', 'covers'])
        if (o.version !== 1) check.fail(`${options}: version must be 1`)
        const { version: _, ...rest } = o
        source = rest
      }
    }
    const parsed = parseAsset(source, 'options')
    const { id, defaults } = parsed
    let { model } = parsed
    if (base && typeof model === 'string') model = new URL(model, base).href
    const url = typeof model === 'string' ? model : null
    const key = JSON.stringify([url, defaults])

    const existing = this.#assets.get(id)
    if (existing && !existing.held && !existing.loading && existing.handle !== undefined && (url === null || existing.key !== key)) {
      // Only a leaving transition may still show an unloaded asset. It does not keep the ID from its successor.
      this.runtime.dropLeaving(existing.handle)
    }
    if (existing && !existing.loading && existing.handle !== undefined && !this.runtime.assetAlive(existing.handle)) {
      this.#assets.delete(id)
    } else if (existing) {
      if (url === null || existing.key !== key) {
        throw new CharacterError('DUPLICATE_ID', `asset ${id} is already loaded with different options`)
      }
      if (!existing.held && existing.handle !== undefined) this.runtime.holdAsset(existing.handle, true)
      existing.held = true
      await existing.loading
      return id
    }

    const abort = new AbortController()
    const asset: Asset = { id, url, within, key, defaults, held: true, abort }
    this.#assets.set(id, asset)
    asset.loading = (async () => {
      try {
        const bytes = await this.#bytes(model, abort.signal, within)
        if (abort.signal.aborted) throw abort.signal.reason
        this.host.alive()
        asset.handle = this.#load(bytes, defaults, true, id)
      } catch (error) {
        if (this.#assets.get(id) === asset) this.#assets.delete(id)
        throw error
      } finally {
        asset.loading = undefined
        asset.abort = undefined
      }
    })()
    await asset.loading
    return id
  }

  unload(assetId: string): void {
    this.host.alive()
    const asset = this.#assets.get(assetId)
    if (!asset) return
    if (asset.loading) {
      asset.abort?.abort(abortError(`unload(${assetId}) cancelled the preload.`))
      this.#assets.delete(assetId)
      return
    }
    asset.held = false
    this.runtime.holdAsset(asset.handle!, false)
    if (!this.runtime.assetAlive(asset.handle!)) this.#assets.delete(assetId)
  }

  async attach(options: AttachmentOptions): Promise<string> {
    this.host.alive()
    const plan = this.#plan(options, 'options', 'instant')
    const { id, slot, model } = plan
    const abort = new AbortController()
    if (slot !== null) this.#cancelSlot(slot)
    this.#pending.set(id, { slot, abort })
    let handle = plan.asset?.handle
    try {
      if (model !== undefined) {
        const bytes = await this.#bytes(model, abort.signal)
        if (abort.signal.aborted) throw abort.signal.reason
        this.host.alive()
        handle = this.#load(bytes, {}, false, '')
      }
      if (abort.signal.aborted) throw abort.signal.reason
      this.host.alive()
      this.#commit(plan, handle!)
      this.host.changed()
      return id
    } catch (error) {
      if (model !== undefined && handle !== undefined && !this.host.destroyed()) this.runtime.holdAsset(handle, false)
      throw error
    } finally {
      if (this.#pending.get(id)?.abort === abort) this.#pending.delete(id)
    }
  }

  equip(slot: string, options: AttachmentOptions): Promise<string> {
    try {
      this.host.alive()
      check.text(slot, 'slot', NAME)
      if (isRecord(options) && options.slot !== undefined && options.slot !== slot) {
        check.fail(`options.slot ${String(options.slot)} does not match slot ${slot}`)
      }
    } catch (error) {
      return Promise.reject(error)
    }
    return this.attach({ ...options, slot })
  }

  detach(id: string): boolean {
    this.host.alive()
    if (this.#pending.has(id)) {
      this.#cancel(id, `detach(${id}) cancelled the request.`)
      return true
    }
    const a = this.#attachments.get(id)
    if (!a) return false
    this.runtime.detach(a.num)
    this.#attachments.delete(id)
    this.host.changed()
    return true
  }

  unequip(slot: string): boolean {
    this.host.alive()
    let found = false
    for (const [id, request] of this.#pending) {
      if (request.slot === slot) found = this.detach(id) || found
    }
    for (const [id, a] of this.#attachments) {
      if (a.slot === slot) found = this.detach(id) || found
    }
    return found
  }

  setVisible(id: string, visible: boolean): boolean {
    this.host.alive()
    check.boolean(visible, 'visible')
    const a = this.#attachments.get(id)
    if (!a) return false
    a.visible = visible
    this.runtime.setVisible(a.num, visible)
    this.host.changed()
    return true
  }

  setTransform(id: string, transform: Transform): boolean {
    this.host.alive()
    const t = parseTransform(transform, 'transform')
    const a = this.#attachments.get(id)
    if (!a) return false
    a.transform = { ...a.transform, ...t }
    a.own.transform = { ...a.own.transform, ...t }
    const mask = (t.position ? 1 : 0) | (t.rotation ? 2 : 0) | (t.scale ? 4 : 0)
    this.runtime.setTransform(a.num, mask, toArray(a.transform))
    this.host.changed()
    return true
  }

  setMaterial(id: string, material: string, override: MaterialOverride): boolean {
    this.host.alive()
    const o = parseMaterial(override, 'override', check)
    const a = this.#attachments.get(id)
    if (!a) return false
    const names = this.runtime.materials(a.handle)
    materialIndex(names, material, 'material')
    const next = mergeMaterial(a.materials, material, o, check)
    this.runtime.setMaterials(a.num, encodeMaterials(next, names, 'material'))
    a.materials = next
    this.host.changed()
    return true
  }

  resetMaterial(id: string, material?: string): boolean {
    this.host.alive()
    const a = this.#attachments.get(id)
    if (!a) return false
    const names = this.runtime.materials(a.handle)
    const next = material === undefined ? {} : { ...a.materials }
    if (material !== undefined) {
      materialIndex(names, material, 'material')
      delete next[material]
    }
    this.runtime.setMaterials(a.num, encodeMaterials(next, names, 'material'))
    a.materials = next
    this.host.changed()
    return true
  }

  get(id: string): AttachmentInfo | undefined {
    this.host.alive()
    const a = this.#attachments.get(id)
    return a && this.#info(a)
  }

  list(): AttachmentInfo[] {
    this.host.alive()
    return [...this.#attachments.values()].map(a => this.#info(a))
  }

  clear(): void {
    this.host.alive()
    for (const id of [...this.#pending.keys()]) this.#cancel(id, 'clear() cancelled the request.')
    for (const id of [...this.#attachments.keys()]) this.detach(id)
  }

  checkCompatibility(assetId: string): AccessoryCompatibility {
    this.host.alive()
    const asset = this.#ready(check.text(assetId, 'assetId'))
    if (!asset) throw new CharacterError('UNKNOWN_ASSET', `asset ${assetId} has not been preloaded`)
    const { status, scale } = this.runtime.compatibility(asset.handle!)
    const fit = asset.defaults.fit
    const out: AccessoryCompatibility = { status, missingAnchors: [], missingMeasurements: [], warnings: [], scale }
    if (status === 'incompatible') {
      out.missingAnchors.push(asset.defaults.anchor ?? '')
      out.warnings.push(`this model has no anchor ${asset.defaults.anchor}`)
      out.scale = null
    }
    if (fit && !this.runtime.hasMeasurement(fit.measurement)) {
      out.missingMeasurements.push(fit.measurement)
      out.warnings.push(`this character does not define ${fit.measurement}; the asset is scaled by height only`)
    }
    return out
  }

  exportAppearance(): AppearancePreset {
    this.host.alive()
    const accessories: Record<string, AccessoryEquipOptions> = {}
    for (const a of this.#attachments.values()) {
      if (a.slot === null || a.asset === null) continue
      const item: AccessoryEquipOptions = { asset: a.asset, ...copy(a.own) }
      if (!a.visible) item.visible = false
      if (Object.keys(a.materials).length) item.materials = copy(a.materials)
      accessories[a.slot] = item
    }
    return { version: 1, accessories }
  }

  async applyAppearance(preset: AppearancePreset): Promise<void> {
    this.host.alive()
    let plans: Plan[]
    try {
      const p = check.record(preset, 'preset', ['version', 'accessories'])
      if (p.version !== 1) check.fail('preset.version must be 1')
      plans = this.planAppearance(p.accessories)
    } catch (error) {
      if (!(error instanceof CharacterError)) throw error
      throw new CharacterError('INVALID_APPEARANCE', `the preset was rejected: ${error.message}`, { cause: error })
    }
    this.wear(plans)
  }

  /** Takes the result of planAppearance, which has checked everything. */
  wear(plans: Plan[]) {
    for (const [id, request] of [...this.#pending]) {
      if (request.slot !== null) this.#cancel(id, 'appearance.apply() replaced this request.')
    }
    const slots = new Set(plans.map(plan => plan.slot))
    for (const a of [...this.#attachments.values()]) {
      if (a.slot !== null && !slots.has(a.slot)) {
        this.runtime.detach(a.num)
        this.#attachments.delete(a.id)
      }
    }
    for (const plan of plans) this.#commit(plan, plan.asset!.handle!)
    this.host.changed()
  }

  planAppearance(accessories: unknown): Plan[] {
    if (!isRecord(accessories)) check.fail('preset.accessories must be an object')
    const entries = Object.entries(accessories)
    const kept = [...this.#attachments.values()].filter(a => a.slot === null).length
    if (kept + entries.length > MAX_BASE) {
      throw new CharacterError('LIMIT_EXCEEDED', `the preset and the attachments without a slot come to more than ${MAX_BASE}`)
    }
    const anchors = this.runtime.anchors()
    return entries.map(([slot, value]) => {
      const where = `preset.accessories.${slot}`
      check.text(slot, `${where} slot`, NAME)
      const o = check.record(value, where, EQUIP_KEYS)
      if (o.asset === undefined) check.fail(`${where}.asset is required`)
      const plan = this.#plan({ ...o, slot }, where, 'instant')
      if (!anchors.includes(plan.anchor)) throw new CharacterError('UNKNOWN_ANCHOR', `${where}: this model has no anchor ${plan.anchor}`)
      return plan
    })
  }

  destroy() {
    for (const id of [...this.#pending.keys()]) this.#cancel(id, 'The character was destroyed.')
    for (const manifest of this.#manifests) manifest.abort(abortError('The character was destroyed.'))
    for (const asset of this.#assets.values()) asset.abort?.abort(abortError('The character was destroyed.'))
  }

  #plan(options: unknown, where: string, transitionDefault: AttachmentTransition): Plan {
    const o = check.record(options, where, ATTACH_KEYS)
    if ((o.model === undefined) === (o.asset === undefined)) check.fail(`${where} needs exactly one of model and asset`)
    const given = parseDefaults(o, where)
    const visible = o.visible === undefined ? true : check.boolean(o.visible, `${where}.visible`)
    const transition = o.transition === undefined ? transitionDefault : check.oneOf(o.transition, `${where}.transition`, TRANSITIONS)
    const materials = o.materials === undefined ? {} : parseMaterials(o.materials, `${where}.materials`, check)
    const dynamics = o.dynamics === undefined || o.dynamics === null ? o.dynamics : parseDynamics(o.dynamics, `${where}.dynamics`, check)
    const model = o.model === undefined ? undefined : parseModel(o.model, `${where}.model`)
    let asset: Asset | undefined
    if (o.asset !== undefined) {
      asset = this.#ready(check.text(o.asset, `${where}.asset`))
      if (!asset) throw new CharacterError('UNKNOWN_ASSET', `asset ${String(o.asset)} has not been preloaded`)
      encodeMaterials(materials, this.runtime.materials(asset.handle!), `${where}.materials`)
    }
    const defaults = asset?.defaults ?? {}
    const anchor = given.anchor ?? defaults.anchor
    if (!anchor) check.fail(`${where}.anchor is required when the asset has no anchor`)
    const id = o.id === undefined ? this.#freshId() : check.text(o.id, `${where}.id`)
    if (this.#attachments.has(id) || this.#pending.has(id)) {
      throw new CharacterError('DUPLICATE_ID', `attachment ${id} already exists`)
    }
    const own: Own = {}
    if (given.anchor !== undefined) own.anchor = given.anchor
    if (given.transform !== undefined) own.transform = given.transform
    if (given.followMode !== undefined) own.followMode = given.followMode
    if (dynamics !== undefined) own.dynamics = dynamics
    return {
      id, asset, model, anchor, slot: given.slot ?? defaults.slot ?? null,
      transform: { ...identity(), ...defaults.transform, ...given.transform },
      followMode: given.followMode ?? defaults.followMode ?? 'rigid',
      visible, transition, materials, dynamics: dynamics === undefined ? defaults.dynamics : dynamics, own,
    }
  }

  #commit(plan: Plan, handle: number) {
    const { id, asset, anchor, slot, transform, followMode, visible, materials, own } = plan
    const num = this.#nextNum++
    const status = this.runtime.attach(num, handle, anchor, slot ?? '', FOLLOW.indexOf(followMode), visible,
      TRANSITIONS.indexOf(plan.transition), toArray(transform), encodeDynamics(plan.dynamics),
      encodeMaterials(materials, this.runtime.materials(handle), 'options.materials'))
    if (status !== 0) {
      const code = status === 6 ? 'UNKNOWN_ANCHOR' : status === 7 ? 'UNKNOWN_ASSET' : 'LIMIT_EXCEEDED'
      throw new CharacterError(code, code === 'UNKNOWN_ANCHOR' ? `this model has no anchor ${anchor}` :
        code === 'UNKNOWN_ASSET' ? 'the asset is no longer loaded' : 'more than 16 attachments')
    }
    if (slot !== null) {
      for (const [other, a] of this.#attachments) {
        if (a.slot === slot) this.#attachments.delete(other)
      }
    }
    this.#attachments.set(id, { id, num, asset: asset?.id ?? null, handle, anchor, slot, transform, followMode, visible,
      materials, own })
    const fit = asset?.defaults.fit
    if (fit && !this.runtime.hasMeasurement(fit.measurement)) {
      this.host.warn('MEASUREMENT_MISSING',
        `asset ${asset!.id} fits to ${fit.measurement}, which this character does not define; it is scaled by height only`)
    }
  }

  #cancelSlot(slot: string) {
    for (const [other, request] of this.#pending) {
      if (request.slot === slot) this.#cancel(other, `A newer request for slot ${slot} replaced this one.`)
    }
  }

  #info(a: Attachment): AttachmentInfo {
    return {
      id: a.id, asset: a.asset, anchor: a.anchor, slot: a.slot, transform: copy(a.transform),
      followMode: a.followMode, visible: a.visible, shown: this.runtime.shown(a.num), materials: copy(a.materials),
    }
  }

  #ready(id: string): Asset | undefined {
    const asset = this.#assets.get(id)
    return asset && asset.held && !asset.loading && asset.handle !== undefined ? asset : undefined
  }

  #freshId(): string {
    let id: string
    do id = `attachment-${this.#nextId++}`
    while (this.#attachments.has(id) || this.#pending.has(id))
    return id
  }

  #cancel(id: string, message: string) {
    this.#pending.get(id)?.abort.abort(abortError(message))
    this.#pending.delete(id)
  }

  async #bytes(model: string | ArrayBuffer, signal: AbortSignal, within?: URL): Promise<ArrayBuffer> {
    const bytes = typeof model === 'string' ? await this.host.fetchBytes(model, signal, within) : model
    if (bytes.byteLength > MAX_ASSET_BYTES) throw new CharacterError('UNSUPPORTED_MODEL', 'accessory is larger than 64 MB')
    return bytes
  }

  #load(bytes: ArrayBuffer, defaults: Defaults, held: boolean, key: string): number {
    const t: Full = { ...identity(), ...defaults.transform }
    const out = this.runtime.loadAsset(bytes, key, defaults.anchor ?? '', FOLLOW.indexOf(defaults.followMode ?? 'rigid'),
      toArray(t), defaults.fit ?? null, defaults.covers ?? [], held)
    if (!out.ok) throw new CharacterError(out.code, out.message)
    if (!out.uploaded && !this.host.lost()) {
      this.runtime.holdAsset(out.handle, false)
      throw new CharacterError('WEBGL_UNAVAILABLE', 'the accessory could not be uploaded to the GPU')
    }
    return out.handle
  }
}
