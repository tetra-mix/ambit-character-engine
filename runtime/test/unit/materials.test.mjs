import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Check } from '../../dist/check.js'
import { encodeMaterials, mergeMaterial, parseMaterials } from '../../dist/materials.js'

const check = new Check('INVALID_ATTACHMENT')

test('colors are sRGB hex turned linear, and unset fields are sent as -1', () => {
  const overrides = parseMaterials({ Frame: { color: '#FF0080' }, Lens: { color: '#fff', opacity: 0.25 }, Band: {} }, 'm', check)
  const encoded = encodeMaterials(overrides, ['Lens', 'Frame', 'Band'], 'm')
  assert.equal(encoded[0], 3)
  assert.deepEqual(encoded.slice(1, 6).map(v => +v.toFixed(4)), [1, 1, 0, 0.2159, -1])
  assert.deepEqual(encoded.slice(6, 11), [0, 1, 1, 1, 0.25])
  assert.deepEqual(encoded.slice(11), [2, -1, 0, 0, -1])
})

test('wrong values, unknown keys and more than 16 materials are rejected as INVALID_ATTACHMENT', () => {
  const many = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`M${i}`, {}]))
  for (const bad of [{ F: { color: '#12345' } }, { F: { color: 'red' } }, { F: { opacity: 1.5 } }, { F: { tint: '#fff' } }, many, []]) {
    assert.throws(() => parseMaterials(bad, 'm', check), { code: 'INVALID_ATTACHMENT' })
  }
})

test('a name must be on exactly one material of the model', () => {
  assert.throws(() => encodeMaterials({ Strap: {} }, ['Frame'], 'm'), { code: 'UNKNOWN_MATERIAL' })
  assert.throws(() => encodeMaterials({ '': {} }, ['', 'Frame'], 'm'), { code: 'UNKNOWN_MATERIAL' })
  assert.throws(() => encodeMaterials({ Frame: {} }, ['Frame', 'Lens', 'Frame'], 'm'), { code: 'AMBIGUOUS_MATERIAL' })
  assert.deepEqual(encodeMaterials({}, ['Frame', 'Frame'], 'm'), [0])
})

test('setting a field keeps the other fields of that material', () => {
  const merged = mergeMaterial({ Lens: { color: '#000', opacity: 0.4 } }, 'Lens', { color: '#fff' }, check)
  assert.deepEqual(merged, { Lens: { color: '#fff', opacity: 0.4 } })
})
