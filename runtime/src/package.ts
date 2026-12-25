import { Check, NAME, isRecord } from './check.js'
import { parseExpressions, type FaceBinding } from './config.js'
import { type AccessoryAssetOptions, type CharacterConfig, type PartInfo } from './types.js'

const MAX_MANIFEST_BYTES = 1024 * 1024
const COMMON = ['packageVersion', 'kind', 'id', 'name', 'model', 'license', 'licenseFile', 'thumbnail'] as const

const check: Check = new Check('INVALID_PACKAGE')

export interface CharacterManifest {
  id: string
  model: string
  config: CharacterConfig | string | undefined
  customization?: string | Record<string, unknown>
}

export interface ParsedPart extends PartInfo {
  model: string
  /** The expressions with names of their own. In `bindings` the first one has the number after the standard ones. */
  expressions: string[]
  bindings: FaceBinding[]
  under: { place: string; hide: string[]; show: string[] }[]
  /** How much higher these anchors are with the part, in the units of the model. */
  raise: [anchor: string, height: number][]
}

export function manifestUrl(input: unknown): URL {
  if (typeof input !== 'string' || input === '') throw new TypeError('package must be a URL string')
  const url = new URL(input, document.baseURI)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') check.fail(`${input}: a package must be served over http or https`)
  return url
}

function directory(manifest: URL): string {
  return new URL('./', manifest).href
}

export function insidePackage(url: string, manifest: URL): boolean {
  const u = new URL(url)
  u.search = ''
  u.hash = ''
  return u.origin === manifest.origin && u.href.startsWith(directory(manifest))
}

export function checkFinalUrl(final: string, manifest: URL) {
  if (final && !insidePackage(final, manifest)) check.fail(`${manifest.href}: a redirect left the package directory (${final})`)
}

function reference(value: unknown, manifest: URL, where: string): string {
  if (typeof value !== 'string' || value === '') check.fail(`${where} must be a relative path`)
  let url: URL
  try {
    url = new URL(value, manifest)
  } catch {
    check.fail(`${where} is not a valid path`)
  }
  if (!insidePackage(url.href, manifest)) check.fail(`${where} must stay inside the package directory`)
  return url.href
}

export async function readManifest(response: Response, url: string): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > MAX_MANIFEST_BYTES) check.fail(`${url} is larger than 1 MiB`)
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > MAX_MANIFEST_BYTES) check.fail(`${url} is larger than 1 MiB`)
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    check.fail(`${url} is not valid JSON${error instanceof Error ? `: ${error.message}` : ''}`)
  }
}

function common(value: unknown, manifest: URL, kind: string, extra: readonly string[], latest = 1): Record<string, unknown> {
  const where = manifest.href
  const m = check.record(value, where, [...COMMON, ...extra])
  if (!Number.isInteger(m.packageVersion) || (m.packageVersion as number) < 1 || (m.packageVersion as number) > latest) {
    check.fail(`${where}: packageVersion must be ${latest === 1 ? '1' : `1 to ${latest}`}`)
  }
  if (m.kind !== kind) check.fail(`${where}: kind must be "${kind}"`)
  check.text(m.id, `${where}: id`, NAME)
  for (const key of ['name', 'license'] as const) {
    if (m[key] !== undefined && (typeof m[key] !== 'string' || (m[key] as string).length > 256)) {
      check.fail(`${where}: ${key} must be a string of up to 256 characters`)
    }
  }
  for (const key of ['licenseFile', 'thumbnail'] as const) {
    if (m[key] !== undefined) reference(m[key], manifest, `${where}: ${key}`)
  }
  return m
}

export function parseCharacterManifest(value: unknown, manifest: URL): CharacterManifest {
  const m = common(value, manifest, 'character', ['config', 'customization'], 2)
  const model = reference(m.model, manifest, `${manifest.href}: model`)
  let config: CharacterManifest['config']
  if (typeof m.config === 'string') config = reference(m.config, manifest, `${manifest.href}: config`)
  else if (m.config === undefined || isRecord(m.config)) config = m.config as CharacterConfig | undefined
  else check.fail(`${manifest.href}: config must be an object or a relative path`)
  const out: CharacterManifest = { id: m.id as string, model, config }
  if (m.customization !== undefined) {
    if (m.packageVersion === 1) check.fail(`${manifest.href}: customization needs packageVersion 2`)
    if (typeof m.customization === 'string') out.customization = reference(m.customization, manifest, `${manifest.href}: customization`)
    else if (isRecord(m.customization)) out.customization = m.customization
    else check.fail(`${manifest.href}: customization must be an object or a relative path`)
  }
  return out
}

