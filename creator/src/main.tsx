import type { AppearancePresetV2, Character, Customization } from 'ambit-character'
import { Dices, FolderOpen, Redo2, RotateCcw, Save, Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { loadData, type Data } from './data'
import { useHistory } from './history'
import { complete, initialLook, randomLook, type Look } from './look'
import { EXTRAS, FACE, Panel } from './Panel'
import { Stage } from './Stage'
import { useStudio } from './thumbnails'
import './style.css'

const catalog = new URL('catalog.json', document.baseURI).href
const pkg = new URL(new URLSearchParams(location.search).get('character') ?? 'human/character.json', catalog).href
const draftKey = `ambit-creator:${pkg}`

function readDraft(): AppearancePresetV2 | null {
  try {
    return JSON.parse(localStorage.getItem(draftKey) ?? 'null')
  } catch {
    return null
  }
}

function writeDraft(look: Look) {
  try {
    localStorage.setItem(draftKey, JSON.stringify(look))
  } catch {
    // Private browsing. The file is the real save.
  }
}

function App() {
  const [data, setData] = useState<Data | null>(null)
  const [character, setCharacter] = useState<Character | null>(null)
  const [custom, setCustom] = useState<Customization | null>(null)
  const [tab, setTab] = useState(FACE)
  const [error, setError] = useState('')
  const { value: look, start, change, undo, redo, canUndo, canRedo } = useHistory<Look | null>(null)
  const studio = useStudio(pkg, catalog, custom)
  const file = useRef<HTMLInputElement>(null)
  /** What is shown in place of a draft that could not be opened. The draft stays until something is changed. */
  const standIn = useRef<Look>(null)
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), [])

  useEffect(() => {
    loadData(catalog).then(setData, fail)
  }, [])

  /** The runtime checks the preset. Nothing changes when it refuses it. */
  async function restore(c: Character, preset: AppearancePresetV2) {
    if (preset?.version !== 2) throw new Error('このファイルはキャラクターの保存データではありません。')
    await c.appearance.apply(preset)
    return complete(c.appearance.describe()!, preset)
  }

  async function ready(c: Character) {
    const described = c.appearance.describe()
    if (!described) return setError('このキャラクターは編集に対応していません。')
    const draft = readDraft()
    let first = initialLook(described)
    if (draft) {
      try {
        first = await restore(c, draft)
      } catch (e) {
        standIn.current = first
        fail(e)
      }
    }
    setCharacter(c)
    setCustom(described)
    start(first)
  }

  useEffect(() => {
    if (look && look !== standIn.current) writeDraft(look)
  }, [look])

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  }, [undo, redo])

  const edit = useCallback((key: string, next: (l: Look) => Look) => change(key, (l) => l && next(l)), [change])

  function save() {
    // The export has the revision of each part, and only what is really shown.
    const preset = character!.appearance.export({ version: 2 })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' }))
    link.download = `${preset.characterId}.look.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  async function open(source: File) {
    try {
      const next = await restore(character!, JSON.parse(await source.text()))
      setError('')
      edit(`open.${Date.now()}`, () => next)
    } catch (e) {
      fail(e instanceof SyntaxError ? 'ファイルを読み取れませんでした。' : e)
    }
  }

  const loaded = custom && data && look
  const tabs: [string, string][] = custom
    ? [[FACE, '顔'], ...Object.entries(custom.slots).map(([id, s]): [string, string] => [id, s.name ?? id]), [EXTRAS, '小物']]
    : []
  return (
    <div className="app" data-ready={loaded ? '' : undefined}>
      <header>
        <h1>Ambit Creator</h1>
        <div className="actions">
          <button className="icon" aria-label="元に戻す" title="元に戻す" disabled={!canUndo} onClick={undo}>
            <Undo2 size={19} />
          </button>
          <button className="icon" aria-label="やり直す" title="やり直す" disabled={!canRedo} onClick={redo}>
            <Redo2 size={19} />
          </button>
          <button disabled={!loaded} aria-label="おまかせ" title="おまかせ" onClick={() => edit(`random.${Date.now()}`, () => randomLook(custom!, data!.parts))}>
            <Dices size={18} />
            <span>おまかせ</span>
          </button>
          <button disabled={!loaded} aria-label="最初に戻す" title="最初に戻す" onClick={() => edit('initial', () => initialLook(custom!))}>
            <RotateCcw size={18} />
            <span>最初に戻す</span>
          </button>
          <button disabled={!loaded} aria-label="開く" title="開く" onClick={() => file.current!.click()}>
            <FolderOpen size={18} />
            <span>開く</span>
          </button>
          <button className="primary" disabled={!loaded} onClick={save}>
            <Save size={18} />
            保存
          </button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const [chosen] = e.target.files!
              e.target.value = ''
              if (chosen) void open(chosen)
            }}
          />
        </div>
      </header>
      <main>
        {data && (
          <Stage pkg={pkg} catalog={catalog} assets={data.accessories.map((a) => a.url)} look={look ?? undefined} onReady={(c) => void ready(c)} onError={fail} />
        )}
        <div className="panel">
          <nav aria-label="編集する場所">
            {tabs.map(([id, name]) => (
              <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
                {name}
              </button>
            ))}
          </nav>
          <div className="body" key={tab}>
            {loaded ? <Panel {...{ tab, custom, data, look, change: edit, studio }} /> : !error && <p>読み込んでいます</p>}
          </div>
        </div>
      </main>
      {error && (
        <div className="error" role="alert">
          <p>{error}</p>
          <button className="icon" aria-label="閉じる" onClick={() => setError('')}>
            <X size={18} />
          </button>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
