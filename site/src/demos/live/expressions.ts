import type { Demo } from '../element'

const NAMES: Record<string, string> = {
  smile: '笑顔', surprise: 'おどろき', worry: '困り顔', sparkle: 'わくわく', proud: '得意げ', scared: 'びくびく', sly: 'いたずら顔',
  drowsy: '眠そう', pout: 'むすっと', flat: 'ジト目', teary: '涙目', yawn: 'あくび', blush: '照れ', munch: 'もぐもぐ',
}

export default {
  options: models => ({ package: `${models}human/character.json`, catalog: `${models}catalog.json` }),
  setup(character, panel) {
    let now = 'smile'
    let weight = 1
    const show = () => {
      character.setExpression(now, weight)
      panel.show(`character.setExpression("${now}", ${weight})`)
    }
    const names = character.getOwnExpressions()
    panel.buttons('表情', names.map(name => ({
      label: NAMES[name] ?? name,
      title: name,
      run() {
        if (now !== name) character.setExpression(now, null)
        now = name
        show()
      },
    })), { pick: names.indexOf(now) })
    panel.slider('強さ', [0, 1, weight], value => {
      weight = value
      show()
    })
    show()
  },
} satisfies Demo
