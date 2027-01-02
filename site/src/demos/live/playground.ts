import { listParts, type Activity, type AppearancePresetV2, type Motion } from 'ambit-character'
import { ACTIVITIES } from '../../data/activities'
import { CAST } from '../cast'
import { codeOf } from '../code'
import type { Demo } from '../element'
import { brief, faceOf, lookOf } from '../look'
import { ACCESSORIES, EXPRESSIONS } from '../names'

const MOTIONS: [Motion, string][] = [
  ['SlowNod', 'うなずく'], ['LittleHop', '跳ねる'], ['Wink', 'ウインク'], ['Wave', 'あいさつ'], ['TakeABow', 'おじぎ'],
  ['DoubleTake', '二度見'], ['Peek', 'のぞく'], ['Pirouette', '回る'], ['Backflip', '宙返り'], ['SquishAndStretch', 'のびる'],
]
const any = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]

export default {
  options: models => ({ package: `${models}human/character.json`, catalog: `${models}catalog.json` }),
  async setup(character, panel, models) {
    character.interactions.configure({ enabled: true, followPointer: true })
    character.setView({ zoom: 0.8 })
    const custom = character.appearance.describe()!
    const parts = (await listParts(`${models}catalog.json`)).filter(part => part.family === custom.family)
    const choices = (slot: string) => parts.filter(part => part.slot === slot).map((part): [string, string] => [part.id, part.name ?? part.id])
    const colors = { hair: custom.materials.hair.swatches, skin: custom.materials.skin.swatches }

    let look = await lookOf(models, CAST[1][0])
    let activity: Activity = 'None'
    let expression = ''
    const show = () => {
      panel.tint(look.materials!.hair.color!)
      panel.show(codeOf(brief(look), activity))
    }
    const wear = async (next: AppearancePresetV2) => {
      await Promise.all(Object.values(next.accessories).map(({ asset }) => character.accessories.preload(`${models}accessories/${asset}/accessory.json`)))
      await character.appearance.apply(next)
      look = next
      for (const [slot, set] of slots) set(next.parts![slot] ?? '')
      for (const [slot, set] of worn) set(next.accessories[slot]?.asset ?? '')
      for (const [key, row] of swatches) row.mark(colors[key].indexOf(next.materials![key].color!))
      show()
    }
    const color = (key: 'hair' | 'skin', value: string) => ({
      ...look.materials, [key]: { color: value }, ...(key === 'hair' ? { brow: { color: value } } : {}),
    })

    const cast = panel.buttons('キャラクター', CAST.map(([id, label]) => ({
      label, image: faceOf(models, id), run: async () => wear({ ...await lookOf(models, id), accessories: look.accessories }),
    })), { pick: 1 })
    const swatches = (['hair', 'skin'] as const).map(key => [key, panel.buttons(key === 'hair' ? '髪の色' : '肌の色', colors[key].map(value => ({
      label: value, color: value, run: () => wear({ ...look, materials: color(key, value) }),
    })), { pick: 0 })] as const)
    const slots = Object.entries(custom.slots).map(([slot, { name, required }]) => [slot, panel.select(
      name!, [...(required || slot === 'hair' ? [] : [['', 'なし'] as [string, string]]), ...choices(slot)],
      id => wear({ ...look, parts: { ...look.parts, [slot]: id || null } }),
    )] as const)
    const worn = ACCESSORIES.map(([slot, name, items]) => [slot, panel.select(name, [['', 'なし'], ...items], id => {
      const { [slot]: _, ...others } = look.accessories
      return wear({ ...look, accessories: id ? { ...others, [slot]: { asset: id, transition: 'pop' } } : others })
    })] as const)
    panel.select('状態', ACTIVITIES.map(({ name, means }) => [name, means]), name => {
      activity = name as Activity
      character.setActivity(activity)
      show()
    })
    panel.select('表情', [['', 'ふつう'], ...character.getOwnExpressions().map((name): [string, string] => [name, EXPRESSIONS[name] ?? name])], name => {
      if (expression) character.setExpression(expression, null)
      expression = name
      if (name) character.setExpression(name, 1)
    })
    panel.buttons('動作', MOTIONS.map(([name, label]) => ({ label, title: name, run: () => character.play(name) })), { compact: true })
    panel.main('おまかせ', async () => {
      const [hair, skin] = [any(colors.hair), any(colors.skin.slice(0, 10))]
      const accessories = Object.fromEntries(ACCESSORIES
        .filter(() => Math.random() < 0.3).map(([slot, , items]) => [slot, { asset: any(items)[0], transition: 'pop' as const }]))
      await wear({
        ...look,
        parts: { hair: any(choices('hair'))[0], eyes: any(choices('eyes'))[0], brows: null, nose: null, mouth: any(choices('mouth'))[0], cheeks: any(choices('cheeks'))[0] },
        morphs: any(Object.values(custom.presets)).morphs,
        materials: { ...look.materials, hair: { color: hair }, brow: { color: hair }, skin: { color: skin } },
        accessories,
      })
      cast.mark(-1)
      character.play('LittleHop')
    })
    await wear(look)
  },
} satisfies Demo
