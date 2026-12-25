import { Check, NAME, isRecord } from './check.js'
import { checkMorph } from './customization.js'
import { get } from './fetch.js'
import { parseMaterial } from './materials.js'
import { checkFinalUrl, manifestUrl, parseCatalog, parsePartManifest, parseParts, readManifest, type ParsedPart } from './package.js'
import { CharacterError, EXPRESSIONS, type Customization, type MaterialOverrides, type PartCatalog, type PartInfo } from './types.js'

const MAX_PART_BYTES = 64 * 1024 * 1024
/** So that going back and forth between parts, as an editor does, needs no network. */
const KEPT = 32
const REFERENCE = /^([A-Za-z0-9_.-]{1,64})(?:@([1-9][0-9]{0,5}))?$/

const check: Check = new Check('INVALID_APPEARANCE')

export interface LoadedPart {
  part: ParsedPart
  bytes: ArrayBuffer
  /** The revision a preset asked for, when it is another one. */
  wanted?: number
}

/** A look that is checked and has everything it needs, but is not shown yet. */
export interface Outfit {
  parts: Map<string, LoadedPart | null>
  morphs: Record<string, number>
  materials: MaterialOverrides
}

/** The numbers a character with these expressions has for those of the part, and the names it does not declare. */
export function renumber({ expressions, bindings }: Pick<ParsedPart, 'expressions' | 'bindings'>, own: string[]) {
  const names = (list: string[]) => [...EXPRESSIONS, ...list]
  const [from, to] = [names(expressions), names(own)]
  return {
    bindings: bindings.map(b => ({ ...b, face: to.indexOf(from[b.face]) })).filter(b => b.face >= 0),
    unknown: expressions.filter(name => !own.includes(name)),
  }
}

export function own<T>(record: Record<string, T>, key: string, what: string): T {
  if (!Object.hasOwn(record, key)) check.fail(`this character has no ${what} ${key}`)
  return record[key]
}

export function checkStyle(custom: Customization, style: { morphs?: unknown; materials?: unknown }): Pick<Outfit, 'morphs' | 'materials'> {
  const given = (value: unknown, where: string) => {
    if (value !== undefined && !isRecord(value)) check.fail(`${where} must be an object`)
    return Object.entries(value ?? {}).filter(([, v]) => v !== undefined)
  }
  const morphs = Object.fromEntries(Object.entries(custom.morphs).map(([key, def]) => [key, def.default]))
  for (const [key, value] of given(style.morphs, 'morphs')) morphs[key] = checkMorph(own(custom.morphs, key, 'morph'), value, `morphs.${key}`, check)
  const materials: MaterialOverrides = {}
  for (const [key, value] of given(style.materials, 'materials')) {
    own(custom.materials, key, 'material')
    materials[key] = parseMaterial(value, `materials.${key}`, check)
  }
  return { morphs, materials }
}

async function readJson(url: URL, signal?: AbortSignal): Promise<{ value: unknown; final: string }> {
  const response = await get(url.href, signal)
  return { value: await readManifest(response, url.href), final: response.url }
}

async function readParts(catalog: string | PartCatalog | undefined, signal?: AbortSignal): Promise<Map<string, URL>> {
  if (catalog === undefined) return new Map()
  if (typeof catalog !== 'string') return parseParts(catalog.parts, 'catalog.parts', path => manifestUrl(path))
  const url = manifestUrl(catalog)
  const { value, final } = await readJson(url, signal)
  checkFinalUrl(final, url)
  return parseCatalog(value, url)
}

async function readPart(id: string, url: URL, signal?: AbortSignal): Promise<ParsedPart> {
  const { value, final } = await readJson(url, signal)
  checkFinalUrl(final, url)
  const part = parsePartManifest(value, url)
  if (part.id !== id) throw new CharacterError('INVALID_PACKAGE', `${url.href}: the ID is ${part.id}, but the catalog says ${id}`)
  return part
}

/** What an editor shows of the parts in a catalog. It reads every part.json, but no model. */
export async function listParts(catalog: string | PartCatalog, options: { signal?: AbortSignal } = {}): Promise<PartInfo[]> {
  const parts = await readParts(catalog, options.signal)
  return Promise.all([...parts].map(async ([id, url]) => {
    const { expressions: _, bindings: _bindings, under: _under, raise: _raise, model: _model, ...info } = await readPart(id, url, options.signal)
    return info
  }))
}

/** The parts of a catalog. A preset only names IDs, so that it cannot make a host load anything else. */
export class PartLibrary {
  readonly #catalog: string | PartCatalog | undefined
  #urls: Promise<Map<string, URL>> | undefined
  readonly #kept = new Map<string, Omit<LoadedPart, 'wanted'>>()

