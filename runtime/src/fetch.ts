import { checkFinalUrl } from './package.js'
import { MAX_JSON_BYTES } from './limits.js'
import { CharacterError, type ErrorCode } from './types.js'

export function abortError(message: string): DOMException {
  return new DOMException(message, 'AbortError')
}

/** With `within`, a redirect must not leave the directory of that package. */
async function get(url: string, signal?: AbortSignal, within?: URL): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new CharacterError('FETCH_FAILED', `Could not fetch ${url}`, { cause: error })
  }
  if (!response.ok) throw new CharacterError('FETCH_FAILED', `Fetching ${url} returned ${response.status}`)
  if (within) checkFinalUrl(response.url, within)
  return response
}

/** Reads a body and gives up at the limit, whatever the server said about its length. */
export async function readLimited(response: Response, limit: number, tooLarge: () => Error): Promise<ArrayBuffer> {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw tooLarge()
  }
  const reader = response.body?.getReader()
  if (!reader) return new ArrayBuffer(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw tooLarge()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes.buffer
}

/** `what` is for the message when the file is larger than the limit. */
export async function getBytes(url: string, limit: number, what: string, signal?: AbortSignal, within?: URL): Promise<ArrayBuffer> {
  const response = await get(url, signal, within)
  return readLimited(response, limit, () => new CharacterError('UNSUPPORTED_MODEL', `${what} is larger than ${limit / 1024 / 1024} MB`))
}

/** `final` is where the redirects led to. `code` is for content that is not JSON. */
export async function getJson(
  url: string, signal?: AbortSignal, within?: URL, code: ErrorCode = 'INVALID_PACKAGE',
): Promise<{ value: unknown; final: string }> {
  const response = await get(url, signal, within)
  const bytes = await readLimited(response, MAX_JSON_BYTES, () => new CharacterError('INVALID_PACKAGE', `${url} is larger than 1 MiB`))
  return { value: parseJson(bytes, url, code), final: response.url }
}

export function parseJson(bytes: ArrayBuffer, url: string, code: ErrorCode): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    throw new CharacterError(code, `${url} is not valid JSON${error instanceof Error ? `: ${error.message}` : ''}`, { cause: error })
  }
}
