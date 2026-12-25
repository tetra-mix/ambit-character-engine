import { type Check, isRecord } from './check.js'
import { CharacterError, type MaterialOverride, type MaterialOverrides } from './types.js'

const MAX_MATERIALS = 16
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

export function parseMaterial(value: unknown, where: string, check: Check): MaterialOverride {
  const o = check.record(value, where, ['color', 'opacity'])
  const out: MaterialOverride = {}
  if (o.color !== undefined) {
    out.color = parseColor(o.color, `${where}.color`, check)
  }
  if (o.opacity !== undefined) out.opacity = check.number(o.opacity, `${where}.opacity`, 0, 1)
  return out
}

export function parseMaterials(value: unknown, where: string, check: Check): MaterialOverrides {
  if (!isRecord(value)) check.fail(`${where} must be an object`)
  const entries = Object.entries(value)
  if (entries.length > MAX_MATERIALS) check.fail(`${where} has more than ${MAX_MATERIALS} materials`)
  return Object.fromEntries(entries.map(([name, o]) => [name, parseMaterial(o, `${where}.${name}`, check)]))
}

export function mergeMaterial(current: MaterialOverrides, name: string, o: MaterialOverride, check: Check): MaterialOverrides {
  const next = { ...current, [name]: { ...current[name], ...o } }
  if (Object.keys(next).length > MAX_MATERIALS) check.fail(`more than ${MAX_MATERIALS} materials`)
  return next
}

export function materialIndex(names: string[], name: string, where: string): number {
  const first = names.indexOf(name)
  if (name === '' || first < 0) throw new CharacterError('UNKNOWN_MATERIAL', `${where}: the model has no material ${name}`)
  if (names.indexOf(name, first + 1) >= 0) {
    throw new CharacterError('AMBIGUOUS_MATERIAL', `${where}: the model has more than one material ${name}`)
  }
  return first
}

function linear(hex: string): number[] {
  const digits = hex.length === 4 ? [...hex.slice(1)].map(d => d + d) : [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)]
  return digits.map(d => {
    const c = parseInt(d, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
}

export function encodeMaterial(o: MaterialOverride): number[] {
  return [...(o.color ? linear(o.color) : [-1, 0, 0]), o.opacity ?? -1]
}

export function parseColor(value: unknown, where: string, check: Check): string {
  if (typeof value !== 'string' || !HEX.test(value)) check.fail(`${where} must be #RRGGBB or #RGB`)
  return value
}

export function encodeMaterials(overrides: MaterialOverrides, names: string[], where: string): number[] {
  const out = [0]
  for (const [name, o] of Object.entries(overrides)) {
    out.push(materialIndex(names, name, where), ...encodeMaterial(o))
    out[0]++
  }
  return out
}
