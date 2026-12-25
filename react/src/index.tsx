'use client'

import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CSSProperties, MouseEventHandler } from 'react'
import type {
  AccessoryAssetOptions, Activity, AppearancePreset, AppearancePresetV2, AttachmentOptions, BehaviorDefinition, BehaviorPatch, Character, CharacterProfile, CharacterSession,
  CharacterState, Config, InteractionConfig, Model, PartCatalog, RuntimeEvent, SessionFailure, SessionSnapshot,
} from 'ambit-character'

export interface AmbitCharacterProps {
  /** The same as `package`. It cannot be combined with `package`, `model` or `config`. */
  src?: string
  model?: Model
  config?: Config
  package?: string
  /** Where the parts of the character are: the URL of a catalog.json, or the parts themselves. */
  catalog?: string | PartCatalog
  /** The whole look, as `appearance.export()` gives it. A slot that is also in `accessories` is taken from there. */
  appearance?: AppearancePreset | AppearancePresetV2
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
  onStateChange?: (snapshot: SessionSnapshot) => void
  onClick?: MouseEventHandler<HTMLCanvasElement>
  /** The width and height of the canvas in CSS. `style` wins over it. */
  size?: number | string
  className?: string
  style?: CSSProperties
  'aria-label'?: string
}

type Create = (initial: CharacterState) => CharacterSession

function stateOf(p: AmbitCharacterProps): CharacterState {
  const { catalog, appearance, activity, profile, assets, behaviors, behaviorPatches, accessories, interactions, paused, fps } = p
  if (p.src !== undefined && (p.package !== undefined || p.model !== undefined || p.config !== undefined)) {
    throw new TypeError('src cannot be combined with package, model or config')
  }
  const pkg = p.src ?? p.package
  const source = pkg !== undefined ? { package: pkg } : { model: p.model!, config: p.config }
  return { source, catalog, appearance, activity, profile, assets, behaviors, behaviorPatches, accessories, interactions, paused, fps }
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
      if (unmounted) return
      const next = session!.getSnapshot()
      setCharacter(next.character)
      latest.current.onStateChange?.(next)
      if (next.phase === 'ready' && !next.pending) setReady(true)
      for (const failure of next.failures) {
        if (reported.has(failure)) continue
        reported.add(failure)
        report(failure.error)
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

  const { size, className, onClick, 'aria-label': label } = props
  const style = size === undefined ? props.style : { width: size, height: size, ...props.style }
  return createElement('canvas', { ref: canvas, className, style, onClick, 'aria-label': label })
})
