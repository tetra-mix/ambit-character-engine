import { useEffect, useRef, useState } from 'react'
import { Character, type Activity } from 'ambit-character'
import model from '../../../3Dmodels/boy/model.glb?url'
import definition from '../../../3Dmodels/boy/character.json?raw'

import { appearance, type Outfit } from './outfit'

const { config } = JSON.parse(definition)

export function Haru({
  activity,
  outfit,
  onRendered,
}: {
  activity: Activity
  outfit: Outfit
  onRendered?: (value: Outfit) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [character, setCharacter] = useState<Character | null>(null)
  const [rendered, setRendered] = useState<Outfit | null>(null)
  const [error, setError] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let disposed = false
    let instance: Character | undefined
    Character.create({ canvas: canvas.current!, model, config, fps: 30 })
      .then((created) => {
        if (disposed) return created.destroy()
        instance = created
        setCharacter(created)
      })
      .catch((error) => {
        if (!disposed) {
          console.warn('ハルの静止画を表示します', error)
          setFailed(true)
        }
      })
    return () => {
      disposed = true
      instance?.destroy()
    }
  }, [])

  useEffect(() => {
    character?.setActivity(activity)
  }, [character, activity])

  useEffect(() => {
    if (!character) return
    let cancelled = false
    setError(false)
    const { required, preset } = appearance(outfit)
    async function apply(c: Character) {
      await Promise.all(required.map((asset) => c.accessories.preload(asset)))
      if (cancelled) return
      await c.appearance.apply(preset)
      if (cancelled) return
      setRendered(outfit)
      onRendered?.(outfit)
    }
    apply(character).catch((err) => {
      if (!cancelled) {
        console.warn('アクセサリーの読み込みに失敗しました', err)
        setError(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [character, outfit, onRendered])

  return (
    <span
      className="live"
      data-status={character ? 'ready' : failed ? 'fallback' : 'loading'}
      data-activity={activity}
      data-frame={rendered?.frame}
      data-extra={rendered?.extra}
    >
      {!character && <img src="/portraits/boy.webp" alt="" />}
      {onRendered && (error || failed) && (
        <small role="alert">
          {failed ? '3D表示にはWebGL2が必要です' : 'アクセサリーを読み込めませんでした'}
        </small>
      )}
      <canvas ref={canvas} aria-label="ハル" style={{ opacity: character ? 1 : 0 }} />
    </span>
  )
}
