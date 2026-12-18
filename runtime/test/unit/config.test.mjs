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
      { eye: 0, node: 'Eye.L', target: 'Blink' },
      { eye: 0, node: 'Glint.L', target: 'Blink' },
      { eye: 1, node: 'Eye.R', target: 'Blink' },
      { eye: 1, node: 'Glint.R', target: 'Blink' },
    ],
  })
})

test('a missing config uses the defaults', () => {
  assert.deepEqual(parseConfig(undefined), { jumpHeight: 0.15, tiltDegrees: 16, bindings: [] })
})

const rejected = {
  'a version other than 1': { version: 2 },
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
