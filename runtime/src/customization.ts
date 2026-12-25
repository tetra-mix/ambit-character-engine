import { Check, NAME, isRecord } from './check.js'
import { parseColor } from './materials.js'
import type { Customization, CustomizationMaterial, CustomizationMorph, CustomizationPreset, CustomizationSlot } from './types.js'

const MAX = { slots: 16, morphs: 64, materials: 32, presets: 64, swatches: 64 } as const
const check: Check = new Check('INVALID_PACKAGE')

function label(value: unknown, where: string): { name?: string } {
  if (value === undefined) return {}
  if (typeof value !== 'string' || value.length > 256) check.fail(`${where}.name must be a string of up to 256 characters`)
  return { name: value }
}

function home(value: unknown, where: string): { slot?: string } {
  return value === undefined ? {} : { slot: check.text(value, `${where}.slot`, NAME) }
}

function each<T>(value: unknown, where: string, max: number, parse: (value: unknown, where: string, key: string) => T): Record<string, T> {
  if (value === undefined) return {}
  if (!isRecord(value)) check.fail(`${where} must be an object`)
  const entries = Object.entries(value)
  if (entries.length > max) check.fail(`${where} has more than ${max} entries`)
  return Object.fromEntries(entries.map(([key, v]) => {
    check.text(key, `the key ${JSON.stringify(key)} in ${where}`, NAME)
    return [key, parse(v, `${where}.${key}`, key)]
  }))
}

function unique(entries: Record<string, string>, where: string) {
  const values = Object.values(entries)
  const twice = values.find((v, i) => values.indexOf(v) !== i)
  if (twice !== undefined) check.fail(`${where} names ${twice} twice`)
}

function parseSlot(value: unknown, where: string): CustomizationSlot {
  const s = check.record(value, where, ['name', 'default', 'required'])
  const required = s.required === undefined ? false : check.boolean(s.required, `${where}.required`)
  const part = s.default === undefined || s.default === null ? null : check.text(s.default, `${where}.default`, NAME)
  if (required && part === null) check.fail(`${where} is required and needs a default`)
  return { ...label(s.name, where), default: part, required }
}

function parseMorph(value: unknown, where: string): CustomizationMorph {
  const m = check.record(value, where, ['name', 'slot', 'target', 'min', 'max', 'default', 'measurements'])
  const min = m.min === undefined ? -1 : check.number(m.min, `${where}.min`, -4, 4)
  const max = m.max === undefined ? 1 : check.number(m.max, `${where}.max`, min, 4, true)
  return {
    ...label(m.name, where),
    ...home(m.slot, where),
    target: check.text(m.target, `${where}.target`),
    min,
    max,
    default: check.number(m.default ?? 0, `${where}.default`, min, max),
    measurements: each(m.measurements, `${where}.measurements`, 32, (v, at) => check.number(v, at, -4, 4)),
  }
}

function parseMaterial(value: unknown, where: string): CustomizationMaterial {
  const m = check.record(value, where, ['name', 'slot', 'material', 'swatches'])
  const swatches = m.swatches ?? []
  if (!Array.isArray(swatches) || swatches.length > MAX.swatches) check.fail(`${where}.swatches must be an array of up to ${MAX.swatches} colors`)
  return {
    ...label(m.name, where),
    ...home(m.slot, where),
    material: check.text(m.material, `${where}.material`),
    swatches: swatches.map((c, i) => parseColor(c, `${where}.swatches[${i}]`, check)),
  }
}

export function checkMorph(def: CustomizationMorph, value: unknown, where: string, check: Check): number {
  return check.number(value, where, def.min, def.max)
}

export function parseCustomization(value: unknown, characterId: string): Customization {
  const c = check.record(value, 'customization', ['version', 'family', 'slots', 'morphs', 'materials', 'presets'])
  if (c.version !== 1) check.fail('customization.version must be 1')
  const morphs = each(c.morphs, 'customization.morphs', MAX.morphs, parseMorph)
  const materials = each(c.materials, 'customization.materials', MAX.materials, parseMaterial)
  unique(Object.fromEntries(Object.entries(morphs).map(([k, m]) => [k, m.target])), 'customization.morphs')
  unique(Object.fromEntries(Object.entries(materials).map(([k, m]) => [k, m.material])), 'customization.materials')
  const slots = each(c.slots, 'customization.slots', MAX.slots, parseSlot)
  for (const { slot } of [...Object.values(morphs), ...Object.values(materials)]) {
    if (slot !== undefined && !Object.hasOwn(slots, slot)) check.fail(`${slot} is not in customization.slots`)
  }
  return {
    characterId,
    family: check.text(c.family, 'customization.family', NAME),
    slots,
    morphs,
    materials,
    presets: each(c.presets, 'customization.presets', MAX.presets, (v, where): CustomizationPreset => {
      const p = check.record(v, where, ['name', 'morphs'])
      const values = each(p.morphs, `${where}.morphs`, MAX.morphs, (n, at, key) => {
        if (!Object.hasOwn(morphs, key)) check.fail(`${at} is not in customization.morphs`)
        return checkMorph(morphs[key], n, at, check)
      })
      return { ...label(p.name, where), morphs: values }
    }),
  }
}
