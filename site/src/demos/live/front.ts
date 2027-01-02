import type { Activity, AppearancePresetV2 } from 'ambit-character'
import { codeOf } from '../code'
import type { Demo } from '../element'
import { brief, lookOf } from '../look'

const HAIR: [string, string][] = [['short', 'ショート'], ['mushroom', 'マッシュ'], ['center-part', 'センター分け'], ['curly', 'カール'], ['bob', 'ボブ'], ['long', 'ロング']]
const BLACK = '#322d2e'
const COLORS: [string, string][] = [[BLACK, '黒'], ['#7a4a2c', '茶'], ['#d9a94e', '金'], ['#a9adb5', '銀'], ['#e58fae', 'ピンク'], ['#4470b5', '青']]
const STATES: [Activity, string][] = [['Thinking', '考え中'], ['Searching', '検索中'], ['Working', '作業中'], ['NeedsInput', '返事待ち'], ['Ready', 'できた'], ['Error', '失敗']]

export default {
  options: models => ({ package: `${models}human/character.json`, catalog: `${models}catalog.json` }),
  async setup(character, panel, models) {
    character.interactions.configure({ enabled: true, followPointer: true })
    let activity: Activity = 'Thinking'
    let look = await lookOf(models, 'haru')
    const show = () => {
      const hair = look.materials!.hair.color!
      // Black hair would vanish in front of its own color.
      panel.tint(hair === BLACK ? '#8fb0e0' : hair)
      panel.show(codeOf(brief(look), activity))
    }
    const wear = async (next: AppearancePresetV2) => {
      await character.appearance.apply(next)
      look = next
      show()
    }
    panel.buttons('状態', STATES.map(([name, label]) => ({ label, run() {
      activity = name
      character.setActivity(name)
      show()
    } })), { pick: 0 })
    panel.buttons('髪型', HAIR.map(([id, label]) => ({ label, run: async () => {
      await wear({ ...look, parts: { ...look.parts, hair: `hair-${id}` } })
      character.play('LittleHop')
    } })), { pick: 0 })
    panel.buttons('髪の色', COLORS.map(([color, label]) => ({ label, color, run: () => wear({
      ...look, materials: { ...look.materials, hair: { color }, brow: { color } },
    }) })), { pick: 0 })
    character.setActivity(activity)
    await wear(look)
  },
} satisfies Demo
