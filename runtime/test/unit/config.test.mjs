import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseConfig } from '../../dist/config.js'

const boy = JSON.parse(readFileSync(new URL('../../../docs/v0.1/boy.json', import.meta.url)))

test('the boy config binds both eyes and keeps the motion values', () => {
  assert.deepEqual(parseConfig(boy), {
    jumpHeight: 0.15,
    tiltDegrees: 16,
    expressions: [], overrideBlink: [],
    bindings: [
      { face: 0, node: 'Eye.L', target: 'Blink' },
      { face: 0, node: 'Glint.L', target: 'Blink' },
      { face: 1, node: 'Eye.R', target: 'Blink' },
      { face: 1, node: 'Glint.R', target: 'Blink' },
    ],
    anchors: [],
    profile: {},
    measurements: [],
    overrides: [],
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

test('the v0.2 boy config resolves seven anchors on the head', () => {
  const v2 = JSON.parse(readFileSync(new URL('../../../docs/v0.2/boy.json', import.meta.url)))
  assert.deepEqual(parseConfig(v2).anchors.map(a => a.name), ['head', 'face', 'neck', 'leftEar', 'rightEar', 'front', 'back'])
})

test('a missing config uses the defaults', () => {
  assert.deepEqual(parseConfig(undefined), { jumpHeight: 0.15, tiltDegrees: 16, expressions: [], overrideBlink: [], bindings: [], anchors: [], profile: {}, measurements: [], overrides: [] })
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
  'a version other than 1 to 5': { version: 0 },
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

test('a version 4 config adds measurements and per-accessory overrides', () => {
  const parsed = parseConfig({
    version: 4,
    measurements: { eyeDistance: 0.32, 'ear.width': 0.1 },
    accessoryOverrides: { glasses: { position: [0, 0.02, 0.01], scale: [1.05, 1.05, 1.05] }, hat: {} },
  })
  assert.deepEqual(parsed.measurements, [['eyeDistance', 0.32], ['ear.width', 0.1]])
  assert.deepEqual(parsed.overrides, [
    ['glasses', [0, 0.02, 0.01, 0, 0, 0, 1, 1.05, 1.05, 1.05]],
    ['hat', [0, 0, 0, 0, 0, 0, 1, 1, 1, 1]],
  ])
  assert.deepEqual(parseConfig({ version: 4 }).measurements, [])
})

for (const [name, config] of Object.entries({
  'measurements in version 3': { version: 3, measurements: { eyeDistance: 0.3 } },
  'overrides in version 2': { version: 2, accessoryOverrides: {} },
  'a zero measurement': { version: 4, measurements: { eyeDistance: 0 } },
  'a measurement above 4': { version: 4, measurements: { eyeDistance: 4.5 } },
  'a measurement name with a space': { version: 4, measurements: { 'eye distance': 0.3 } },
  'an override position outside -1..1': { version: 4, accessoryOverrides: { glasses: { position: [0, 1.5, 0] } } },
  'an override with a zero scale': { version: 4, accessoryOverrides: { glasses: { scale: [1, 0, 1] } } },
  'an unknown override key': { version: 4, accessoryOverrides: { glasses: { offset: [0, 0, 0] } } },
  'version 6': { version: 6 },
  'an expression of its own in version 4': { version: 4, expressions: { smile: [] } },
  'an expression name with a space': { version: 5, expressions: { 'big smile': [] } },
  'more than 28 expressions of its own': { version: 5, expressions: Object.fromEntries(Array.from({ length: 29 }, (_, i) => [`e${i}`, []])) },
})) {
  test(`rejects ${name} as INVALID_CONFIG`, () => {
    assert.throws(() => parseConfig(config), { code: 'INVALID_CONFIG' })
  })
}

test('overrideBlink names own expressions only', () => {
  const expressions = { blinkLeft: [], pout: [], smile: [] }
  assert.deepEqual(parseConfig({ version: 5, expressions, overrideBlink: ['smile'] }).overrideBlink, [5])
  for (const bad of [{ version: 5, expressions, overrideBlink: ['blinkLeft'] }, { version: 5, overrideBlink: ['smile'] },
    { version: 5, expressions, overrideBlink: 'smile' }, { version: 4, overrideBlink: [] }]) {
    assert.throws(() => parseConfig(bad), { code: 'INVALID_CONFIG' })
  }
})

test('a version 5 config adds expressions with names of its own', () => {
  const parsed = parseConfig({
    version: 5,
    expressions: { smile: [{ node: 'Head', target: 'Smile' }], blinkLeft: [{ node: 'Head', target: 'Blink.L' }], pout: [] },
  })
  assert.deepEqual(parsed.expressions, ['smile', 'pout'])
  assert.deepEqual(parsed.bindings, [
    { face: 0, node: 'Head', target: 'Blink.L' },
    { face: 4, node: 'Head', target: 'Smile' },
  ])
})
