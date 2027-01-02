import type { AppearancePresetV2 } from 'ambit-character'

export async function lookOf(models: string, id: string): Promise<AppearancePresetV2> {
  const response = await fetch(`${models}human/looks/${id}.json`)
  if (!response.ok) throw new Error(`${response.url}: ${response.status}`)
  return response.json()
}

/** tools/models.mjs cuts these out of Preview.png. */
export const faceOf = (models: string, id: string) => `${models}../faces/${id}.webp`

/** Leaves out what human-v1 has anyway, and the colors of parts that are not worn. */
export function brief({ parts = {}, morphs, materials = {}, ...rest }: AppearancePresetV2): AppearancePresetV2 {
  const worn = Object.entries(parts).filter(([slot, part]) => (part === null ? slot === 'hair' || slot === 'cheeks' : part !== 'cheeks-oval'))
  const colors = Object.entries(materials).filter(([key, { color }]) => !(key === 'brow' && !parts.brows) && !(key === 'iris' && color === '#110f10'))
  return {
    version: rest.version,
    characterId: rest.characterId,
    parts: Object.fromEntries(worn),
    ...(morphs && Object.keys(morphs).length ? { morphs } : {}),
    materials: Object.fromEntries(colors),
    accessories: rest.accessories,
  }
}
