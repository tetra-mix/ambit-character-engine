import { parseAsset, type Defaults } from './accessories.js'
import { isRecord } from './check.js'
import { parseConfig, type ParsedConfig } from './config.js'
import { parseCustomization } from './customization.js'
import {
  checkFinalUrl, isPackage, parseAccessoryManifest, parseCharacterManifest, parsePartManifest, type ParsedPart,
} from './package.js'
import { renumber } from './parts.js'
import { readLimited } from './read.js'
import {
  CharacterError,
  type Customization, type ErrorCode, type ValidationIssue, type ValidationKind, type ValidationOptions, type ValidationReport, type WarningCode,
} from './types.js'
import { Runtime, type Inspection } from './wasm.js'

const MAX_JSON_BYTES = 1024 * 1024
const MAX_ASSET_BYTES = 64 * 1024 * 1024
const MAX_MODEL_BYTES = 256 * 1024 * 1024

interface Checked {
  kind: ValidationKind
  config?: ParsedConfig
  inspection?: Inspection
  defaults?: Defaults
  customization?: Customization
  part?: ParsedPart
}

class Issues {
  readonly list: ValidationIssue[] = []

  constructor(private readonly prefix: string) {}

  error(code: ErrorCode, message: string, path?: string) {
    this.list.push({ severity: 'error', code, message, ...this.at(path) })
  }

  warning(code: WarningCode, message: string, path?: string) {
    this.list.push({ severity: 'warning', code, message, ...this.at(path) })
  }

  async attempt<T>(path: string | undefined, fn: () => T | Promise<T>): Promise<T | undefined> {
    try {
      return await fn()
    } catch (error) {
      if (error instanceof CharacterError) this.error(error.code, error.message, path)
      else this.error('FETCH_FAILED', error instanceof Error ? error.message : String(error), path)
      return undefined
    }
  }

  private at(path?: string): { path?: string } {
    const full = [this.prefix, path].filter(Boolean).join('.')
    return full ? { path: full } : {}
  }
}

function absolute(url: string): string {
  return new URL(url, (globalThis as { document?: Document }).document?.baseURI).href
}

interface Fetched {
  bytes: ArrayBuffer
  final: string
}

/** With `within`, a redirect must not leave the directory of that package, as in the loader. */
async function read(url: string, limit: number, code: ErrorCode, within?: URL): Promise<Fetched> {
  const response = await fetch(url)
  try {
    if (!response.ok) throw new CharacterError('FETCH_FAILED', `Fetching ${url} returned ${response.status}`)
    if (within) checkFinalUrl(response.url, within)
  } catch (error) {
    await response.body?.cancel()
    throw error
  }
  const tooLarge = () => new CharacterError(code, `${url} is larger than ${limit / 1024 / 1024} MiB`)
  return { bytes: await readLimited(response, limit, tooLarge), final: response.url }
}

async function readJson(url: string, code: ErrorCode, within?: URL): Promise<unknown> {
  const { bytes, final } = await read(url, MAX_JSON_BYTES, code, within)
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    throw new CharacterError(code, `${url} is not valid JSON`, { cause: error })
  }
  // Only the content tells whether it is a package.
  if (final !== url && isPackage(value)) checkFinalUrl(final, new URL(url))
  return value
}

function kindOf(value: unknown): ValidationKind {
  if (isPackage(value)) {
    const { kind } = value as { kind?: unknown }
    return kind === 'accessory' || kind === 'part' ? kind : 'character'
  }
  return isRecord(value) && 'model' in value ? 'accessory' : 'config'
}

function inspect(runtime: Runtime, bytes: ArrayBuffer, config: ParsedConfig, issues: Issues): Inspection {
  const result = runtime.inspect(bytes, config)
  for (const w of result.warnings) issues.warning(w.code, w.message, 'model')
  if (!result.ok) issues.error(result.code, result.message, 'model')
  return result
}

