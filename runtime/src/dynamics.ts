import type { Check } from './check.js'
import type { AttachmentDynamics } from './types.js'

const KEYS = ['frequency', 'dampingRatio', 'maxOffset', 'maxAngle', 'translationAxes', 'rotationAxes'] as const

function axes(value: unknown, where: string, check: Check): [boolean, boolean, boolean] {
  if (!Array.isArray(value) || value.length !== 3) check.fail(`${where} must be an array of 3 booleans`)
  return value.map((v, i) => check.boolean(v, `${where}[${i}]`)) as [boolean, boolean, boolean]
}

export function parseDynamics(value: unknown, where: string, check: Check): AttachmentDynamics {
  const o = check.record(value, where, KEYS)
  const out: AttachmentDynamics = {}
  if (o.frequency !== undefined) out.frequency = check.number(o.frequency, `${where}.frequency`, 0.5, 20)
  if (o.dampingRatio !== undefined) out.dampingRatio = check.number(o.dampingRatio, `${where}.dampingRatio`, 0.1, 2)
  if (o.maxOffset !== undefined) out.maxOffset = check.number(o.maxOffset, `${where}.maxOffset`, 0, 0.2)
  if (o.maxAngle !== undefined) out.maxAngle = check.number(o.maxAngle, `${where}.maxAngle`, 0, 45)
  if (o.translationAxes !== undefined) out.translationAxes = axes(o.translationAxes, `${where}.translationAxes`, check)
  if (o.rotationAxes !== undefined) out.rotationAxes = axes(o.rotationAxes, `${where}.rotationAxes`, check)
  return out
}

export function encodeDynamics(d: AttachmentDynamics | null | undefined): number[] {
  if (!d) return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  const flags = (a?: boolean[]) => (a ?? [true, true, true]).map(Number)
  return [1, d.frequency ?? 5, d.dampingRatio ?? 0.7, d.maxOffset ?? 0.03, d.maxAngle ?? 8,
    ...flags(d.translationAxes), ...flags(d.rotationAxes)]
}
