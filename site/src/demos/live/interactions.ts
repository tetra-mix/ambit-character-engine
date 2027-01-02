import type { InteractionConfig } from 'ambit-character'
import type { Demo } from '../element'

export default {
  options: models => ({ package: `${models}boy/character.json` }),
  setup(character, panel) {
    const set = (config: InteractionConfig) => {
      character.interactions.configure(config)
      const keys = Object.entries(config).map(([key, value]) => `${key}: ${value}`)
      panel.show(`character.interactions.configure({ ${keys.join(', ')} })`)
    }
    panel.toggle('反応する（enabled）', true, enabled => set({ enabled }))
    panel.toggle('ポインターを目で追う（followPointer）', true, followPointer => set({ followPointer }))
    panel.toggle('ドラッグで傾く（drag）', false, drag => set({ drag }))
    const log = panel.log('届いた通知')
    character.on(event => { if (event.type === 'interaction') log(event.interaction) })
    set({ enabled: true, followPointer: true })
  },
} satisfies Demo
