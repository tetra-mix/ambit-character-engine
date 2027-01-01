import type { Check } from './check.js'
import type { AttachmentTransition, FollowMode, Transform } from './types.js'

// The runtime gets the places in these lists.
export const FOLLOW: readonly FollowMode[] = ['rigid', 'deform']
export const TRANSITIONS: readonly AttachmentTransition[] = ['instant', 'pop', 'scale']
export const EQUIP_KEYS = ['asset', 'anchor', 'transform', 'followMode', 'transition', 'visible', 'materials', 'dynamics'] as const

/** Gives only what is set. */
export function parseTransform(value: unknown, where: string, check: Check, far = 1e6): Transform {
  const t = check.record(value, where, ['position', 'rotation', 'scale'])
  const out: Transform = {}
  if (t.position !== undefined) out.position = check.vector(t.position, `${where}.position`, -far, far)
  if (t.rotation !== undefined) out.rotation = check.quaternion(t.rotation, `${where}.rotation`)
  if (t.scale !== undefined) out.scale = check.vector(t.scale, `${where}.scale`, 0, 100, true)
  return out
}

/** The later ones win. */
export function mergeTransforms(...transforms: (Transform | undefined)[]): Required<Transform> {
  return Object.assign({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, ...transforms)
}

export function encodeTransform({ position, rotation, scale }: Required<Transform>): number[] {
  return [...position, ...rotation, ...scale]
}
