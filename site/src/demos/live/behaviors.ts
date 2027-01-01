import type { BehaviorDefinition } from 'ambit-character'
import type { Demo } from '../element'

// The same definition as in the text of the page.
const SEARCHING: BehaviorDefinition = {
  onEnter: { mode: 'sequence', animations: [{ animation: 'CuriousTilt' }] },
  idle: {
    selection: 'random',
    interval: [1500, 3000],
    animations: [{ animation: 'LookAround', weight: 3 }, { animation: 'ReadBelow', weight: 1 }],
  },
  accessories: { eyewear: 'glasses' },
}

export default {
  options: models => ({ package: `${models}boy/character.json`, assets: [`${models}accessories/glasses/accessory.json`] }),
  setup(character, panel) {
    panel.buttons('Searching の仕草', [
      { label: '既定', run() {
        character.behaviors.reset('Searching')
        panel.show('character.behaviors.reset("Searching")')
      } },
      { label: '作り変えた定義', run() {
        character.behaviors.override('Searching', SEARCHING)
        panel.show('character.behaviors.override("Searching", definition)')
      } },
    ], { pick: 1 })
    panel.buttons('アプリの状態', (['None', 'Searching'] as const).map(name => ({ label: name, run() {
      character.setActivity(name)
      panel.show(`character.setActivity("${name}")`)
    } })), { pick: 1 })
    const played = panel.log('始まった動作')
    character.on(event => { if (event.type === 'start') played(event.motion) })
    character.behaviors.override('Searching', SEARCHING)
    character.setActivity('Searching')
    panel.show('character.behaviors.override("Searching", definition)')
  },
} satisfies Demo
