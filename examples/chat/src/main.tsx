import { useState, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  PanelLeft,
  SquarePen,
  Search,
  Smile,
  MessageSquare,
  Settings2,
  ChevronDown,
  X,
  Check,
  Trash2,
  SlidersHorizontal,
  Menu,
  UserRound,
} from 'lucide-react'
import { Conversation } from './Chat'
import { samples, type Chat, type Line } from './replies'
import { presets, type Avatar } from './avatars'
import { Studio, Modal } from './Studio'
import './style.css'

type Pane = 'gallery' | 'edit' | 'search' | 'settings' | 'delete' | 'mode' | null
const blank = (): Chat => ({ id: crypto.randomUUID(), title: '', messages: [] })
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('ambit.' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
function App() {
  const [chats, setChats] = useState<Chat[]>(() => read('chats', []))
  const [custom, setCustom] = useState<Avatar[]>(() => read('custom', []))
  const [avatar, setAvatar] = useState(
    () => [...presets, ...custom].find((a) => a.id === read('choice', '')) ?? presets[0],
  )
  const [session, setSession] = useState(blank)
  const [collapsed, collapse] = useState(false)
  const [drawer, show] = useState(false)
  const [pane, open] = useState<Pane>(null)
  const [query, search] = useState('')
  const [target, mark] = useState('')
  const [model, setModel] = useState('')
  const [online, connect] = useState(false)
  const [error, setError] = useState(false)
  const [name, setName] = useState(() => read('name', 'ゲスト'))
  const close = () => {
    open(null)
    search('')
  }
  useEffect(() => {
    fetch('/api/status')
      .then((r) => r.json())
      .then((r) => setModel(r.model || ''))
      .catch(() => {})
  }, [])
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !pane) show(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [pane])
  function write(key: string, value: unknown) {
    try {
      localStorage.setItem('ambit.' + key, JSON.stringify(value))
    } catch {
      setError(true)
    }
  }
  useEffect(() => {
    const save = () => write('chats', chats)
    const id = setTimeout(save, 160)
    window.addEventListener('pagehide', save)
    return () => {
      clearTimeout(id)
      window.removeEventListener('pagehide', save)
    }
  }, [chats])
  function select(a: Avatar) {
    setAvatar(a)
    write('choice', a.id)
  }
  function save(a: Avatar) {
    const id = custom.some((x) => x.id === a.id) ? a.id : crypto.randomUUID()
    const updated = [{ ...a, id }, ...custom.filter((x) => x.id !== id)]
    setCustom(updated)
    write('custom', updated)
    select(updated[0])
    close()
  }
  function remove(a: Avatar) {
    const next = custom.filter((x) => x.id !== a.id)
    setCustom(next)
    write('custom', next)
    select(presets[0])
  }
  function go(chat = blank()) {
    setSession(chat)
    show(false)
    close()
  }
  function store(messages: Line[]) {
    const title = session.title || messages[0].content.trim().slice(0, 32)
    setChats((old) => [{ id: session.id, title, messages }, ...old.filter((c) => c.id !== session.id)])
  }
  function entries(items: Chat[], sample = false): ReactNode {
    return items.map((c) => (
      <div key={c.id} className={'entry ' + (session.id === c.id ? 'current' : '')}>
        <button onClick={() => go(sample ? { ...c, id: crypto.randomUUID() } : c)}>
          <MessageSquare />
          <span>{c.title}</span>
        </button>
        {!sample && (
          <button
            className="icon"
            onClick={() => {
              mark(c.id)
              open('delete')
            }}
            aria-label={'削除 ' + c.title}
          >
            <Trash2 />
          </button>
        )}
      </div>
    ))
  }
  const studio = (edit = false) => {
    show(false)
    open(edit ? 'edit' : 'gallery')
  }
  return (
    <div className={'app ' + (collapsed ? 'collapsed ' : '') + (drawer ? 'drawer' : '')}>
      {drawer && (
        <button aria-label="サイドバーを閉じる" className="shade" onClick={() => show(false)} />
      )}
      <aside>
        <div className="brand">
          <img src="/ambit.svg" alt="" />
          Ambit
          <button
            className="icon"
            aria-label="折りたたむ"
            onClick={() => {
              if (drawer) show(false)
              else collapse(true)
            }}
          >
            <PanelLeft />
          </button>
        </div>
        <button className="new" onClick={() => go()}>
          <SquarePen />
          新しいチャット
        </button>
        <button className="nav" onClick={() => open('search')}>
          <Search />
          チャットを検索
        </button>
        <button className="nav" onClick={() => studio()}>
          <Smile />
          キャラクター
        </button>
        <div className="history">
          {chats.length > 0 && (
            <>
              <h3>最近のチャット</h3>
              {entries(chats)}
            </>
          )}
          <h3>サンプルチャット</h3>
          {entries(samples, true)}
        </div>
        <button className="profile" onClick={() => open('settings')}>
          <span>
            <UserRound />
          </span>
          {name || 'ゲスト'}
          <Settings2 />
        </button>
      </aside>
      <main>
        <header>
          <button className="icon desktop" aria-label="展開" onClick={() => collapse(false)}>
            <PanelLeft />
          </button>
          <button className="icon mobile" aria-label="メニュー" onClick={() => show(true)}>
            <Menu />
          </button>
          <button className="mode" onClick={() => open('mode')}>
            {online ? model : 'Ambit Chat'}
            <ChevronDown />
          </button>
          <button className="customize" onClick={() => studio(true)}>
            <SlidersHorizontal />
            カスタマイズ
          </button>
          <button className="icon mobile" aria-label="新しいチャット" onClick={() => go()}>
            <SquarePen />
          </button>
        </header>
        <Conversation
          key={session.id}
          initial={session}
          store={store}
          avatar={avatar}
          open={studio}
          select={select}
          online={online}
        />
      </main>
      {(pane === 'gallery' || pane === 'edit') && (
        <Studio
          current={avatar}
          edit={pane === 'edit'}
          custom={custom}
          select={select}
          save={save}
          remove={remove}
          close={close}
        />
      )}
      {pane && pane !== 'gallery' && pane !== 'edit' && (
        <Modal close={close} label="チャット設定" kind="popup">
          <button className="icon close" aria-label="閉じる" onClick={close}>
            <X />
          </button>
          {pane === 'search' && (
            <>
              <h2>チャットを検索</h2>
              <input
                autoFocus
                placeholder="タイトルや本文を検索"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {entries(
                chats.filter((c) =>
                  (c.title + c.messages.map((m) => m.content).join(' '))
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                ),
              )}
              {entries(
                samples.filter((c) =>
                  (c.title + c.messages.map((m) => m.content).join(' '))
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                ),
                true,
              )}
              <p className="no-match">該当するチャットがありません。</p>
            </>
          )}
          {pane === 'delete' && (
            <>
              <h2>チャットを削除しますか？</h2>
              <p>{chats.find((c) => c.id === target)?.title}</p>
              <div className="confirm">
                <button onClick={close}>キャンセル</button>
                <button
                  className="danger"
                  onClick={() => {
                    setChats(chats.filter((c) => c.id !== target))
                    if (session.id === target) go()
                    else close()
                  }}
                >
                  削除する
                </button>
              </div>
            </>
          )}
          {pane === 'mode' && (
            <>
              <h2>応答モード</h2>
              <button
                className="option"
                onClick={() => {
                  connect(false)
                  close()
                }}
              >
                デモモード{!online && <Check />}
              </button>
              {model ? (
                <>
                  <button
                    className="option"
                    onClick={() => {
                      connect(true)
                      close()
                    }}
                  >
                    {model}
                    {online && <Check />}
                  </button>
                  <p>AIを選ぶと、次の送信時から現在の会話がサーバーで設定された接続先に送られます。</p>
                </>
              ) : (
                <p>
                  デモでは端末内でサンプルを返します。AIに接続するには、起動時に AMBIT_BASE_URL と
                  AMBIT_MODEL を設定してください。
                </p>
              )}
            </>
          )}
          {pane === 'settings' && (
            <>
              <h2>設定</h2>
              <label>
                表示名
                <input
                  value={name}
                  maxLength={16}
                  onChange={(e) => {
                    setName(e.target.value)
                    write('name', e.target.value)
                  }}
                />
              </label>
              <button className="option" onClick={() => open('mode')}>
                応答モード<span>{online ? model : 'デモモード'}</span>
              </button>
              <p>履歴とキャラクターはこのブラウザに保存されます。</p>
              <button className="save" onClick={close}>
                完了
              </button>
            </>
          )}
        </Modal>
      )}
      {error && (
        <button className="toast" onClick={() => setError(false)}>
          ブラウザに保存できません。空き容量を確認してください。 ×
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
