import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ACTIVITIES, MOTIONS } from '../../dist/types.js'

test('the Rust core knows the activities and motions by the same names, in the same order', () => {
  const source = readFileSync(new URL('../../crates/ambit-core/src/motion.rs', import.meta.url), 'utf8')
  const activities = /^ +Activity \{([^}]*)\}/m.exec(source)[1].match(/\w+/g)
  const motions = /^motions! \{\n([^}]*)^\}/m.exec(source)[1].matchAll(/^ +(\w+):/gm)
  assert.deepEqual(activities, [...ACTIVITIES])
  assert.deepEqual([...motions].map(m => m[1]), [...MOTIONS])
})
