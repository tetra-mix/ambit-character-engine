import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, Plus, Pencil, Trash2, X, Shuffle, Headphones } from 'lucide-react'
import type { Character, Activity } from 'ambit-character'
import { dress, presets, portrait, palette, glasses, extras, finishes, type Avatar } from './avatars'

export function Live({
  avatar,
  activity = 'None',
  capture,
}: {
  avatar: Avatar
  activity?: Activity
  capture?: (thumb: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const live = useRef<Character | null>(null)
  const state = useRef(activity)
  const { shape, color, eyes, frame, extra, accent, texture } = avatar
  const key = [shape, color, eyes, frame, extra, accent, texture].join(':')
  useEffect(() => {
    state.current = activity
    live.current?.setActivity(activity)
  }, [activity])
  useEffect(() => {
    let gone = false
    setReady(false)
    setError(false)
    const el = canvas.current!
    el.getContext('webgl2', { preserveDrawingBuffer: true, alpha: true, antialias: true })
    dress(el, avatar)
      .then((c) => {
        if (gone) {
          c.destroy()
          return
        }
        live.current = c
        c.setActivity(state.current)
        c.resume()
        // Resizing a WebGL canvas clears its drawing buffer. Wait for the
        // character to be painted before allowing the editor to save.
        const thumb = document.createElement('canvas')
        thumb.width = thumb.height = 160
        function snapshot() {
          if (gone) return
          if (capture) {
            const ctx = thumb.getContext('2d')!
            ctx.clearRect(0, 0, 160, 160)
            ctx.drawImage(
              el,
              el.width / 12,
              el.height * 0.128,
              (el.width * 5) / 6,
              (el.height * 5) / 6,
              0,
              0,
              160,
              160,
            )
            if (!ctx.getImageData(80, 80, 1, 1).data[3]) {
              requestAnimationFrame(snapshot)
              return
            }
            capture(thumb.toDataURL('image/webp', 0.93))
          }
          setReady(true)
        }
        requestAnimationFrame(() => requestAnimationFrame(snapshot))
      })
      .catch((err) => {
        if (!gone) {
          console.error(err)
          setError(true)
        }
      })
    return () => {
      gone = true
      live.current?.destroy()
      live.current = null
    }
  }, [key])
  return (
    <span
      className="live"
      data-status={error ? 'error' : ready ? 'ready' : 'loading'}
      data-activity={activity}
    >
      {!ready && <img src={portrait(avatar)} alt="" />}
      <canvas ref={canvas} key={key} style={{ opacity: ready ? 1 : 0 }} aria-label={avatar.name} />
      {error && <small>3D表示にはWebGL2が必要です</small>}
    </span>
  )
}

export function Modal({
  close,
  children,
  label,
  kind = '',
}: {
  close: () => void
  children: ReactNode
  label: string
  kind?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      className={kind}
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="inside">{children}</div>
    </dialog>
  )
}
type Tab = 'shape' | 'eyes' | 'extra' | 'texture'
const tabs = { shape: '形状', eyes: 'メガネ', extra: 'アクセサリー', texture: 'テクスチャ' }
const groups = { eyes: glasses, extra: extras, texture: finishes }
function Prop({ id, avatar }: { id: string; avatar: Avatar }) {
  return (
    <span className="sample">
      <span className="silhouette" style={{ maskImage: 'url(/portraits/' + avatar.shape + '.webp)' }} />
      <span className={'mock ' + id}>{id === 'phones' ? <Headphones size="76%" /> : null}</span>
    </span>
  )
}
export function Studio({
  current,
  custom,
  edit,
  select,
  save,
  remove,
  close,
}: {
  current: Avatar
  custom: Avatar[]
  edit: boolean
  select: (a: Avatar) => void
  save: (a: Avatar) => void
  remove: (a: Avatar) => void
  close: () => void
}) {
  const [draft, setDraft] = useState<Avatar | null>(edit ? current : null)
  const [tab, setTab] = useState<Tab>('shape')
  const [thumb, setThumb] = useState('')
  const [confirm, setConfirm] = useState(false)
  const active = draft ?? current
  const update = (changes: Partial<Avatar>) => {
    if ((Object.keys(changes) as (keyof Avatar)[]).every((k) => changes[k] === active[k])) return
    setThumb('')
    setDraft({ ...active, ...changes })
  }
  const begin = (a: Avatar) => {
    setTab('shape')
    setThumb('')
    setDraft(a)
    setConfirm(false)
  }
  const fresh = () => begin({ ...presets[0], id: 'new', name: '', eyes: 'none', extra: 'none' })
  const area = tab === 'eyes' ? 'frame' : tab === 'extra' ? 'accent' : 'color'
  function tile(a: Avatar) {
    const selected = a.id === current.id
    return (
      <button
        key={a.id}
        title={a.name}
        aria-label={a.name + (selected ? 'を編集' : 'に変更')}
        aria-pressed={selected}
        onClick={() => (selected ? begin(a) : select(a))}
      >
        <img src={portrait(a)} alt="" />
        {selected && (
          <span className="edit-badge">
            <Pencil size={15} />
          </span>
        )}
      </button>
    )
  }
  return (
    <Modal close={close} kind="studio" label="キャラクター">
      <div className="controls">
        {draft ? (
          <>
            <button
              className="icon"
              aria-label="一覧に戻る"
              onClick={() => {
                setDraft(null)
                setConfirm(false)
              }}
            >
              <ArrowLeft />
            </button>
            <button
              className="save"
              disabled={!thumb || !draft.name.trim()}
              onClick={() => save({ ...draft, thumb, name: draft.name.trim() })}
            >
              保存
            </button>
          </>
        ) : (
          <button className="icon" aria-label="閉じる" onClick={close}>
            <X />
          </button>
        )}
      </div>
      <div className="stage">
        <Live key={draft ? 'edit' : 'picker'} avatar={active} capture={draft ? setThumb : undefined} />
      </div>
      {draft ? (
        <>
          <div className="rename">
            <input
              aria-label="名前"
              placeholder="名前をつける"
              value={draft.name}
              maxLength={16}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
            <Pencil size={14} />
          </div>
          <div className="tabs">
            {(Object.keys(tabs) as Tab[]).map((k) => (
              <button key={k} aria-pressed={k === tab} onClick={() => setTab(k)}>
                {tabs[k]}
              </button>
            ))}
          </div>
          <div className="tiles options">
            {tab === 'shape'
              ? presets.map((a) => (
                  <button
                    key={a.id}
                    aria-label={a.name}
                    aria-pressed={a.shape === draft.shape}
                    onClick={() => update({ shape: a.shape, color: a.color })}
                  >
                    <img src={portrait(a)} alt="" />
                  </button>
                ))
              : Object.entries(groups[tab]).map(([id, label]) => (
                  <button
                    key={id}
                    aria-label={label}
                    title={label}
                    aria-pressed={draft[tab] === id}
                    onClick={() => update({ [tab]: id })}
                  >
                    {tab === 'texture' ? (
                      <span className={'finish ' + id} />
                    ) : (
                      <Prop id={id} avatar={draft} />
                    )}
                  </button>
                ))}
          </div>
          <div className="editor-bottom">
            {custom.some((a) => a.id === draft.id) &&
              (confirm ? (
                <div className="confirm">
                  削除しますか？ <button onClick={() => setConfirm(false)}>キャンセル</button>
                  <button
                    className="danger"
                    onClick={() => {
                      remove(draft)
                      setDraft(null)
                      setConfirm(false)
                    }}
                  >
                    削除
                  </button>
                </div>
              ) : (
                <button className="remove" onClick={() => setConfirm(true)}>
                  <Trash2 size={15} />
                  削除
                </button>
              ))}
            <div className="palette" aria-label="色">
              {palette.map((c) => (
                <button
                  key={c}
                  style={{ color: c }}
                  title={c}
                  aria-label={c}
                  aria-pressed={draft[area] === c}
                  onClick={() => update({ [area]: c })}
                >
                  {draft[area] === c && <Check size={16} />}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <>
          <button className="name" onClick={() => begin(current)}>
            {current.name}
          </button>
          <div className="tiles">
            <button onClick={fresh} aria-label="キャラクターを作成">
              <Plus size={32} strokeWidth={1.5} />
            </button>
            {presets.map(tile)}
          </div>
          <h3>カスタム</h3>
          <div className="tiles custom">
            <button
              aria-label="ランダムに作成"
              title="ランダムに作成"
              onClick={() => {
                const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
                begin({
                  ...pick(presets),
                  name: '',
                  id: 'new',
                  color: pick(palette),
                  accent: pick(palette),
                  extra: pick<Avatar['extra']>(['phones', 'cap', 'bow']),
                })
              }}
            >
              <Shuffle size={24} />
            </button>
            {custom.map(tile)}
            {Array.from({ length: Math.max(0, 4 - custom.length) }, (_, i) => (
              <button aria-label="新規作成" className="blank" key={i} onClick={fresh} />
            ))}
          </div>
        </>
      )}
    </Modal>
  )
}
