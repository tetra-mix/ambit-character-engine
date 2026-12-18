import { Check, NAME, isRecord } from './check.js'
import type { AccessoryAssetOptions, CharacterConfig } from './types.js'

const MAX_MANIFEST_BYTES = 1024 * 1024
const COMMON = ['packageVersion', 'kind', 'id', 'name', 'model', 'license', 'licenseFile', 'thumbnail'] as const

const check: Check = new Check('INVALID_PACKAGE')

export interface CharacterManifest {
  model: string
  config: CharacterConfig | string | undefined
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
  const m = common(value, manifest, 'character', ['config'])
  const model = reference(m.model, manifest, `${manifest.href}: model`)
  let config: CharacterManifest['config']
  if (typeof m.config === 'string') config = reference(m.config, manifest, `${manifest.href}: config`)
  else if (m.config === undefined || isRecord(m.config)) config = m.config as CharacterConfig | undefined
  else check.fail(`${manifest.href}: config must be an object or a relative path`)
  return { model, config }
}

export function isPackage(value: unknown): boolean {
  return isRecord(value) && ('kind' in value || 'packageVersion' in value)
}

const ACCESSORY_V1 = ['anchor', 'slot', 'followMode', 'transform'] as const
const ACCESSORY_V2 = ['fit', 'dynamics'] as const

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
