import type { AttachmentTransition } from 'ambit-character'
import type { Demo } from '../element'

const SLOTS: [string, string, [string, string][]][] = [
  ['headwear', '頭', [['beret', 'ベレー帽'], ['straw-hat', '麦わら帽子'], ['crown', '王冠'], ['soft-headphones', 'ヘッドホン']]],
  ['eyewear', '顔', [['round-glasses', '丸メガネ'], ['soft-sunglasses', 'サングラス'], ['star-glasses', '星メガネ']]],
  ['neckwear', '首', [['scarf', 'マフラー'], ['bow-tie', '蝶ネクタイ'], ['bell', '鈴']]],
]
const COLORS = ['#7054e9', '#e0709a', '#3f9c98', '#e3b45c', '#322d2e']

export default {
  options: models => ({
    package: `${models}human/character.json`,
    catalog: `${models}catalog.json`,
    assets: SLOTS.flatMap(([, , items]) => items.map(([id]) => `${models}accessories/${id}/accessory.json`)),
  }),
  async setup(character, panel) {
    const transition: AttachmentTransition = 'pop'
    let last = ''
    const equip = async (slot: string, asset: string) => {
      last = await character.accessories.equip(slot, { asset, transition })
      panel.show(`await character.accessories.equip("${slot}", { asset: "${asset}", transition: "${transition}" })`)
    }
    for (const [slot, title, items] of SLOTS) {
      panel.buttons(title, [
        ...items.map(([id, label]) => ({ label, run: () => equip(slot, id) })),
        { label: '外す', run() {
          character.accessories.unequip(slot)
          panel.show(`character.accessories.unequip("${slot}")`)
        } },
      ], { pick: slot === 'headwear' ? 0 : items.length })
    }
    panel.buttons('最後に付けた物の色', COLORS.map(color => ({
      label: color,
      color,
      run() {
        character.accessories.setMaterial(last, 'Main', { color })
        panel.show(`character.accessories.setMaterial(id, "Main", { color: "${color}" })`)
      },
    })))
    await equip('headwear', 'beret')
  },
} satisfies Demo
