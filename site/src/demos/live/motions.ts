import { MOTION_GROUPS } from '../../data/motions'
import type { Demo } from '../element'

export default {
  options: models => ({
    package: `${models}human/character.json`,
    catalog: `${models}catalog.json`,
    // With brows, so that every motion has something to move.
    appearance: {
      version: 2, characterId: 'human-v1', parts: { hair: 'hair-buns', eyes: 'eyes-round', brows: 'brows-natural', mouth: 'mouth-smile' },
      materials: { hair: { color: '#f09db5' }, brow: { color: '#f09db5' } }, accessories: {},
    },
  }),
  setup(character, panel) {
    character.setGestures(false)
    const supported = new Set(character.getAnimations())
    for (const { title, motions } of MOTION_GROUPS.slice(1)) {
      panel.buttons(title, motions.map(([name, looks]) => ({
        label: name,
        title: looks,
        disabled: !supported.has(name),
        run() {
          const result = character.play(name)
          panel.show(`character.play("${name}") // "${result}"\n// ${looks}`)
        },
      })), { compact: true })
    }
  },
} satisfies Demo
