'use client'

import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CSSProperties, MouseEventHandler } from 'react'
import type {
  AccessoryAssetOptions, Activity, AttachmentOptions, BehaviorDefinition, BehaviorPatch, Character, CharacterProfile, CharacterSession,
  CharacterState, Config, InteractionConfig, Model, RuntimeEvent, SessionFailure,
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

type Create = (initial: CharacterState) => CharacterSession

function stateOf(p: AmbitCharacterProps): CharacterState {
  const { activity, profile, assets, behaviors, behaviorPatches, accessories, interactions, paused, fps } = p
  const source = p.package !== undefined ? { package: p.package } : { model: p.model!, config: p.config }
  return { source, activity, profile, assets, behaviors, behaviorPatches, accessories, interactions, paused, fps }
}

export const AmbitCharacter = forwardRef<Character | null, AmbitCharacterProps>(function AmbitCharacter(props, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef(props)
  latest.current = props
  const [character, setCharacter] = useState<Character | null>(null)
  const [ready, setReady] = useState(false)
  const sync = useRef<() => void>(undefined)

  useImperativeHandle(ref, () => character as Character, [character])

  useEffect(() => {
    let create: Create | undefined
    let session: CharacterSession | undefined
    const reported = new WeakSet<SessionFailure>()
    let rejected = ''
    let unmounted = false

    const report = (error: unknown) => latest.current.onError?.(error instanceof Error ? error : new Error(String(error)))
    const observe = () => {
      const next = session!.getSnapshot()
      setCharacter(next.character)
      if (next.phase === 'ready' && !next.pending) setReady(true)
      if (next.failure && !reported.has(next.failure)) {
        reported.add(next.failure)
        report(next.failure.error)
      }
    }
    sync.current = () => {
      if (!create) return
      try {
        const state = stateOf(latest.current)
        if (session) {
          session.update(state)
        } else {
          session = create(state)
          session.subscribe(observe)
          session.onEvent(event => latest.current.onEvent?.(event))
          session.mount(canvas.current!).catch(() => {})
        }
        rejected = ''
      } catch (error) {
        if (rejected !== String(error)) report(error)
        rejected = String(error)
      }
    }
    import('ambit-character').then(runtime => {
      if (unmounted) return
      create = runtime.createCharacterSession
      sync.current!()
    }, error => { if (!unmounted) report(error) })
    return () => {
      unmounted = true
      sync.current = undefined
      session?.dispose()
      setCharacter(null)
      setReady(false)
    }
  }, [])

  useEffect(() => sync.current?.())

  useEffect(() => {
    if (ready && character) latest.current.onReady?.(character)
  }, [ready])

  return createElement('canvas', { ref: canvas, className: props.className, style: props.style, onClick: props.onClick })
})
