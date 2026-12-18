import { CharacterError, EXPRESSIONS, type Binding, type Expression } from './types.js'

export interface ParsedConfig {
  jumpHeight: number
  tiltDegrees: number
  bindings: { eye: 0 | 1; node: string; target: string }[]
}

const LIMITS = { jumpHeight: [0, 0.3, 0.15], tiltDegrees: [0, 30, 16] } as const

function fail(message: string): never {
  throw new CharacterError('INVALID_CONFIG', message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], where: string) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`unknown key "${key}" in ${where}`)
  }
}

function parseBinding(value: unknown, where: string): Binding {
  if (!isRecord(value)) fail(`${where} must be an object`)
  onlyKeys(value, ['node', 'target'], where)
  const { node, target } = value
  if (typeof node !== 'string' || node === '') fail(`${where}.node must be a non-empty string`)
  if (typeof target !== 'string' || target === '') fail(`${where}.target must be a non-empty string`)
  return { node, target }
}

export function parseConfig(value: unknown): ParsedConfig {
  if (value === undefined) value = { version: 1 }
  if (!isRecord(value)) fail('config must be an object')
  onlyKeys(value, ['version', 'expressions', 'motion'], 'config')
  if (value.version !== 1) fail('config.version must be 1')

  const bindings: ParsedConfig['bindings'] = []
  if (value.expressions !== undefined) {
    const expressions = value.expressions
    if (!isRecord(expressions)) fail('config.expressions must be an object')
    onlyKeys(expressions, EXPRESSIONS, 'config.expressions')
    EXPRESSIONS.forEach((key: Expression, eye) => {
      const list = expressions[key]
      if (list === undefined) return
      if (!Array.isArray(list)) fail(`config.expressions.${key} must be an array`)
      list.forEach((b, i) => bindings.push({ eye: eye as 0 | 1, ...parseBinding(b, `config.expressions.${key}[${i}]`) }))
    })
  }

  const motion = value.motion === undefined ? {} : value.motion
  if (!isRecord(motion)) fail('config.motion must be an object')
  onlyKeys(motion, Object.keys(LIMITS), 'config.motion')
  const number = (key: keyof typeof LIMITS) => {
    const [min, max, fallback] = LIMITS[key]
    const v = motion[key] === undefined ? fallback : motion[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      fail(`config.motion.${key} must be a number from ${min} to ${max}`)
    }
    return v
  }
  return { jumpHeight: number('jumpHeight'), tiltDegrees: number('tiltDegrees'), bindings }
}
