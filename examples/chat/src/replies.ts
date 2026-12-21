import type { ChatModelAdapter, ThreadMessage } from '@assistant-ui/react'

export type Line = { role: 'user' | 'assistant'; content: string }
export type Chat = { id: string; title: string; messages: Line[] }
export const text = (m: ThreadMessage) =>
  m.content.map((part) => (part.type === 'text' ? part.text : '')).join('')

export const prompts = [
  ['アイデアを出す', '週末が楽しみになる新しい趣味を3つ考えて'],
  ['文章を整える', '「明日の打ち合わせ、少し遅れます」を丁寧に書き直して'],
  ['旅行を計画', '京都を半日で楽しむ散歩コースを考えて'],
  ['コードを書く', 'JavaScriptで配列の重複を取り除く方法を教えて'],
]
function demo(q: string, name: string) {
  if (/京都|旅行|旅先|観光/.test(q))
    return '京都なら、**朝の東山から鴨川へ**、下り坂を中心に歩く半日コースはいかがですか？\n\n1. **8:00 清水寺**　朝の空気を楽しみながら境内を散策。\n2. **9:30 二年坂**　町家のカフェでひと休み。\n3. **10:30 高台寺から祇園へ**　石塀小路を通って八坂神社に向かいます。\n4. **12:00 鴨川**　川沿いを歩いて、四条周辺でランチ。\n\n歩きやすい靴と、寄り道する時間を少し用意しておくのがおすすめです。'
  if (/趣味|週末|アイデア/.test(q))
    return '気軽に始められて、次の週末もちょっと楽しみになるものを3つ選びました。\n\n- **一色だけの写真散歩**　今日の色をひとつ決めて、街の中で探して撮ります。\n- **旅する朝ごはん**　毎週違う国の朝食を一品だけ作ってみます。\n- **小さな製本**　好きな写真を8枚集めて、手のひらサイズの本に。\n\n最初の写真散歩は、スマホひとつで今日から始められます。'
  if (/配列|JavaScript|コード/.test(q))
    return 'JavaScript では **Set** を使うと、最初に出てきた順序を保って重複を取り除けます。\n\n```js\nconst values = [3, 2, 3, 1, 2]\nconst unique = [...new Set(values)]\nconsole.log(unique) // [3, 2, 1]\n```\n\nオブジェクトの場合は、同じ内容でも別の参照なら区別される点に注意してください。'
  if (/丁寧|打ち合わせ|メール/.test(q))
    return '到着予定を添えると、相手が予定を調整しやすくなります。\n\n> 明日の打ち合わせですが、開始時刻に10分ほど遅れて到着する見込みです。ご迷惑をおかけして申し訳ありません。恐れ入りますが、先に始めていただけますと幸いです。\n\n「10分」の部分は実際の見込みに合わせて変えてください。'
  if (/キャラ|着せ替え|使い方|Ambit/i.test(q))
    return '**キャラクター**を開くと、好きな相手を選べます。選択中の鉛筆を押すと、メガネやアクセサリー、質感を変えられます。\n\n「保存」を押すと、自分だけのキャラクターがこのブラウザに残ります。'
  if (/ありがとう|助かった/.test(q)) return 'どういたしまして！ またいつでも声をかけてくださいね。'
  if (/こんにちは|おはよう|名前|こんばんは|はじめまして|hello/i.test(q))
    return (
      'こんにちは、**' +
      name +
      '** です！ 今日はどんなお話をしましょうか？ 週末のアイデアや京都の散歩コースなど、気になることを聞いてください。'
    )
  return (
    '「' +
    q.slice(0, 58) +
    '」ですね。今は**デモモード**で、決まった話題の返答を試せます。\n\n「週末の趣味」「京都の旅行」「丁寧なメール」「JavaScriptの配列」から、気になるものを入力してみてください。'
  )
}
export const samples = [
  '京都の半日散歩プラン',
  '週末に始める新しい趣味',
  '打ち合わせのメールを添削',
  'JavaScriptで配列の重複を削除',
].map((title, i): Chat => {
  const q = prompts[[2, 0, 1, 3][i]][1]
  return {
    id: 'sample-' + i,
    title,
    messages: [
      { role: 'user', content: q },
      { role: 'assistant', content: demo(q, 'roo') },
    ],
  }
})

async function* stream(messages: Line[], signal: AbortSignal) {
  const r = await fetch('/api/chat', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
  })
  if (!r.ok || !r.body) throw Error(String(r.status))
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw Error('Incomplete stream')
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') return
        const event = JSON.parse(data)
        if (event.error) throw Error('API error')
        const choice = event.choices?.[0]
        if (choice?.delta?.content) yield String(choice.delta.content)
        if (choice?.finish_reason) return
      }
    }
  } finally {
    await reader.cancel()
  }
}
export function adapter(name: string, online: boolean): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      const lines: Line[] = messages.flatMap((m) =>
        m.role === 'system' ? [] : [{ role: m.role, content: text(m) }],
      )
      let answer = ''
      const result = () => ({ content: [{ type: 'text' as const, text: answer }] })
      if (!online) {
        const response = demo(lines.at(-1)?.content ?? '', name)
        await new Promise((r) => setTimeout(r, 620))
        for (const fragment of response.match(/[\s\S]{1,4}/gu) ?? []) {
          if (abortSignal.aborted) return
          answer += fragment
          yield result()
          await new Promise((r) => setTimeout(r, 35))
        }
      } else {
        try {
          for await (const fragment of stream(lines, abortSignal)) {
            answer += fragment
            yield result()
          }
          if (!answer) throw Error('Empty response')
        } catch {
          if (abortSignal.aborted) return
          answer += '\n\n応答を完了できませんでした。接続先とモデルの設定を確認し、再試行してください。'
          yield result()
        }
      }
    },
  }
}
