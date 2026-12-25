import { Check, NAME, isRecord } from './check.js'
import { parseProfile } from './profile.js'
import { CharacterError, EXPRESSIONS, type Binding, type CharacterProfile, type Expression } from './types.js'

export interface ParsedAnchor {
  name: string
  node: string
  position: [number, number, number]
  rotation: [number, number, number, number]
}

export interface ParsedConfig {
  jumpHeight: number
  tiltDegrees: number
  /** The names of the character's own expressions. The first one has the number after the standard ones. */
  expressions: string[]
  /** The numbers of those that shape the eyes. */
  overrideBlink: number[]
  bindings: FaceBinding[]
  anchors: ParsedAnchor[]
  profile: CharacterProfile
  measurements: [string, number][]
  overrides: [string, number[]][]
}

const LIMITS = { jumpHeight: [0, 0.3, 0.15], tiltDegrees: [0, 30, 16] } as const
const MAX_ANCHORS = 32
/** As MAX_EXPRESSIONS in crates/ambit-core/src/model.rs, less the standard ones. */
const MAX_OWN_EXPRESSIONS = 32 - EXPRESSIONS.length
const MAX_MEASUREMENTS = 32
const MAX_OVERRIDES = 64
const check: Check = new Check('INVALID_CONFIG')

export type FaceBinding = { face: number } & Binding

/** `version` is that of a config. From 5 on there may be names besides the standard ones. */
export function parseExpressions(value: unknown, where: string, version: number, check: Check): Pick<ParsedConfig, 'expressions' | 'bindings'> {
  const own: string[] = []
  if (version >= 5 && isRecord(value)) {
    own.push(...Object.keys(value).filter(key => !EXPRESSIONS.includes(key as Expression)))
    for (const name of own) check.text(name, `the expression name ${JSON.stringify(name)}`, NAME)
    if (own.length > MAX_OWN_EXPRESSIONS) check.fail(`${where} has more than ${MAX_OWN_EXPRESSIONS} names of its own`)
  }
  const allowed = version >= 3 ? [...EXPRESSIONS, ...own] : EXPRESSIONS.slice(0, 2)
  const given = check.record(value, where, allowed)
  const bindings: FaceBinding[] = []
  allowed.forEach((key, face) => {
    const list = given[key]
    if (list === undefined) return
    if (!Array.isArray(list)) check.fail(`${where}.${key} must be an array`)
    list.forEach((b, i) => bindings.push({ face, ...parseBinding(b, `${where}.${key}[${i}]`, check) }))
  })
  return { expressions: own, bindings }
}

function parseBinding(value: unknown, where: string, check: Check): Binding {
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

function parseMeasurements(value: unknown): [string, number][] {
  if (!isRecord(value)) check.fail('config.measurements must be an object')
  const entries = Object.entries(value)
  if (entries.length > MAX_MEASUREMENTS) check.fail(`config.measurements has more than ${MAX_MEASUREMENTS} entries`)
  return entries.map(([name, v]) => {
    check.text(name, `the measurement name ${JSON.stringify(name)}`, NAME)
    return [name, check.number(v, `config.measurements.${name}`, 0, 4, true)]
  })
}

function parseOverrides(value: unknown): [string, number[]][] {
  if (!isRecord(value)) check.fail('config.accessoryOverrides must be an object')
  const entries = Object.entries(value)
  if (entries.length > MAX_OVERRIDES) check.fail(`config.accessoryOverrides has more than ${MAX_OVERRIDES} entries`)
  return entries.map(([id, v]) => {
    const where = `config.accessoryOverrides.${id}`
    check.text(id, `the asset ID ${JSON.stringify(id)} in config.accessoryOverrides`)
    const t = check.record(v, where, ['position', 'rotation', 'scale'])
    const position = t.position === undefined ? [0, 0, 0] : check.vector(t.position, `${where}.position`, -1, 1)
    const rotation = t.rotation === undefined ? [0, 0, 0, 1] : check.quaternion(t.rotation, `${where}.rotation`)
    const scale = t.scale === undefined ? [1, 1, 1] : check.vector(t.scale, `${where}.scale`, 0, 100, true)
    return [id, [...position, ...rotation, ...scale]]
  })
}

function parseOverrideBlink(value: unknown, own: string[]): number[] {
  if (!Array.isArray(value)) check.fail('config.overrideBlink must be an array')
  return value.map((name, i) => {
    if (!own.includes(name)) check.fail(`config.overrideBlink[${i}] must be one of the character's own names in config.expressions`)
    return EXPRESSIONS.length + own.indexOf(name)
  })
}

export function parseConfig(value: unknown): ParsedConfig {
  if (value === undefined) value = { version: 1 }
  const config = check.record(value, 'config',
    ['version', 'expressions', 'motion', 'anchors', 'profile', 'measurements', 'accessoryOverrides', 'overrideBlink'])
  if (![1, 2, 3, 4, 5].includes(config.version as number)) check.fail('config.version must be 1, 2, 3, 4 or 5')
  const version = config.version as number
  if (version === 1 && config.anchors !== undefined) check.fail('config.anchors needs config.version 2 or later')
  if (version < 3 && config.profile !== undefined) check.fail('config.profile needs config.version 3 or later')
  for (const key of ['measurements', 'accessoryOverrides'] as const) {
    if (version < 4 && config[key] !== undefined) check.fail(`config.${key} needs config.version 4 or later`)
  }

  const { expressions, bindings } = config.expressions === undefined ? { expressions: [], bindings: [] }
    : parseExpressions(config.expressions, 'config.expressions', version, check)

  if (version < 5 && config.overrideBlink !== undefined) check.fail('config.overrideBlink needs config.version 5 or later')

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
    expressions,
    overrideBlink: config.overrideBlink === undefined ? [] : parseOverrideBlink(config.overrideBlink, expressions),
    bindings,
    anchors: config.anchors === undefined ? [] : parseAnchors(config.anchors),
    profile: config.profile === undefined ? {} : parseConfigProfile(config.profile),
    measurements: config.measurements === undefined ? [] : parseMeasurements(config.measurements),
    overrides: config.accessoryOverrides === undefined ? [] : parseOverrides(config.accessoryOverrides),
  }
}

function parseConfigProfile(value: unknown): CharacterProfile {
  try {
    return parseProfile(value, 'config.profile')
  } catch (error) {
    throw new CharacterError('INVALID_CONFIG', (error as Error).message, { cause: error })
  }
}
