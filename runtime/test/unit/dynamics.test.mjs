import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Check } from '../../dist/check.js'
import { encodeDynamics, parseDynamics } from '../../dist/dynamics.js'

const check = new Check('INVALID_ATTACHMENT')

test('an empty object turns dynamics on with the defaults, and off is all zeros', () => {
  assert.deepEqual(encodeDynamics(parseDynamics({}, 'd', check)), [1, 5, 0.7, 0.03, 8, 1, 1, 1, 1, 1, 1])
  assert.deepEqual(encodeDynamics(null), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(encodeDynamics(parseDynamics({ maxOffset: 0, translationAxes: [true, false, true] }, 'd', check)),
    [1, 5, 0.7, 0, 8, 1, 0, 1, 1, 1, 1])
})

test('values outside the ranges are rejected', () => {
  for (const bad of [{ frequency: 0.4 }, { frequency: 21 }, { dampingRatio: 0.05 }, { dampingRatio: 3 }, { maxOffset: 0.3 },
    { maxAngle: -1 }, { maxAngle: 46 }, { rotationAxes: [true, true] }, { translationAxes: [1, 0, 1] }, { spring: 1 }, null]) {
    assert.throws(() => parseDynamics(bad, 'd', check), { code: 'INVALID_ATTACHMENT' }, JSON.stringify(bad))
  }
})
