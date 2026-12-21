import hat from '../../../3Dmodels/accessories/hat/model.glb?url'
import type { AccessoryAssetOptions, AppearancePreset, MaterialOverrides } from 'ambit-character'

export const frames = { none: 'なし', glasses: '丸メガネ', sunglasses: 'サングラス', square: 'スクエア' }
export const extras = { none: 'なし', headphones: 'ヘッドホン', hat: '帽子', bow: '蝶ネクタイ' }
export const colors = {
  '#292633': 'ブラック',
  '#936044': 'ブラウン',
  '#EF6378': 'ローズ',
  '#FFAF37': 'オレンジ',
  '#12BA9D': 'ミント',
  '#3786ED': 'ブルー',
  '#8660E8': 'パープル',
  '#FAF7ED': 'ホワイト',
}
export type Color = keyof typeof colors
export type Outfit = {
  frame: keyof typeof frames
  extra: keyof typeof extras
  frameColor: Color
  extraColor: Color
}
export const original: Outfit = {
  frame: 'none',
  extra: 'none',
  frameColor: '#292633',
  extraColor: '#8660E8',
}
export function parseOutfit(value: unknown): Outfit {
  if (!value || typeof value !== 'object') return original
  const o = value as Outfit
  if (
    !Object.hasOwn(frames, o.frame) ||
    !Object.hasOwn(extras, o.extra) ||
    !Object.hasOwn(colors, o.frameColor) ||
    !Object.hasOwn(colors, o.extraColor)
  )
    return original
  return { frame: o.frame, extra: o.extra, frameColor: o.frameColor, extraColor: o.extraColor }
}

// Reuse the fitting measurements even when the chat supplies its own mesh.
const manifests = import.meta.glob('../../../3Dmodels/accessories/*/accessory.json', {
  eager: true,
  import: 'default',
})
function packaged(name: string, model: string): AccessoryAssetOptions {
  const path = '../../../3Dmodels/accessories/' + name + '/'
  const { id, anchor, slot, followMode, fit, transform } = manifests[
    path + 'accessory.json'
  ] as AccessoryAssetOptions
  return { id, anchor, slot, followMode, fit, transform, model }
}
const assets: Record<string, AccessoryAssetOptions> = {
  glasses: packaged('glasses', '/wear/round.glb'),
  sunglasses: packaged('sunglasses', '/wear/round.glb'),
  headphones: packaged('headphones', '/wear/phones.glb'),
  hat: packaged('hat', hat),
  square: {
    id: 'square',
    model: '/wear/square.glb',
    anchor: 'face',
    transform: { position: [0, 0, 22], scale: [1.8, 1.97, 1.8] },
  },
  bow: {
    id: 'bow',
    model: '/wear/bow.glb',
    anchor: 'neck',
    transform: { position: [0, 25, 322], scale: [2.32, 2.32, 2.32] },
  },
}

export function appearance({ frame, extra, frameColor, extraColor }: Outfit) {
  const accessories: AppearancePreset['accessories'] = {}
  const required: AccessoryAssetOptions[] = []
  function add(slot: string, asset: string, materials: MaterialOverrides) {
    required.push(assets[asset])
    accessories[slot] = { asset, materials }
  }
  if (frame === 'square') add('eyewear', frame, { Tint: { color: frameColor } })
  else if (frame !== 'none')
    add('eyewear', frame, {
      Frame: { color: frameColor },
      Lens: frame === 'glasses' ? { opacity: 0.09 } : { color: '#171729', opacity: 0.94 },
    })
  if (extra === 'hat') add('headwear', extra, { Hat: { color: extraColor } })
  if (extra === 'headphones')
    add('headwear', extra, { Cup: { color: extraColor }, Band: { color: '#34313F' } })
  if (extra === 'bow') add('neckwear', extra, { Tint: { color: extraColor } })
  return { required, preset: { version: 1, accessories } satisfies AppearancePreset }
}
