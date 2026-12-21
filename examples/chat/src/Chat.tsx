import { useEffect, useMemo, useRef, useState } from 'react'
import { AssistantRuntimeProvider } from '@assistant-ui/core/react'
import {
  ComposerPrimitive as Composer,
  ThreadPrimitive as Thread,
  useAuiState,
  useLocalRuntime,
  type ThreadRuntime,
} from '@assistant-ui/react'
import {
  ArrowUp,
  Square,
  Check,
  Copy,
  RotateCcw,
  Lightbulb,
  PenLine,
  Map,
  CodeXml,
  Plus,
  SlidersHorizontal,
  Ellipsis,
} from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { adapter, prompts, text, type Chat, type Line } from './replies'
import { presets, portrait, type Avatar } from './avatars'
import { Live } from './Studio'

type Props = {
  avatar: Avatar
  online: boolean
  initial: Chat
  store: (lines: Line[]) => void
  open: (edit?: boolean) => void
  select: (avatar: Avatar) => void
}
export function Conversation(props: Props) {
  const model = useMemo(
    () => adapter(props.avatar.name, props.online),
    [props.avatar.name, props.online],
  )
  const runtime = useLocalRuntime(model, { initialMessages: props.initial.messages })
  useEffect(
    () => () => {
      if (runtime.thread.getState().isRunning) runtime.thread.cancelRun()
    },
    [runtime],
  )
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread.ViewportProvider>
        <ChatView {...props} thread={runtime.thread} />
      </Thread.ViewportProvider>
    </AssistantRuntimeProvider>
  )
}

function ChatView({ thread, avatar, open, select, store, online }: Props & { thread: ThreadRuntime }) {
  const messages = useAuiState((s) => s.thread.messages)
  const busy = useAuiState((s) => s.thread.isRunning)
  const active = messages.length > 0
  const [copied, setCopied] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const [issue, setIssue] = useState('')
  const last = messages.at(-1)
  const streaming = last?.role === 'assistant' && !!text(last)
  const recent = useRef(store)
  recent.current = store
  const hasRun = useRef(false)
  useEffect(() => {
    if (busy) hasRun.current = true
    if (!hasRun.current) return
    const lines = messages.flatMap((m) =>
      m.role === 'system' || !text(m) ? [] : [{ role: m.role, content: text(m) }],
    )
    if (lines.length) recent.current(lines)
    if (!busy) hasRun.current = false
  }, [messages, busy])
  const row = presets.slice(0, 6)
  if (!row.some((a) => a.id === avatar.id)) row[5] = avatar
  const icons = [Lightbulb, PenLine, Map, CodeXml]
  return (
    <Thread.Root className={'conversation ' + (active ? 'started' : 'empty')}>
      {!active ? (
        <div className="welcome">
          <button className="hero" aria-label="キャラクターを選ぶ" onClick={() => open()}>
            <i />
            <i />
            <i />
            <Live avatar={avatar} />
          </button>
          <h1>こんにちは、{avatar.name}です</h1>
          <div className="quick">
            {row.map((a) => (
              <button
                key={a.id}
                aria-label={a.name}
                aria-pressed={a.id === avatar.id}
                title={a.name}
                onClick={() => (a.id === avatar.id ? open(true) : select(a))}
              >
                <img src={portrait(a)} alt="" />
              </button>
            ))}
            <button title="すべて表示" aria-label="すべてのキャラクター" onClick={() => open()}>
              <Ellipsis />
            </button>
          </div>
        </div>
      ) : (
        <>
          <button className="partner" onClick={() => open()}>
            <Live avatar={avatar} activity={busy ? (streaming ? 'Working' : 'Thinking') : 'None'} />
            <b>{avatar.name}</b>
            {busy && <span>{streaming ? '回答中' : '考え中'}…</span>}
          </button>
          <Thread.Viewport className="messages">
            <div className="column" aria-live="polite">
              {messages.map((m, i) => {
                const value = text(m)
                return m.role === 'user' ? (
                  <div key={m.id} className="question">
                    {value}
                  </div>
                ) : (
                  <div className="reply" key={m.id}>
                    <img className="sender" src={portrait(avatar)} alt={avatar.name} />
                    <div>
                      {value ? (
                        <Markdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            img: () => null,
                            a: (props) => <a {...props} target="_blank" rel="noreferrer" />,
                          }}
                        >
                          {value}
                        </Markdown>
                      ) : busy ? (
                        <span className="dots">•••</span>
                      ) : (
                        <em>応答を停止しました</em>
                      )}
                      {(!busy || i !== messages.length - 1) && (
                        <div className="actions">
                          {value && (
                            <button
                              className="icon"
                              aria-label="コピー"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(value)
                                  setCopied(m.id)
                                  setTimeout(() => setCopied(''), 1800)
                                } catch {
                                  setIssue('コピーできませんでした。本文を選択してコピーしてください。')
                                }
                              }}
                            >
                              {copied === m.id ? <Check /> : <Copy />}
                            </button>
                          )}
                          {!busy && i === messages.length - 1 && (
                            <button
                              className="icon"
                              aria-label="再生成"
                              onClick={() => thread.getMessageById(m.id).reload()}
                            >
                              <RotateCcw />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </Thread.Viewport>
        </>
      )}
      <div className="column bottom">
        {issue && (
          <button className="issue" onClick={() => setIssue('')}>
            {issue} ×
          </button>
        )}
        <Composer.Root className="composer">
          <Composer.Input
            maxRows={6}
            maxLength={16000}
            submitMode="enter"
            aria-label="メッセージ"
            placeholder="何でも聞いてください"
          />
          <div className="tools">
            <input
              hidden
              type="file"
              ref={file}
              accept=".txt,.md,.csv,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                const start = thread.composer.getState().text
                if (f.size > 16000 || !/[.](txt|md|csv|json)$/i.test(f.name))
                  return setIssue('16KB以下のテキストファイルを選んでください。')
                const content = (start + '\n' + f.name + '\n' + (await f.text())).trim()
                if (content.length > 16000) return setIssue('文字数が上限を超えています。')
                setIssue('')
                thread.composer.setText(content)
              }}
            />
            <button
              className="attach"
              type="button"
              aria-label="テキストファイルを追加"
              title="テキストファイルを追加"
              onClick={() => file.current?.click()}
            >
              <Plus />
            </button>
            <button className="choose" type="button" onClick={() => open()}>
              <img src={portrait(avatar)} alt="" />
              {avatar.name}
              <SlidersHorizontal size={14} />
            </button>
            {busy ? (
              <Composer.Cancel className="send" aria-label="停止">
                <Square size={16} fill="currentColor" />
              </Composer.Cancel>
            ) : (
              <Composer.Send className="send" aria-label="送信">
                <ArrowUp size={22} strokeWidth={2.5} />
              </Composer.Send>
            )}
          </div>
        </Composer.Root>
        {!active && (
          <div className="prompts">
            {prompts.map(([label, question], i) => {
              const Icon = icons[i]
              return (
                <button key={label} onClick={() => thread.append(question)}>
                  <Icon />
                  {label}
                </button>
              )
            })}
          </div>
        )}
      </div>
      <div className="note">
        {online
          ? 'AIの回答には誤りが含まれることがあります。'
          : 'デモモードではサンプルの回答が表示されます。'}
      </div>
    </Thread.Root>
  )
}
