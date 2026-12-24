import type { AttachmentOptions, BehaviorAccessory } from '../types.js'
import type { BehaviorState, Keyed } from './normalize.js'

export interface Difference<K> {
  remove: K[]
  apply: K[]
}

/** What to take away and what to put in to get from the applied state to the wanted one. */
export function difference<K>(applied: ReadonlyMap<K, Keyed<unknown>>, wanted: ReadonlyMap<K, Keyed<unknown>>): Difference<K> {
  return {
    remove: [...applied.keys()].filter(name => !wanted.has(name)),
    apply: [...wanted.keys()].filter(name => applied.get(name)?.key !== wanted.get(name)!.key),
  }
}

export function attachmentUses(options: AttachmentOptions | null, assets: ReadonlySet<string>): boolean {
  return options?.asset !== undefined && assets.has(options.asset)
}

export function behaviorUses({ definition, patch }: BehaviorState, assets: ReadonlySet<string>): boolean {
  const slots: BehaviorAccessory[] = [...Object.values(definition?.accessories ?? {}), ...Object.values(patch?.accessories ?? {})]
  return slots.some(slot => slot !== null && assets.has(typeof slot === 'string' ? slot : slot.asset))
}