const PART = ['revision', 'family', 'slot', 'expressions', 'under', 'raise'] as const
const MAX_UNDER = 16
const MAX_NODES = 64
const MAX_RAISED = 16

export function parsePartManifest(value: unknown, manifest: URL): ParsedPart {
  const where = manifest.href
  const m = common(value, manifest, 'part', PART)
  const nodes = (list: unknown, at: string): string[] => {
    if (list === undefined) return []
    if (!Array.isArray(list) || list.length > MAX_NODES) check.fail(`${at} must be an array of up to ${MAX_NODES} names`)
    return list.map((n, i) => check.text(n, `${at}[${i}]`))
  }
  const revision = m.revision === undefined ? 1 : check.number(m.revision, `${where}: revision`, 1, 999999)
  if (!Number.isInteger(revision)) check.fail(`${where}: revision must be a whole number`)
  const under = m.under === undefined ? {} : m.under
  if (!isRecord(under)) check.fail(`${where}: under must be an object`)
  if (Object.keys(under).length > MAX_UNDER) check.fail(`${where}: under has more than ${MAX_UNDER} places`)
  const raise = m.raise === undefined ? {} : m.raise
  if (!isRecord(raise)) check.fail(`${where}: raise must be an object`)
  if (Object.keys(raise).length > MAX_RAISED) check.fail(`${where}: raise has more than ${MAX_RAISED} anchors`)
  const out: ParsedPart = {
    id: m.id as string,
    revision,
    family: check.text(m.family, `${where}: family`, NAME),
    slot: check.text(m.slot, `${where}: slot`, NAME),
    url: where,
    model: reference(m.model, manifest, `${where}: model`),
    ...(m.expressions === undefined ? { expressions: [], bindings: [] } : parseExpressions(m.expressions, `${where}: expressions`, 5, check)),
    under: Object.entries(under).map(([place, v]) => {
      const at = `${where}: under.${place}`
      check.text(place, `${at} name`, NAME)
      const u = check.record(v, at, ['hide', 'show'])
      return { place, hide: nodes(u.hide, `${at}.hide`), show: nodes(u.show, `${at}.show`) }
    }),
    raise: Object.entries(raise).map(([anchor, height]) =>
      [check.text(anchor, `${where}: raise.${anchor} name`, NAME), check.number(height, `${where}: raise.${anchor}`, -1e6, 1e6)]),
  }
  if (m.name !== undefined) out.name = m.name as string
  if (m.thumbnail !== undefined) out.thumbnail = reference(m.thumbnail, manifest, `${where}: thumbnail`)
  return out
}

const MAX_CATALOG_PARTS = 1024

/** The parts of a catalog.json. The rest of it is for native apps. */
export function parseCatalog(value: unknown, url: URL): Map<string, URL> {
  const c = check.record(value, url.href, ['catalogVersion', 'characters', 'accessories', 'parts'])
  if (c.catalogVersion !== 1) check.fail(`${url.href}: catalogVersion must be 1`)
  return parseParts(c.parts ?? {}, `${url.href}: parts`, (path, at) => new URL(reference(path, url, at)))
}

export function parseParts(value: unknown, where: string, resolve: (path: unknown, at: string) => URL): Map<string, URL> {
  if (!isRecord(value)) check.fail(`${where} must be an object`)
  const entries = Object.entries(value)
  if (entries.length > MAX_CATALOG_PARTS) check.fail(`${where} has more than ${MAX_CATALOG_PARTS} entries`)
  return new Map(entries.map(([id, path]) => [check.text(id, `the part ID ${JSON.stringify(id)}`, NAME), resolve(path, `${where}.${id}`)]))
}

export function isPackage(value: unknown): boolean {
  return isRecord(value) && ('kind' in value || 'packageVersion' in value)
}

const ACCESSORY_V1 = ['anchor', 'slot', 'followMode', 'transform'] as const
const ACCESSORY_V2 = ['fit', 'dynamics', 'covers'] as const

export function parseAccessoryManifest(value: unknown, manifest: URL): AccessoryAssetOptions {
  const m = common(value, manifest, 'accessory', [...ACCESSORY_V1, ...ACCESSORY_V2], 2)
  const out: Record<string, unknown> = { id: m.id, model: reference(m.model, manifest, `${manifest.href}: model`) }
  for (const key of ACCESSORY_V2) {
    if (m[key] !== undefined && m.packageVersion === 1) check.fail(`${manifest.href}: ${key} needs packageVersion 2`)
  }
  for (const key of [...ACCESSORY_V1, ...ACCESSORY_V2]) {
    if (m[key] !== undefined) out[key] = m[key]
  }
  return out as unknown as AccessoryAssetOptions
}
