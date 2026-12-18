import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseConfig } from '../../dist/config.js'

const cat = JSON.parse(readFileSync(new URL('../../../docs/v0.1/cat.json', import.meta.url)))

test('the cat config binds both eyes and keeps the motion values', () => {
  assert.deepEqual(parseConfig(cat), {
    jumpHeight: 0.15,
    tiltDegrees: 16,
    bindings: [
      { face: 0, node: 'Eye.L', target: 'Blink' },
      { face: 0, node: 'Glint.L', target: 'Blink' },
      { face: 1, node: 'Eye.R', target: 'Blink' },
      { face: 1, node: 'Glint.R', target: 'Blink' },
    ],
    anchors: [],
    profile: {},
  })
})

test('a version 2 config adds anchors from a node or from the scene', () => {
  const parsed = parseConfig({
    version: 2,
    anchors: {
      head: { node: 'Head', position: [0, 430, 0] },
      neck: { position: [0, -1, 0], rotation: [0, 0, 0, 2] },
    },
  })
  assert.deepEqual(parsed.anchors, [
    { name: 'head', node: 'Head', position: [0, 430, 0], rotation: [0, 0, 0, 1] },
    { name: 'neck', node: '', position: [0, -1, 0], rotation: [0, 0, 0, 1] },
  ])
})

test('the v0.2 cat config resolves seven anchors on the head', () => {
  const v2 = JSON.parse(readFileSync(new URL('../../../docs/v0.2/cat.json', import.meta.url)))
  assert.deepEqual(parseConfig(v2).anchors.map(a => a.name), ['head', 'face', 'neck', 'leftEar', 'rightEar', 'front', 'back'])
})

test('a missing config uses the defaults', () => {
  assert.deepEqual(parseConfig(undefined), { jumpHeight: 0.15, tiltDegrees: 16, bindings: [], anchors: [], profile: {} })
})

test('a version 3 config adds a profile and brow bindings', () => {
  const parsed = parseConfig({
    version: 3,
    expressions: { browRight: [{ node: 'Head', target: 'BrowUp.R' }] },
    profile: { animationSpeed: 0.8, blinkFrequency: 2 },
  })
  assert.deepEqual(parsed.bindings, [{ face: 3, node: 'Head', target: 'BrowUp.R' }])
  assert.deepEqual(parsed.profile, { animationSpeed: 0.8, blinkFrequency: 2 })
})

const rejected = {
  'a version other than 1, 2 or 3': { version: 4 },
  'a profile in a version 2 config': { version: 2, profile: { animationSpeed: 1 } },
  'brows in a version 2 config': { version: 2, expressions: { browLeft: [{ node: 'Head', target: 'Brow' }] } },
  'a profile speed above 2': { version: 3, profile: { animationSpeed: 2.5 } },
  'an unknown profile key': { version: 3, profile: { mood: 1 } },
  'anchors in a version 1 config': { version: 1, anchors: { head: { node: 'Head' } } },
  'an anchor with neither node nor position': { version: 2, anchors: { head: {} } },
  'an anchor rotation of zero length': { version: 2, anchors: { head: { position: [0, 0, 0], rotation: [0, 0, 0, 0] } } },
  'an anchor name longer than 64 characters': { version: 2, anchors: { ['a'.repeat(65)]: { node: 'Head' } } },
  'an unknown top-level key': { version: 1, clips: [] },
  'an unknown expression': { version: 1, expressions: { smile: [] } },
  'a binding without a target': { version: 1, expressions: { blinkLeft: [{ node: 'Eye.L' }] } },
  'an empty node name': { version: 1, expressions: { blinkLeft: [{ node: '', target: 'Blink' }] } },
  'a jump above 0.3': { version: 1, motion: { jumpHeight: 0.31 } },
  'a negative tilt': { version: 1, motion: { tiltDegrees: -1 } },
  'a tilt given as a string': { version: 1, motion: { tiltDegrees: '16' } },
  'an array': [],
}

for (const [name, config] of Object.entries(rejected)) {
  test(`rejects ${name} as INVALID_CONFIG`, () => {
    assert.throws(() => parseConfig(config), { name: 'CharacterError', code: 'INVALID_CONFIG' })
  })
}