async function check(source: unknown, runtime: Runtime, issues: Issues): Promise<Checked> {
  let url: string | undefined
  let value = source
  if (typeof source === 'string') {
    url = absolute(source)
    value = await issues.attempt(undefined, () => readJson(url!, 'INVALID_PACKAGE'))
    if (value === undefined) return { kind: /accessor/i.test(source) ? 'accessory' : /character/i.test(source) ? 'character' : 'config' }
  }
  const kind = kindOf(value)
  const manifest = new URL(url ?? absolute(`./${kind}.json`))

  if (kind === 'config') return { kind, config: await issues.attempt('config', () => parseConfig(value)) }

  if (kind === 'character') {
    const m = await issues.attempt(undefined, () => parseCharacterManifest(value, manifest))
    if (!m) return { kind }
    const config = await issues.attempt('config', async () =>
      parseConfig(typeof m.config === 'string' ? await readJson(m.config, 'INVALID_CONFIG', manifest) : m.config))
    const file = await issues.attempt('model', () => read(m.model, MAX_MODEL_BYTES, 'UNSUPPORTED_MODEL', manifest))
    const customization = await issues.attempt('customization', async () => {
      const c = m.customization
      if (c === undefined) return undefined
      return parseCustomization(typeof c === 'string' ? await readJson(c, 'INVALID_PACKAGE', manifest) : c, m.id)
    })
    if (customization && config) measured(customization, config, issues)
    if (!file) return { kind, config, customization }
    return { kind, config, customization, inspection: inspect(runtime, file.bytes, config ?? parseConfig(undefined), issues) }
  }

  if (kind === 'part') {
    const part = await issues.attempt(undefined, () => parsePartManifest(value, manifest))
    const file = part && await issues.attempt('model', () => read(part.model, MAX_ASSET_BYTES, 'UNSUPPORTED_MODEL', manifest))
    if (!file) return { kind, part }
    const inspection = inspect(runtime, file.bytes, { ...parseConfig(undefined), bindings: part.bindings }, issues)
    if (inspection.ok) {
      for (const { place, hide, show } of part.under) {
        for (const name of [...hide, ...show]) {
          if (!inspection.nodes.includes(name)) issues.error('INVALID_PACKAGE', `the model has no node ${name} with a mesh`, `under.${place}`)
        }
      }
    }
    return { kind, part, inspection }
  }

  const options = await issues.attempt(undefined, () => {
    if (isPackage(value)) return parseAccessoryManifest(value, manifest)
    const { version, ...rest } = value as Record<string, unknown>
    if (version !== undefined && version !== 1) throw new CharacterError('INVALID_ATTACHMENT', 'version must be 1')
    return rest
  })
  if (!options) return { kind }
  const defaults = (await issues.attempt(undefined, () => parseAsset(options, 'options')))?.defaults
  const model = (options as { model?: unknown }).model
  if (typeof model !== 'string' || model === '') return { kind, defaults }
  const within = isPackage(value) ? manifest : undefined
  const file = await issues.attempt('model', () => read(new URL(model, manifest).href, MAX_ASSET_BYTES, 'UNSUPPORTED_MODEL', within))
  if (!file) return { kind, defaults }
  const inspection = inspect(runtime, file.bytes, parseConfig(undefined), issues)
  if (inspection.ok) {
    const seen = new Set<string>()
    for (const name of inspection.materials) {
      if (name && seen.has(name)) issues.warning('MATERIAL_DUPLICATED', `the model has more than one material ${name}`, 'model')
      seen.add(name)
    }
  }
  return { kind, defaults, inspection }
}

function compatibility(accessory: Checked, character: Checked, issues: Issues) {
  const { defaults } = accessory
  if (!defaults) return
  const anchors = character.inspection?.ok ? character.inspection.anchors : undefined
  if (defaults.anchor && anchors && !anchors.includes(defaults.anchor)) {
    issues.error('UNKNOWN_ANCHOR', `the character has no anchor ${defaults.anchor}`, 'anchor')
  }
  const fit = defaults.fit
  if (fit && character.config && !character.config.measurements.some(([name]) => name === fit.measurement)) {
    issues.warning('MEASUREMENT_MISSING', `the character does not define ${fit.measurement}; the asset is scaled by height only`, 'fit')
  }
}

/** A morph can only change a measurement that the character has. */
function measured(customization: Customization, config: ParsedConfig, issues: Issues) {
  for (const [key, morph] of Object.entries(customization.morphs)) {
    for (const name of Object.keys(morph.measurements ?? {})) {
      if (config.measurements.some(([other]) => other === name)) continue
      issues.warning('MEASUREMENT_MISSING', `the character does not define ${name}`, `customization.morphs.${key}.measurements`)
    }
  }
}

function belongs({ part, inspection }: Checked, { config, customization }: Checked, issues: Issues) {
  if (!part) return
  if (!customization) return issues.error('INCOMPATIBLE_PART', 'the character has no valid customization')
  if (part.family !== customization.family) {
    issues.error('INCOMPATIBLE_PART', `the part is for ${part.family}, but the character is ${customization.family}`, 'family')
  }
  if (!Object.hasOwn(customization.slots, part.slot)) {
    issues.error('INCOMPATIBLE_PART', `the character has no slot ${part.slot}`, 'slot')
  }
  for (const name of config ? renumber(part, config.expressions).unknown : []) {
    issues.warning('BINDING_MISSING', `the character does not declare the expression ${name}`, `expressions.${name}`)
  }
  if (!inspection?.ok) return
  const bound = part.bindings.map(b => b.target)
  const known = Object.values(customization.morphs).map(morph => morph.target)
  for (const target of new Set(inspection.targets)) {
    if (known.includes(target) || bound.includes(target)) continue
    issues.warning('CUSTOMIZATION_MISSING', `neither a morph of the character nor an expression uses the target ${target}`, 'model')
  }
}

export async function validateAsset(source: string | object, options: ValidationOptions = {}): Promise<ValidationReport> {
  const runtime = await Runtime.inspector()
  try {
    const issues = new Issues('')
    const checked = await check(source, runtime, issues)
    if (options.against !== undefined) {
      if (checked.kind !== 'accessory' && checked.kind !== 'part') throw new TypeError('against is only for an accessory or a part')
      const target = new Issues('against')
      const character = await check(options.against, runtime, target)
      issues.list.push(...target.list)
      if (checked.kind === 'part') belongs(checked, character, issues)
      else compatibility(checked, character, issues)
    }
    return { kind: checked.kind, issues: issues.list }
  } finally {
    runtime.destroy()
  }
}
