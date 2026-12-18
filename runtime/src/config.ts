import { Check, isRecord } from './check.js'
import { EXPRESSIONS, type Binding, type Expression } from './types.js'

export interface ParsedAnchor {
  name: string
  node: string
  position: [number, number, number]
  rotation: [number, number, number, number]
}

export interface ParsedConfig {
  jumpHeight: number
  tiltDegrees: number
  bindings: { eye: 0 | 1; node: string; target: string }[]
  anchors: ParsedAnchor[]
}

const LIMITS = { jumpHeight: [0, 0.3, 0.15], tiltDegrees: [0, 30, 16] } as const
const MAX_ANCHORS = 32
const check: Check = new Check('INVALID_CONFIG')

function parseBinding(value: unknown, where: string): Binding {
  const { node, target } = check.record(value, where, ['node', 'target'])
  if (typeof node !== 'string' || node === '') check.fail(`${where}.node must be a non-empty string`)
  if (typeof target !== 'string' || target === '') check.fail(`${where}.target must be a non-empty string`)
  return { node, target }
}

function parseAnchors(value: unknown): ParsedAnchor[] {
  if (!isRecord(value)) check.fail('config.anchors must be an object')
  const anchors = value
  const names = Object.keys(anchors)
  if (names.length > MAX_ANCHORS) check.fail(`config.anchors has more than ${MAX_ANCHORS} anchors`)
  return names.map(name => {
    const where = `config.anchors.${name}`
    check.text(name, `the anchor name ${JSON.stringify(name)}`)
    const a = check.record(anchors[name], where, ['node', 'position', 'rotation'])
    if (a.node === undefined && a.position === undefined) check.fail(`${where} needs a node or a position`)
    if (a.node !== undefined && (typeof a.node !== 'string' || a.node === '')) {
      check.fail(`${where}.node must be a non-empty string`)
    }
    return {
      name,
      node: (a.node as string | undefined) ?? '',
      position: a.position === undefined ? [0, 0, 0] : check.vector(a.position, `${where}.position`),
      rotation: a.rotation === undefined ? [0, 0, 0, 1] : check.quaternion(a.rotation, `${where}.rotation`),
    }
  })
}

export function parseConfig(value: unknown): ParsedConfig {
  if (value === undefined) value = { version: 1 }
  const config = check.record(value, 'config', ['version', 'expressions', 'motion', 'anchors'])
  if (config.version !== 1 && config.version !== 2) check.fail('config.version must be 1 or 2')
  if (config.version === 1 && config.anchors !== undefined) check.fail('config.anchors needs config.version 2')

  const bindings: ParsedConfig['bindings'] = []
  if (config.expressions !== undefined) {
    const expressions = check.record(config.expressions, 'config.expressions', EXPRESSIONS)
    EXPRESSIONS.forEach((key: Expression, eye) => {
      const list = expressions[key]
      if (list === undefined) return
      if (!Array.isArray(list)) check.fail(`config.expressions.${key} must be an array`)
      list.forEach((b, i) => bindings.push({ eye: eye as 0 | 1, ...parseBinding(b, `config.expressions.${key}[${i}]`) }))
    })
  }

  const motion = check.record(config.motion ?? {}, 'config.motion', Object.keys(LIMITS))
  const number = (key: keyof typeof LIMITS) => {
    const [min, max, fallback] = LIMITS[key]
    const v = motion[key] === undefined ? fallback : motion[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      check.fail(`config.motion.${key} must be a number from ${min} to ${max}`)
    }
    return v
  }
  return {
    jumpHeight: number('jumpHeight'),
    tiltDegrees: number('tiltDegrees'),
    bindings,
    anchors: config.anchors === undefined ? [] : parseAnchors(config.anchors),
  }
}
