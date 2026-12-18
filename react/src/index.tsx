'use client'

import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CSSProperties, MouseEventHandler } from 'react'
import type {
  Activity, AttachmentOptions, BehaviorDefinition, Character, CharacterProfile, Config, InteractionConfig, Model,
  Options, RuntimeEvent,
} from '@tetra-mix/character-runtime'

export interface AmbitCharacterProps {
  model?: Model
  config?: Config
  package?: string
  activity?: Activity
  profile?: CharacterProfile
  behaviors?: Partial<Record<Activity, BehaviorDefinition>>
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
    import('@tetra-mix/character-runtime')
      .then(({ Character }) => (cancelled ? undefined : Character.create(options)))
      .then(c => {
        if (!c) return
        if (cancelled) {
          c.destroy()
          return
        }
        created = c
        loaded.current = sourceKey(p)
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
    load.catch(report)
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

  const behaviorKey = keyOf(props.behaviors)
  useEffect(() => {
    if (!character) return
    const next = latest.current.behaviors ?? {}
    const applied = behaviors.current
    for (const activity of new Set([...applied.keys(), ...Object.keys(next)])) {
      const definition = next[activity as Activity]
      const key = keyOf(definition)
      if (applied.get(activity) === key) continue
      try {
        if (definition === undefined) {
          character.behaviors.reset(activity as Activity)
          applied.delete(activity)
        } else {
          applied.set(activity, key)
          character.behaviors.override(activity as Activity, definition)
        }
      } catch (error) {
        report(error)
      }
    }
  }, [character, behaviorKey])

  const accessoryKey = keyOf(props.accessories)
  useEffect(() => {
    if (!character) return
    const next = latest.current.accessories ?? {}
    const applied = accessories.current
    for (const slot of new Set([...applied.keys(), ...Object.keys(next)])) {
      const options = next[slot] ?? null
      const key = keyOf(options)
      if (applied.get(slot) === key) continue
      if (options === null) {
        applied.delete(slot)
        character.accessories.unequip(slot)
      } else {
        applied.set(slot, key)
        character.accessories.equip(slot, options).catch(report)
      }
    }
  }, [character, accessoryKey])

  return createElement('canvas', { ref: canvas, className: props.className, style: props.style, onClick: props.onClick })
})
