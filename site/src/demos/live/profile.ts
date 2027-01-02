import type { CharacterProfile } from 'ambit-character'
import type { Demo } from '../element'

const KEYS: [keyof CharacterProfile, string, number, number][] = [
  ['animationSpeed', '動きの速さ', 0.5, 2], ['animationIntensity', '動きの大きさ', 0, 1.5],
  ['idleFrequency', '仕草の多さ', 0.25, 4], ['blinkFrequency', 'まばたきの多さ', 0.25, 4],
]
const KINDS: [string, Required<CharacterProfile>][] = [
  ['ふつう', { animationSpeed: 1, animationIntensity: 1, idleFrequency: 1, blinkFrequency: 1 }],
  ['のんびり', { animationSpeed: 0.7, animationIntensity: 0.7, idleFrequency: 0.5, blinkFrequency: 0.7 }],
  ['元気', { animationSpeed: 1.3, animationIntensity: 1.3, idleFrequency: 3, blinkFrequency: 1.2 }],
]

export default {
  options: models => ({ package: `${models}boy/character.json` }),
  setup(character, panel) {
    character.setActivity('Creating')
    const sliders = new Map<string, (value: number) => void>()
    const kinds = panel.buttons('例', KINDS.map(([label, profile]) => ({ label, run() {
      character.setProfile(profile)
      for (const [key, value] of Object.entries(profile)) sliders.get(key)!(value)
      const lines = Object.entries(profile).map(([key, value]) => `  ${key}: ${value},`)
      panel.show(`character.setProfile({\n${lines.join('\n')}\n})`)
    } })), { pick: 0 })
    for (const [key, label, min, max] of KEYS) {
      sliders.set(key, panel.slider(label, [min, max, 1], value => {
        kinds.mark(-1)
        character.setProfile({ [key]: value })
        panel.show(`character.setProfile({ ${key}: ${value} })`)
      }))
    }
  },
} satisfies Demo
