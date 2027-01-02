/** What human-v1 calls its expressions. */
export const EXPRESSIONS: Record<string, string> = {
  smile: '笑顔', surprise: 'おどろき', worry: '困り顔', sparkle: 'わくわく', proud: '得意げ', scared: 'びくびく', sly: 'いたずら顔',
  drowsy: '眠そう', pout: 'むすっと', flat: 'ジト目', teary: '涙目', yawn: 'あくび', blush: '照れ', munch: 'もぐもぐ',
}

/** The accessories that fit human-v1. */
export const ACCESSORIES: [slot: string, name: string, items: [id: string, name: string][]][] = [
  ['headwear', '頭', [
    ['beret', 'ベレー帽'], ['cap', 'キャップ'], ['beanie', 'ニット帽'], ['straw-hat', '麦わら帽子'], ['santa-hat', 'サンタ帽'], ['party-hat', 'とんがり帽子'],
    ['crown', '王冠'], ['flower-crown', '花かんむり'], ['ribbon', 'リボン'], ['cat-ears', 'ねこ耳'], ['sprout', '双葉'], ['soft-headphones', 'ヘッドホン'],
  ]],
  ['eyewear', '目もと', [['round-glasses', '丸メガネ'], ['square-glasses', '四角メガネ'], ['soft-sunglasses', 'サングラス'], ['star-glasses', '星メガネ']]],
  ['neckwear', '首', [['scarf', 'マフラー'], ['bow-tie', '蝶ネクタイ'], ['bell', '鈴']]],
]
