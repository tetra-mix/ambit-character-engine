import type { AppearancePresetV2 } from 'ambit-character'
import type { Demo } from '../element'

const HAIR: [string, string][] = [['hair-short', 'ショート'], ['hair-bob', 'ボブ'], ['hair-long', 'ロング'], ['hair-ponytail', 'ポニーテール'], ['hair-afro', 'アフロ']]
const EYES: [string, string][] = [['eyes-pill', 'たて長'], ['eyes-round', 'まる'], ['eyes-cat', 'ねこ目'], ['eyes-sparkle', 'きらきら'], ['eyes-sleepy', 'ねむそう']]
const LOOKS: [string, string][] = [['haru', 'ハル'], ['mio', 'ミオ'], ['kai', 'カイ'], ['amara', 'アマラ'], ['luca', 'ルカ'], ['yuki', 'ユキ']]

export default {
  options: models => ({ package: `${models}human/character.json`, catalog: `${models}catalog.json` }),
  setup(character, panel, models) {
    const { appearance } = character
    const custom = appearance.describe()!
    const part = (slot: string, parts: [string, string][]) => panel.buttons(custom.slots[slot].name!, parts.map(([id, label]) => ({
      label,
      async run() {
        panel.show(`await character.appearance.setPart("${slot}", "${id}")`)
        await appearance.setPart(slot, id)
      },
    })), { pick: 0 })
    const hair = part('hair', HAIR)
    const eyes = part('eyes', EYES)
    const colors = custom.materials.hair.swatches.slice(0, 12)
    const color = panel.buttons('髪の色', colors.map(value => ({
      label: value,
      color: value,
      run() {
        appearance.setMaterial('hair', { color: value })
        panel.show(`character.appearance.setMaterial("hair", { color: "${value}" })`)
      },
    })), { pick: 0 })
    const width = panel.slider(custom.morphs.faceWidth.name!, [-1, 1, 0], value => {
      appearance.setMorph('faceWidth', value)
      panel.show(`character.appearance.setMorph("faceWidth", ${value})`)
    })
    panel.buttons('保存した見た目', LOOKS.map(([name, label]) => ({
      label,
      async run() {
        const look: AppearancePresetV2 = await (await fetch(`${models}human/looks/${name}.json`)).json()
        panel.show(`const look = await (await fetch("/3Dmodels/human/looks/${name}.json")).json()\nawait character.appearance.apply(look)`)
        await appearance.apply(look)
        const id = (slot: string) => look.parts?.[slot]?.split('@')[0]
        hair.mark(HAIR.findIndex(([part]) => part === id('hair')))
        eyes.mark(EYES.findIndex(([part]) => part === id('eyes')))
        color.mark(colors.indexOf(look.materials?.hair?.color ?? ''))
        width(look.morphs?.faceWidth ?? 0)
      },
    })))
    panel.show('const look = character.appearance.export({ version: 2 })')
  },
} satisfies Demo
