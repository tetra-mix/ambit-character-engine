import { AmbitCharacter } from 'ambit-character-react'
import type { Activity, Character, CharacterView, Motion } from 'ambit-character'
import { Minus, Pause, Play, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Look } from './look'

const FRONT = { yaw: 0, pitch: 0, zoom: 1 }
type View = Required<CharacterView>
const SIDES: [string, number][] = [['正面', 0], ['ななめ', 35], ['横', 90], ['うしろ', 180]]
const ACTIVITIES: [Activity, string][] = [
  ['None', 'ふだん'], ['Thinking', '考え中'], ['Searching', 'さがしもの'], ['Working', '作業中'], ['Creating', '創作中'],
  ['NeedsInput', '質問'], ['Ready', '完了'], ['Error', 'こまった'], ['Paused', 'おやすみ'],
]
const MOTIONS: [Motion, string][] = [
  ['DoubleBlink', 'まばたき'], ['Wink', 'ウインク'], ['SlowNod', 'うなずく'], ['CuriousTilt', '首をかしげる'],
  ['LittleHop', 'はねる'], ['TakeABow', 'おじぎ'], ['Pirouette', 'まわる'],
]

/** The names of the expressions that characters often add. Another one is shown as it is written. */
const EXPRESSIONS: Record<string, string> = {
  smile: '笑顔', surprise: 'おどろき', worry: '困り顔', sparkle: 'わくわく', proud: '得意げ', scared: 'びくびく', sly: 'いたずら顔',
  drowsy: '眠そう', pout: 'むすっと', flat: 'ジト目', teary: '涙目', yawn: 'あくび', blush: 'まっか', munch: 'もぐもぐ',
}
const EASE_MS = 160

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

interface Props {
  pkg: string
  catalog: string
  assets: string[]
  look: Look | undefined
  onReady: (character: Character) => void
  onError: (error: Error) => void
}

export function Stage({ pkg, catalog, assets, look, onReady, onError }: Props) {
  const character = useRef<Character>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>(FRONT)
  const [ready, setReady] = useState(false)
  const [activity, setActivity] = useState<Activity>('None')
  const [expression, setExpression] = useState<string | null>(null)
  const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)

  useEffect(() => {
    if (ready) character.current?.setView(view)
  }, [ready, view])

  const expressions = (ready && character.current?.getOwnExpressions()) || []
  const weights = useRef<Record<string, number>>({})
  useEffect(() => {
    let frame = 0
    let last: number | undefined
    const step = (now: number) => {
      // The first frame can carry a time from before the click, so the clock starts with it.
      const most = (now - (last ?? now)) / EASE_MS
      let moving = false
      for (const name of expressions) {
        const from = weights.current[name] ?? 0
        const to = name === expression ? 1 : 0
        if (from === to) continue
        const next = from + clamp(to - from, -most, most)
        weights.current[name] = next
        character.current?.setExpression(name, next)
        moving ||= next !== to
      }
      last = now
      if (moving) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [expression, expressions.join()])

  const zoom = (factor: number) => setView((v) => ({ ...v, zoom: clamp(v.zoom * factor, 0.5, 4) }))
  useEffect(() => {
    // React listens to the wheel passively, so it could not keep the page from scrolling.
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      zoom(Math.exp(-e.deltaY / 600))
    }
    const el = stage.current!
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  return (
    <div className="stage">
      <div
        className="turn"
        ref={stage}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const { movementX: x, movementY: y } = e
          setView((v) => ({ ...v, yaw: (v.yaw + x * 0.5) % 360, pitch: clamp(v.pitch + y * 0.5, -60, 60) }))
        }}
      >
        <AmbitCharacter
          ref={character}
          className="character"
          aria-label="編集中のキャラクター"
          package={pkg}
          catalog={catalog}
          assets={assets}
          appearance={look}
          activity={activity}
          paused={paused}
          onReady={(c) => {
            setReady(true)
            onReady(c)
          }}
          onError={onError}
        />
      </div>
      <div className="controls">
        <div className="row" role="group" aria-label="見る向き">
          {SIDES.map(([name, yaw]) => (
            <button key={name} aria-pressed={view.yaw === yaw && view.pitch === 0} onClick={() => setView((v) => ({ ...v, yaw, pitch: 0 }))}>
              {name}
            </button>
          ))}
          <button className="icon" aria-label="縮小" onClick={() => zoom(1 / 1.25)}>
            <Minus size={18} />
          </button>
          <button className="icon" aria-label="拡大" onClick={() => zoom(1.25)}>
            <Plus size={18} />
          </button>
        </div>
        {expressions.length > 0 && (
          <div className="row" role="group" aria-label="表情">
            {[null, ...expressions].map((name) => (
              <button key={name} aria-pressed={expression === name} onClick={() => setExpression(name)}>
                {name === null ? 'ふつうの顔' : (EXPRESSIONS[name] ?? name)}
              </button>
            ))}
          </div>
        )}
        <div className="row" role="group" aria-label="動きの確認">
          <button className="icon" aria-label={paused ? '動かす' : '止める'} onClick={() => setPaused(!paused)}>
            {paused ? <Play size={18} /> : <Pause size={18} />}
          </button>
          <select aria-label="ようす" value={activity} onChange={(e) => setActivity(e.target.value as Activity)}>
            {ACTIVITIES.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          {MOTIONS.map(([id, name]) => (
            <button key={id} disabled={!ready || paused} onClick={() => character.current?.play(id)}>
              {name}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
