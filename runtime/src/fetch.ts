import { checkFinalUrl } from './package.js'
import { CharacterError } from './types.js'

/** With `within`, a redirect must not leave the directory of that package. */
export async function get(url: string, signal?: AbortSignal, within?: URL): Promise<Response> {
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
