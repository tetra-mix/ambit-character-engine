import { useEffect, useRef, useState } from 'react'
import { Character, type Activity } from 'ambit-character'
import model from '../../../3Dmodels/boy/model.glb?url'
import definition from '../../../3Dmodels/boy/character.json?raw'

const { config } = JSON.parse(definition)

export function Haru({ activity }: { activity: Activity }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [character, setCharacter] = useState<Character | null>(null)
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

  return (
    <span
      className="live"
      data-status={character ? 'ready' : failed ? 'fallback' : 'loading'}
      data-activity={activity}
    >
      {!character && <img src="/portraits/boy.webp" alt="" />}
      <canvas ref={canvas} aria-label="ハル" style={{ opacity: character ? 1 : 0 }} />
    </span>
  )
}
