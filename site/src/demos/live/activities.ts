import { ACTIVITIES } from '../../data/activities'
import type { Demo } from '../element'

export default {
  options: models => ({ package: `${models}boy/character.json` }),
  setup(character, panel) {
    const set = (at: number) => {
      const { name } = ACTIVITIES[at]
      character.setActivity(name)
      panel.show(`character.setActivity("${name}")`)
    }
    const first = ACTIVITIES.findIndex(a => a.name === 'Thinking')
    panel.buttons('アプリの状態', ACTIVITIES.map(({ name, means }, i) => ({ label: name, title: means, run: () => set(i) })), { pick: first })
    set(first)
  },
} satisfies Demo
