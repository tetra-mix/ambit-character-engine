import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBehavior } from '../../dist/behaviors.js'

const BODY = 1
const EYES = 6
const eyeMotions = new Set([2, 3, 4, 19, 20, 21])
const runtime = { motionChannels: index => (eyeMotions.has(index) ? EYES : BODY) }
const assets = {
  behaviorAsset(id, where) {
    if (id !== 'glasses') throw Object.assign(new Error(`${where}: ${id}`), { code: 'UNKNOWN_ASSET' })
    return { handle: 7, anchor: 'face', transform: { position: [0, 0, 10] }, materials: ['Frame', 'Lens'] }
  },
}
const parse = value => parseBehavior(value, 'definition', runtime, assets)

test('a definition is encoded in the order the runtime reads it and copied as given', () => {
  const input = {
    posture: 'drowsy',
    onEnter: { mode: 'parallel', animations: [{ animation: 'SlowNod' }, { animation: 'Wink', speed: 2 }] },
    idle: { selection: 'random', interval: [100, 200], animations: [{ animation: 'LookAround', weight: 3 }], avoidRepeat: true },
    accessories: { eyewear: 'glasses', headwear: null },
  }
  const { definition, encoded, slots } = parse(input)
  assert.deepEqual(definition, input)
  assert.notEqual(definition.onEnter, input.onEnter)
  assert.deepEqual(encoded, [3, 1, 1, 0, 2, 7, 1, 1, 4, 2, 1, 1, 0, 1, 1, 100, 200, 1, 5, 1, 1, 3, 0])
  assert.deepEqual(slots, [
    ['eyewear', { handle: 7, anchor: 'face', transform: [0, 0, 10, 0, 0, 0, 1, 1, 1, 1], follow: 0, transition: 2, dynamics: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], materials: [0] }],
    ['headwear', null],
  ])
})

test('a slot can carry equip options that override the asset defaults', () => {
  const input = { accessories: {
    eyewear: { asset: 'glasses', anchor: 'head', transform: { scale: [2, 2, 2] }, followMode: 'deform', transition: 'pop' },
    headwear: { asset: 'glasses', visible: false },
  } }
  const { definition, slots } = parse(input)
  assert.deepEqual(definition, input)
  assert.deepEqual(slots, [
    ['eyewear', { handle: 7, anchor: 'head', transform: [0, 0, 10, 0, 0, 0, 1, 2, 2, 2], follow: 1, transition: 1, dynamics: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], materials: [0] }],
    ['headwear', null],
  ])
  for (const bad of [{ asset: 'glasses', transition: 'fade' }, { asset: 'glasses', materials: { Frame: { color: 'red' } } }, { anchor: 'face' }, 7]) {
    assert.throws(() => parse({ accessories: { eyewear: bad } }), { code: 'INVALID_BEHAVIOR' })
  }
})

test('a slot can recolor the asset materials by name', () => {
  const input = { accessories: { eyewear: { asset: 'glasses', materials: { Lens: { opacity: 0.4 }, Frame: { color: '#fff' } } } } }
  const { definition, slots } = parse(input)
  assert.deepEqual(definition, input)
  assert.deepEqual(slots[0][1].materials, [2, 1, -1, 0, 0, 0.4, 0, 1, 1, 1, -1])
  assert.throws(() => parse({ accessories: { eyewear: { asset: 'glasses', materials: { Strap: {} } } } }), { code: 'UNKNOWN_MATERIAL' })
})

test('a slot takes the asset dynamics unless it turns them off or sets its own', () => {
  const swaying = { lookup: () => ({ handle: 7, anchor: 'head', dynamics: { maxAngle: 12 }, materials: [] }) }
  const slots = parseBehavior({ accessories: {
    a: 'hat',
    b: { asset: 'hat', dynamics: null },
    c: { asset: 'hat', dynamics: { frequency: 2, rotationAxes: [false, true, false] } },
  } }, 'b', runtime, { behaviorAsset: swaying.lookup }).slots.map(([, spec]) => spec.dynamics)
  assert.deepEqual(slots, [
    [1, 5, 0.7, 0.03, 12, 1, 1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 2, 0.7, 0.03, 8, 1, 1, 1, 0, 1, 0],
  ])
  assert.throws(() => parseBehavior({ accessories: { a: { asset: 'hat', dynamics: { frequency: 30 } } } }, 'b', runtime,
    { behaviorAsset: swaying.lookup }), { code: 'INVALID_BEHAVIOR' })
})

test('an empty definition only holds the neutral posture', () => {
  assert.deepEqual(parse({}), { definition: {}, encoded: [0, 0, 0, 0], slots: [] })
})

const rejected = {
  'an unknown key': { pose: 'drowsy' },
  'an unknown posture': { posture: 'sleepy' },
  'a base motion': { onEnter: { mode: 'sequence', animations: [{ animation: 'Float' }] } },
  'an unknown animation': { onEnter: { mode: 'sequence', animations: [{ animation: 'Moonwalk' }] } },
  'a speed above 3': { onEnter: { mode: 'sequence', animations: [{ animation: 'Wink', speed: 4 }] } },
  'a zero weight': { idle: { selection: 'random', interval: [0, 1], animations: [{ animation: 'Wink', weight: 0 }] } },
  'a weight in a group': { onEnter: { mode: 'sequence', animations: [{ animation: 'Wink', weight: 1 }] } },
  'an empty group': { onEnter: { mode: 'sequence', animations: [] } },
  'nine animations in a group': { onEnter: { mode: 'sequence', animations: Array(9).fill({ animation: 'Wink' }) } },
  'a reversed interval': { idle: { selection: 'random', interval: [2, 1], animations: [{ animation: 'Wink' }] } },
  'an interval above ten minutes': { idle: { selection: 'random', interval: [0, 600001], animations: [{ animation: 'Wink' }] } },
  'two body animations in parallel': { onEnter: { mode: 'parallel', animations: [{ animation: 'SlowNod' }, { animation: 'ChinDip' }] } },
  'a slot name with a space': { accessories: { 'eye wear': 'glasses' } },
  'an accessory that is not a string': { accessories: { eyewear: 3 } },
}

for (const [name, value] of Object.entries(rejected)) {
  test(`rejects ${name} as INVALID_BEHAVIOR`, () => {
    assert.throws(() => parse(value), { name: 'CharacterError', code: 'INVALID_BEHAVIOR' })
  })
}

test('an accessory that was not preloaded is UNKNOWN_ASSET', () => {
  assert.throws(() => parse({ accessories: { eyewear: 'monocle' } }), { code: 'UNKNOWN_ASSET' })
})