  constructor(catalog: string | PartCatalog | undefined) {
    if (catalog !== undefined && typeof catalog !== 'string' && !isRecord(catalog)) {
      throw new TypeError('catalog must be a URL string or an object with parts')
    }
    this.#catalog = typeof catalog === 'string' || catalog === undefined ? catalog : { parts: { ...catalog.parts } }
  }

  async load(custom: Customization, slot: string, reference: unknown, signal?: AbortSignal): Promise<LoadedPart | null> {
    const def = own(custom.slots, slot, 'slot')
    if (reference === null) {
      if (def.required) check.fail(`the slot ${slot} cannot be empty`)
      return null
    }
    const match = typeof reference === 'string' ? REFERENCE.exec(reference) : null
    if (!match) check.fail(`parts.${slot} must be the ID of a part or null`)
    const [, id, revision] = match
    const found = await this.#read(id, signal)
    const { part } = found
    if (part.family !== custom.family || part.slot !== slot) {
      throw new CharacterError('INCOMPATIBLE_PART',
        `the part ${id} is for the slot ${part.slot} of ${part.family}, not for the slot ${slot} of ${custom.family}`)
    }
    return revision !== undefined && Number(revision) !== part.revision ? { ...found, wanted: Number(revision) } : found
  }

  /** The look a preset asks for, or the default one. A preset of version 1 knows nothing of parts. */
  async prepare(custom: Customization | undefined, preset: unknown, signal?: AbortSignal): Promise<Outfit> {
    const given = checkPreset(custom ?? null, preset)
    if (!custom) return { parts: new Map(), morphs: {}, materials: {} }
    const parts = await Promise.all(Object.entries(custom.slots).map(async ([slot, def]) => {
      const wanted = Object.hasOwn(given.parts, slot) && given.parts[slot] !== undefined ? given.parts[slot] : def.default
      return [slot, await this.load(custom, slot, wanted, signal)] as const
    }))
    signal?.throwIfAborted()
    return { parts: new Map(parts), morphs: given.morphs, materials: given.materials }
  }

  async #read(id: string, signal?: AbortSignal): Promise<Omit<LoadedPart, 'wanted'>> {
    const kept = this.#kept.get(id)
    if (kept) {
      this.#kept.delete(id)
      this.#kept.set(id, kept)
      return kept
    }
    // Shared by requests that can be cancelled one by one, so it takes no signal.
    this.#urls ??= readParts(this.#catalog).catch(error => {
      this.#urls = undefined
      throw error
    })
    const url = (await this.#urls).get(id)
    signal?.throwIfAborted()
    if (!url) {
      throw new CharacterError('UNKNOWN_PART', `the part ${id} is not in the catalog${this.#catalog === undefined ? ', because there is no catalog' : ''}`)
    }
    const part = await readPart(id, url, signal)
    const bytes = await (await get(part.model, signal, url)).arrayBuffer()
    if (bytes.byteLength > MAX_PART_BYTES) throw new CharacterError('UNSUPPORTED_MODEL', `the part ${id} is larger than 64 MB`)
    const found = { part, bytes }
    this.#kept.set(id, found)
    if (this.#kept.size > KEPT) this.#kept.delete(this.#kept.keys().next().value!)
    return found
  }
}

/** Checks a preset without loading anything. The accessories are left to the accessory controller. */
export function checkPreset(custom: Customization | null, preset: unknown): Pick<Outfit, 'morphs' | 'materials'> & { parts: Record<string, unknown> } {
  const none = { parts: {}, morphs: {}, materials: {} }
  if (preset === undefined || (isRecord(preset) && preset.version === 1)) return custom ? { ...none, ...checkStyle(custom, {}) } : none
  const p = check.record(preset, 'preset', ['version', 'characterId', 'parts', 'morphs', 'materials', 'accessories'])
  if (p.version !== 2) check.fail('preset.version must be 1 or 2')
  check.text(p.characterId, 'preset.characterId', NAME)
  if (!custom) check.fail('this character has no customization')
  if (p.characterId !== custom.characterId) check.fail(`the preset is for ${String(p.characterId)}, not for ${custom.characterId}`)
  if (p.parts !== undefined && !isRecord(p.parts)) check.fail('preset.parts must be an object')
  for (const slot of Object.keys(p.parts ?? {})) own(custom.slots, slot, 'slot')
  return { parts: p.parts ?? {}, ...checkStyle(custom, p) }
}
