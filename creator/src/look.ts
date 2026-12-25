import type { AppearancePresetV2, Customization, PartInfo } from 'ambit-character'

/** A preset in which every slot is named, so that it does not depend on the defaults of the character. */
export interface Look extends AppearancePresetV2 {
  parts: Record<string, string | null>
  morphs: Record<string, number>
  materials: NonNullable<AppearancePresetV2['materials']>
}

/** The ID in "hair-bob@2". */
export const idOf = (reference: string | null) => reference && reference.split('@')[0]

export function initialLook(custom: Customization): Look {
  const parts = Object.fromEntries(Object.entries(custom.slots).map(([slot, s]) => [slot, s.default]))
  return { version: 2, characterId: custom.characterId, parts, morphs: {}, materials: {}, accessories: {} }
}

export function complete(custom: Customization, preset: AppearancePresetV2): Look {
  const base = initialLook(custom)
  return { ...base, ...preset, parts: { ...base.parts, ...preset.parts }, morphs: preset.morphs ?? {}, materials: preset.materials ?? {} }
}

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.floor(random() * list.length)]
}

export function randomLook(custom: Customization, parts: PartInfo[], random = Math.random): Look {
  const look = initialLook(custom)
  for (const [slot, s] of Object.entries(custom.slots)) {
    const ids: (string | null)[] = parts.filter((p) => p.slot === slot && p.family === custom.family).map((p) => p.id)
    if (!s.required) ids.push(null)
    if (ids.length) look.parts[slot] = pick(ids, random)
  }
  const presets = Object.values(custom.presets)
  if (presets.length) look.morphs = { ...pick(presets, random).morphs }
  // Materials with the same swatches, such as hair and brows, get the same color.
  const chosen = new Map<string, string>()
  for (const [key, { swatches }] of Object.entries(custom.materials)) {
    if (!swatches.length) continue
    const palette = swatches.join()
    if (!chosen.has(palette)) chosen.set(palette, pick(swatches, random))
    look.materials[key] = { color: chosen.get(palette) }
  }
  return look
}
