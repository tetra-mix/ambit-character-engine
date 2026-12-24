import { useEffect, useRef, useState } from 'react'
import { createCharacterSession, type Activity, type CharacterSession, type SessionSnapshot } from 'ambit-character'
import model from '../../../3Dmodels/boy/model.glb?url'
import definition from '../../../3Dmodels/boy/character.json?raw'

import { appearance, type Outfit } from './outfit'

const { config } = JSON.parse(definition)

function stateOf(activity: Activity, outfit: Outfit) {
  const { required, preset } = appearance(outfit)
  return {
    source: { model, config },
    fps: 30 as const,
    activity,
    assets: required,
    accessories: preset.accessories,
  }
}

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
  const session = useRef<CharacterSession | null>(null)
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null)
  const [rendered, setRendered] = useState<Outfit | null>(null)

  useEffect(() => {
    const created = createCharacterSession(stateOf(activity, outfit))
    session.current = created
    created.subscribe(() => setSnapshot(created.getSnapshot()))
    created.mount(canvas.current!).catch(() => {})
    return () => created.dispose()
  }, [])

  useEffect(() => {
    session.current!.update(stateOf(activity, outfit))
  }, [activity, outfit])

  // An older snapshot may still speak of the previous outfit, so only the current one counts.
  useEffect(() => {
    if (!snapshot || snapshot !== session.current!.getSnapshot()) return
    if (snapshot.phase !== 'ready' || snapshot.pending) return
    setRendered(outfit)
    onRendered?.(outfit)
  }, [snapshot, outfit, onRendered])

  const failure = snapshot?.failure
  useEffect(() => {
    if (failure) console.warn('ハルの表示に失敗しました', failure.step, failure.error)
  }, [failure])

  const failed = failure?.step === 'source' || failure?.step === 'context'
  const shown = Boolean(snapshot?.character) && !failed

  return (
    <span
      className="live"
      data-status={shown ? 'ready' : failed ? 'fallback' : 'loading'}
      data-activity={activity}
      data-frame={rendered?.frame}
      data-extra={rendered?.extra}
    >
      {!shown && <img src="/portraits/boy.webp" alt="" />}
      {onRendered && failure && (
        <small role="alert">
          {failed ? '3D表示にはWebGL2が必要です' : 'アクセサリーを読み込めませんでした'}
        </small>
      )}
      <canvas ref={canvas} aria-label="ハル" style={{ opacity: shown ? 1 : 0 }} />
    </span>
  )
}
