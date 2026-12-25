import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ACTIVITIES, MOTIONS } from '../../dist/types.js'

test('the native renderer knows the activities and motions by the same names, in the same order', () => {
  const source = readFileSync(new URL('../../cpp/core/names.cpp', import.meta.url), 'utf8')
  const names = [...source.matchAll(/"(\w+)",/g)].map(m => m[1])
  assert.deepEqual(names, [...ACTIVITIES, ...MOTIONS])
})
