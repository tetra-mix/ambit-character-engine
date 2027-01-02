import { parseConfig, type ParsedConfig } from './config.js'
import { parseCustomization } from './customization.js'
import { abortError, getBytes, getJson } from './fetch.js'
import { MAX_MODEL_BYTES } from './limits.js'
import { manifestUrl, parseCharacterManifest } from './package.js'
import type { Config, Customization, Model } from './types.js'

/** All that a character is made from, checked but for the model. */
export interface Source {
  bytes: ArrayBuffer
  config: ParsedConfig
  customization?: Customization
}

export async function fetchSource(model: Model, config: Config | undefined, signal?: AbortSignal): Promise<Source> {
  // One failure also stops the other download.
  const both = new AbortController()
  const cancel = () => both.abort(signal!.reason)
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel)
  try {
    const [bytes, parsed] = await Promise.all([fetchModel(model, both.signal), fetchConfig(config, both.signal)])
    return { bytes, config: parsed }
  } catch (error) {
    both.abort(abortError('The other half of the source failed.'))
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

export async function fetchPackage(input: unknown, signal?: AbortSignal): Promise<Source> {
  const url = manifestUrl(input)
  const json = async (at: string) => (await getJson(at, signal, url)).value
  const { id, model, config, customization: custom } = parseCharacterManifest(await json(url.href), url)
  const parsed = parseConfig(typeof config === 'string' ? await json(config) : config)
  const customization = custom === undefined ? undefined : parseCustomization(typeof custom === 'string' ? await json(custom) : custom, id)
  return { bytes: await getBytes(model, MAX_MODEL_BYTES, 'model', signal, url), config: parsed, customization }
}

async function fetchModel(model: Model, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (model instanceof ArrayBuffer) return model
  if (typeof model !== 'string') throw new TypeError('model must be a URL string or an ArrayBuffer')
  return getBytes(model, MAX_MODEL_BYTES, 'model', signal)
}

async function fetchConfig(config: Config | undefined, signal?: AbortSignal): Promise<ParsedConfig> {
  return parseConfig(typeof config === 'string' ? (await getJson(config, signal, undefined, 'INVALID_CONFIG')).value : config)
}
