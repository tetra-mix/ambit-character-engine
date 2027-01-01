import type { Activity } from 'ambit-character'
import type { Demo } from '../element'

const STATES: [Activity, string][] = [
  ['Thinking', '考え中'], ['Searching', '検索中'], ['Working', '作業中'], ['NeedsInput', '返事待ち'], ['Ready', 'できた'], ['Error', '失敗した'],
]

export default {
  options: models => ({ package: `${models}boy/character.json` }),
  setup(character, panel) {
    character.interactions.configure({ enabled: true, followPointer: true })
    const set = (name: Activity) => {
      character.setActivity(name)
      panel.show(`character.setActivity("${name}")`)
    }
    panel.buttons('アプリの状態を選ぶ', STATES.map(([name, label]) => ({ label, run: () => set(name) })), { pick: 0 })
    set('Thinking')
  },
} satisfies Demo
