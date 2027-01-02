import { CharacterError, type ErrorCode, type Quaternion, type Vector3 } from './types.js'

export const NAME = /^[A-Za-z0-9_.-]{1,64}$/

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class Check {
  constructor(private readonly code: ErrorCode) {}

  fail(message: string): never {
    throw new CharacterError(this.code, message)
  }

  record(value: unknown, where: string, allowed: readonly string[]): Record<string, unknown> {
    if (!isRecord(value)) this.fail(`${where} must be an object`)
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.fail(`unknown key "${key}" in ${where}`)
    }
    return value
  }

  /** An exclusive limit holds for what the engine gets, which has half the digits. */
  number(value: unknown, where: string, min: number, max: number, exclusiveMin = false): number {
    const ok = typeof value === 'number' && Number.isFinite(value) && value <= max &&
      (exclusiveMin ? Math.fround(value) > Math.fround(min) : value >= min)
    if (!ok) this.fail(`${where} must be a number ${exclusiveMin ? 'above' : 'from'} ${min} ${exclusiveMin ? 'up ' : ''}to ${max}`)
    return value as number
  }

  boolean(value: unknown, where: string): boolean {
    if (typeof value !== 'boolean') this.fail(`${where} must be a boolean`)
    return value
  }

  text(value: unknown, where: string, pattern?: RegExp): string {
    if (typeof value !== 'string' || value === '' || value.length > 64 || (pattern && !pattern.test(value))) {
      this.fail(`${where} must be ${pattern ? 'made of letters, digits, "_", "." or "-"' : 'a string'} of 1 to 64 characters`)
    }
    return value
  }

  oneOf<T extends string>(value: unknown, where: string, options: readonly T[]): T {
    if (!options.includes(value as T)) this.fail(`${where} must be one of ${options.join(', ')}`)
    return value as T
  }

  vector(value: unknown, where: string, min = -1e6, max = 1e6, exclusiveMin = false): Vector3 {
    if (!Array.isArray(value) || value.length !== 3) this.fail(`${where} must be an array of 3 numbers`)
    return value.map((v, i) => this.number(v, `${where}[${i}]`, min, max, exclusiveMin)) as Vector3
  }

  quaternion(value: unknown, where: string): Quaternion {
    if (!Array.isArray(value) || value.length !== 4) this.fail(`${where} must be an array of 4 numbers (x, y, z, w)`)
    const q = value.map((v, i) => this.number(v, `${where}[${i}]`, -1e6, 1e6)) as Quaternion
    const length = Math.hypot(...q)
    if (length < 1e-6) this.fail(`${where} must not have zero length`)
    return q.map(v => v / length) as Quaternion
  }
}
