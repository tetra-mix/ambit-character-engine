import { isRecord } from './check.js'
import type { CharacterProfile } from './types.js'

export type ResolvedProfile = Required<CharacterProfile>

const RANGES: Record<keyof CharacterProfile, [number, number]> = {
  animationSpeed: [0.5, 2],
  animationIntensity: [0, 1.5],
  idleFrequency: [0.25, 4],
  blinkFrequency: [0.25, 4],
}
const KEYS = Object.keys(RANGES) as (keyof CharacterProfile)[]

export const DEFAULT_PROFILE: ResolvedProfile = { animationSpeed: 1, animationIntensity: 1, idleFrequency: 1, blinkFrequency: 1 }

export function parseProfile(value: unknown, where: string): CharacterProfile {
  if (!isRecord(value)) throw new TypeError(`${where} must be an object`)
  const out: CharacterProfile = {}
  for (const [key, v] of Object.entries(value)) {
    if (!KEYS.includes(key as keyof CharacterProfile)) throw new TypeError(`unknown key "${key}" in ${where}`)
    if (v === undefined) continue
    const [min, max] = RANGES[key as keyof CharacterProfile]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      throw new RangeError(`${where}.${key} must be a number from ${min} to ${max}`)
    }
    out[key as keyof CharacterProfile] = v
  }
  return out
}

export class ProfileLayers {
  model: CharacterProfile = {}
  created: CharacterProfile = {}
  runtime: CharacterProfile = {}

  resolve(model: CharacterProfile = this.model): ResolvedProfile {
    return { ...DEFAULT_PROFILE, ...model, ...this.created, ...this.runtime }
  }
}
