'use client'

import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CSSProperties, MouseEventHandler } from 'react'
import type {
  AccessoryAssetOptions, Activity, AttachmentOptions, BehaviorDefinition, BehaviorPatch, Character, CharacterProfile, Config,
  InteractionConfig, Model, Options, RuntimeEvent,
} from 'ambit-character'

export interface AmbitCharacterProps {
  model?: Model
  config?: Config
  package?: string
  activity?: Activity
  profile?: CharacterProfile
  assets?: readonly (AccessoryAssetOptions | string)[]
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
  behaviorPatches?: Partial<Record<Activity, BehaviorPatch>>
  accessories?: Record<string, AttachmentOptions | null>
  interactions?: InteractionConfig
  fps?: 30 | 60
  paused?: boolean
  onReady?: (character: Character) => void
  onError?: (error: Error) => void
  onEvent?: (event: RuntimeEvent) => void
  onClick?: MouseEventHandler<HTMLCanvasElement>
  className?: string
  style?: CSSProperties
}

const buffers = new WeakMap<ArrayBuffer, number>()
let nextBuffer = 1

function keyOf(value: unknown): string {
  return JSON.stringify(value ?? null, (_, v) => {
    if (!(v instanceof ArrayBuffer)) return v
    if (!buffers.has(v)) buffers.set(v, nextBuffer++)
    return `ArrayBuffer#${buffers.get(v)}`
  })
}

function sourceKey(p: AmbitCharacterProps): string {
  return p.package !== undefined ? `package:${p.package}` : `model:${keyOf(p.model)}:${keyOf(p.config)}`
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export const AmbitCharacter = forwardRef<Character | null, AmbitCharacterProps>(function AmbitCharacter(props, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef(props)
  latest.current = props
  const [character, setCharacter] = useState<Character | null>(null)
  const loaded = useRef('')
  const modelLoad = useRef<Promise<unknown>>(Promise.resolve())
  const generation = useRef(0)
  const assets = useRef(new Map<string, Promise<string>>())
  const behaviors = useRef(new Map<string, string>())
  const accessories = useRef(new Map<string, string>())

  useImperativeHandle(ref, () => character as Character, [character])

  const report = (error: unknown) => {
    if (!isAbort(error)) latest.current.onError?.(error instanceof Error ? error : new Error(String(error)))
  }

  useEffect(() => {
    let cancelled = false
    let created: Character | undefined
    const p = latest.current
    const options = {
      canvas: canvas.current!,
      fps: p.fps ?? 60,
      autoPlay: !p.paused,
      ...(p.package !== undefined ? { package: p.package } : { model: p.model, config: p.config }),
    } as Options
    import('ambit-character')
      .then(({ Character }) => (cancelled ? undefined : Character.create(options)))
      .then(c => {
        if (!c) return
        if (cancelled) {
          c.destroy()
          return
        }
        created = c
        loaded.current = sourceKey(p)
        modelLoad.current = Promise.resolve()
        assets.current.clear()
        behaviors.current.clear()
        accessories.current.clear()
        setCharacter(c)
      }, error => { if (!cancelled) report(error) })
    return () => {
      cancelled = true
      created?.destroy()
      setCharacter(null)
    }
  }, [])

  useEffect(() => {
    if (!character) return
    latest.current.onReady?.(character)
    return character.on(event => latest.current.onEvent?.(event))
  }, [character])

  const source = sourceKey(props)
  useEffect(() => {
    if (!character || loaded.current === source) return
    loaded.current = source
    const p = latest.current
    const load = p.package !== undefined ? character.loadPackage(p.package) : character.loadModel(p.model!, p.config)
    modelLoad.current = load.catch(report)
  }, [character, source])

  useEffect(() => {
    if (character && props.activity) character.setActivity(props.activity)
  }, [character, props.activity])

  useEffect(() => {
    if (!character) return
    if (props.paused) character.pause()
    else character.resume()
  }, [character, props.paused])

  const profile = keyOf(props.profile)
  useEffect(() => {
    if (!character) return
    try {
      character.resetProfile()
      character.setProfile(latest.current.profile ?? {})
    } catch (error) {
      report(error)
    }
  }, [character, profile])

  const interactions = keyOf(props.interactions)
  useEffect(() => {
    if (!character) return
    try {
      character.interactions.reset()
      if (latest.current.interactions) character.interactions.configure(latest.current.interactions)
    } catch (error) {
      report(error)
    }
  }, [character, interactions])

  const assetKey = keyOf(props.assets)
  const behaviorKey = keyOf([props.behaviors, props.behaviorPatches])
  const accessoryKey = keyOf(props.accessories)
  useEffect(() => {
    if (!character) return
    const run = ++generation.current
    const stale = () => run !== generation.current
    const attempt = <T,>(fn: () => T): T | undefined => {
      try {
        return fn()
      } catch (error) {
        report(error)
        return undefined
      }
    }

    const syncAssets = async () => {
      const wanted = new Map((latest.current.assets ?? []).map(entry => [keyOf(entry), entry]))
      const loads = assets.current
      for (const [key, load] of [...loads]) {
        if (wanted.has(key)) continue
        const id = await load.catch(() => null)
        if (stale()) return
        if (loads.get(key) !== load) continue
        loads.delete(key)
        if (id !== null) attempt(() => character.accessories.unload(id))
      }
      const pending: Promise<unknown>[] = []
      for (const [key, entry] of wanted) {
        if (loads.has(key)) continue
        const load = character.accessories.preload(entry)
        loads.set(key, load)
        pending.push(load.catch(error => {
          if (loads.get(key) === load) loads.delete(key)
          report(error)
        }))
      }
      await Promise.all(pending)
    }

    const syncBehaviors = () => {
      const p = latest.current
      const definitions = p.behaviors ?? {}
      const patches = p.behaviorPatches ?? {}
      const applied = behaviors.current
      for (const activity of new Set([...applied.keys(), ...Object.keys(definitions), ...Object.keys(patches)]) as Set<Activity>) {
        const definition = definitions[activity]
        const patch = patches[activity]
        const key = keyOf([definition, patch])
        if (applied.get(activity) === key) continue
        applied.delete(activity)
        attempt(() => {
          character.behaviors.reset(activity)
          if (definition !== undefined) character.behaviors.override(activity, definition)
          if (patch !== undefined) character.behaviors.patch(activity, patch)
          if (definition !== undefined || patch !== undefined) applied.set(activity, key)
        })
      }
    }

    const syncAccessories = async () => {
      const next = latest.current.accessories ?? {}
      const applied = accessories.current
      const pending: Promise<unknown>[] = []
      for (const slot of new Set([...applied.keys(), ...Object.keys(next)])) {
        const options = next[slot] ?? null
        const key = keyOf(options)
        if (applied.get(slot) === key) continue
        applied.delete(slot)
        if (options === null) {
          attempt(() => character.accessories.unequip(slot))
          continue
        }
        pending.push(character.accessories.equip(slot, options).then(
          () => { if (!stale()) applied.set(slot, key) },
          report,
        ))
      }
      await Promise.all(pending)
    }

    ;(async () => {
      await modelLoad.current
      if (stale()) return
      await syncAssets()
      if (stale()) return
      syncBehaviors()
      await syncAccessories()
    })().catch(report)
  }, [character, source, assetKey, behaviorKey, accessoryKey])

  return createElement('canvas', { ref: canvas, className: props.className, style: props.style, onClick: props.onClick })
})
