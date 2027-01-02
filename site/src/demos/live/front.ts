import type { Activity } from 'ambit-character'
import { CAST } from '../cast'
import { codeOf } from '../code'
import type { Demo } from '../element'
import { brief, faceOf, lookOf } from '../look'

const SHOWN = ['mio', 'sora', 'amara', 'yuki', 'nico', 'hina']
const STATES: [Activity, string][] = [['Thinking', '考え中'], ['Searching', '検索中'], ['Working', '作業中'], ['NeedsInput', '返事待ち'], ['Ready', 'できた'], ['Error', '失敗']]

export default {
  options: models => ({ package: `${models}human/character.json`, catalog: `${models}catalog.json` }),
  async setup(character, panel, models) {
    character.interactions.configure({ enabled: true, followPointer: true })
    let activity: Activity = 'Thinking'
    let look = await lookOf(models, SHOWN[0])
    const show = () => {
      panel.tint(look.materials!.hair.color!)
      panel.show(codeOf(brief(look), activity))
    }
    const wear = async (id: string) => {
      const next = await lookOf(models, id)
      await character.appearance.apply(next)
      look = next
      character.play('LittleHop')
      show()
    }
    panel.buttons('キャラクター', SHOWN.map(id => ({ label: CAST.find(([other]) => other === id)![1], image: faceOf(models, id), run: () => wear(id) })), { pick: 0 })
    panel.buttons('状態', STATES.map(([name, label]) => ({ label, run() {
      activity = name
      character.setActivity(name)
      show()
    } })), { pick: 0 })
    await character.appearance.apply(look)
    character.setActivity(activity)
    show()
  },
} satisfies Demo
