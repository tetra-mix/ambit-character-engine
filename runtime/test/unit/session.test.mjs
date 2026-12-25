import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Session } from '../../dist/session/session.js'
import { keyOf } from '../../dist/session/normalize.js'

const reported = []
globalThis.reportError = error => reported.push(error)

const tick = () => new Promise(done => setTimeout(done))
const coded = (code, message = code) => Object.assign(new Error(message), { code })
const aborted = () => new DOMException('aborted', 'AbortError')

/** Work that the test finishes by hand. It rejects when its signal is aborted, like fetch. */
class Gate {
  constructor(name, signal) {
    this.name = name
    this.promise = new Promise((resolve, reject) => Object.assign(this, { resolve, reject }))
    this.promise.catch(() => {})
    signal?.addEventListener('abort', () => { this.aborted = true; this.reject(aborted()) })
  }
}

/** Keeps the state a real Character would hold. Work whose name is in `held` waits for the test. */
class FakeCharacter {
  constructor(world, options) {
    Object.assign(this, { world, options, source: options.package ?? options.model, slots: {}, behaviorsSet: {}, assets: new Map() })
    Object.assign(this, { activity: 'None', profile: {}, fps: options.fps, paused: !options.autoPlay, destroyed: false, listeners: new Set() })
    this.log = []
    const { log } = this
    this.interactions = { reset: () => { this.interaction = null }, configure: config => { this.interaction = config } }
    this.fits = options.appearance ? { ...options.appearance.parts } : {}
    this.style = options.appearance ? { morphs: options.appearance.morphs, materials: options.appearance.materials } : {}
    this.appearance = {
      describe: () => world.custom ?? null,
      setPart: async (slot, part) => {
        this.fitting?.[slot]?.reject(aborted())
        const work = world.gate(`part ${part}`)
        this.fitting = { ...this.fitting, [slot]: work }
        await work.promise
        log.push(`part ${slot} ${part}`)
        this.fits[slot] = part
      },
      setStyle: style => {
        if (style.morphs?.faceWidth > 1) throw coded('INVALID_APPEARANCE')
        log.push('style')
        this.style = style
      },
    }
    this.behaviors = {
      reset: a => { log.push(`reset ${a}`); delete this.behaviorsSet[a] },
      override: (a, d) => { this.use(d.accessories); log.push(`override ${a}`); this.behaviorsSet[a] = d },
      patch: (a, p) => { this.use(p.accessories); if (p.bad) throw coded('INVALID_BEHAVIOR'); log.push(`patch ${a}`); this.behaviorsSet[a] = { ...this.behaviorsSet[a], ...p } },
    }
    this.accessories = {
      preload: async entry => {
        const spec = typeof entry === 'string' ? world.manifests[entry] : entry
        await world.work(`preload ${typeof entry === 'string' ? entry : entry.id}`)
        const old = this.assets.get(spec.id)
        if (old && old.key !== keyOf(spec)) {
          if (!old.held) old.leaving = false
          this.collect()
          if (this.assets.has(spec.id)) throw world.duplicate(spec.id)
        }
        this.assets.set(spec.id, { key: keyOf(spec), held: true })
        log.push(`preload ${spec.id}`)
        return spec.id
      },
      unload: id => {
        log.push(`unload ${id}`)
        const asset = this.assets.get(id)
        if (asset) asset.held = false
        this.collect()
      },
      equip: async (slot, options) => {
        const pending = { gate: undefined }
        this.pending?.[slot]?.reject(aborted())
        if (options.asset && !this.assets.get(options.asset)?.held) throw coded('UNKNOWN_ASSET')
        if (options.id && Object.values(this.slots).some(o => o.id === options.id)) throw coded('DUPLICATE_ID')
        if (options.model) {
          const work = world.gate(`equip ${options.model}`)
          this.pending = { ...this.pending, [slot]: work }
          await work.promise
        }
        if (this.destroyed) throw aborted()
        this.slots[slot] = options
        log.push(`equip ${slot}`)
        this.collect()
        return pending.gate
      },
      unequip: slot => {
        log.push(`unequip ${slot}`)
        this.pending?.[slot]?.reject(aborted())
        const had = this.slots[slot]
        delete this.slots[slot]
        if (had?.asset && world.leaving) {
          this.assets.get(had.asset).leaving = true
        }
        this.collect()
        return had !== undefined
      },
    }
  }

  use(slots) {
    for (const slot of Object.values(slots ?? {})) if (!this.assets.get(slot)?.held) throw coded('UNKNOWN_ASSET')
  }

  collect() {
    for (const [id, a] of this.assets) {
      const used = Object.values(this.slots).some(o => o.asset === id) ||
        Object.values(this.behaviorsSet).some(d => Object.values(d.accessories ?? {}).includes(id))
      if (!a.held && !a.leaving && !used) this.assets.delete(id)
    }
  }

  async swap(source, { signal }) {
    await this.world.work(`load ${source}`, signal)
    if (this.destroyed) throw aborted()
    this.log.push(`load ${source}`)
    this.source = source
  }

  loadPackage(url, options) { return this.swap(url, options) }
  loadModel(model, config, options) { return this.swap(model, options) }
  setActivity(activity) { if (activity === 'Sleeping') throw new TypeError('Unknown activity'); this.log.push(`activity ${activity}`); this.activity = activity }
  setProfile(profile) { if (profile.animationSpeed > 2) throw new RangeError('animationSpeed'); this.profile = profile }
  resetProfile() { this.profile = {} }
  setFps(fps) { this.fps = fps }
  pause() { this.paused = true }
  resume() { this.paused = false }
  play(motion) { this.log.push(`play ${motion}`); return 'started' }
  on(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  emit(event) { for (const listener of [...this.listeners]) listener(event) }
  destroy() { this.destroyed = true; this.world.live--; for (const work of Object.values(this.pending ?? {})) work.reject(aborted()) }
}

function setup(initial, options = {}) {
  const world = {
    held: new Set(), gates: [], characters: [], live: 0, most: 0, manifests: {}, leaving: 0, failing: new Map(),
    duplicate: id => Object.assign(new world.CharacterError('DUPLICATE_ID', id)),
    gate(name, signal) {
      const gate = new Gate(name, signal)
      world.gates.push(gate)
      if (world.failing.has(name)) gate.reject(world.failing.get(name))
      else if (!world.held.has(name)) gate.resolve()
      return gate
    },
    work: (name, signal) => world.gate(name, signal).promise,
    open: name => world.gates.filter(g => g.name === name).at(-1),
    count: name => world.gates.filter(g => g.name === name).length,
    get character() { return world.characters.at(-1) },
    ...options,
  }
  const make = async o => {
    world.asked = [...(world.asked ?? []), o.appearance]
    if (o.appearance && world.badLook) throw coded('UNKNOWN_PART')
    await world.work(`create ${o.package ?? o.model}`, world.deaf ? undefined : o.signal)
    world.live++
    world.most = Math.max(world.most, world.live)
    const character = new FakeCharacter(world, o)
    world.characters.push(character)
    return character
  }
  world.start = (state = initial) => {
    const session = new Session(state, make)
    const seen = []
    session.subscribe(() => seen.push(session.getSnapshot()))
    return Object.assign(world, { session, seen })
  }
  world.start()
  return world
}

const { CharacterError } = await import('../../dist/types.js')
const world = (state, options) => setup(state, { CharacterError, ...options })
const A = { source: { package: 'a' } }
const from = pkg => ({ source: { package: pkg } })
const canvas = () => ({})
const failures = w => {
  const out = []
  for (const { failures } of w.seen) for (const failure of failures) if (!out.includes(failure)) out.push(failure)
  return out.map(f => [f.step, f.key, f.error.code ?? f.error.name])
}

test('the whole state is applied before the session is ready', async () => {
  const w = world({
    ...A, activity: 'Thinking', profile: { animationSpeed: 1.5 }, interactions: { enabled: true }, fps: 30, paused: true,
    assets: [{ id: 'hat', model: 'hat.glb' }], behaviors: { Working: { accessories: { headwear: 'hat' } } },
    accessories: { headwear: { asset: 'hat' } },
  })
  assert.equal(w.session.getSnapshot().phase, 'idle')
  assert.equal(w.characters.length, 0)
  await w.session.mount(canvas())
  const { phase, pending, character, failure, desiredRevision, appliedRevision } = w.session.getSnapshot()
  assert.deepEqual({ phase, pending, failure, desiredRevision, appliedRevision },
    { phase: 'ready', pending: false, failure: null, desiredRevision: 1, appliedRevision: 1 })
  assert.equal(character, w.character)
  assert.deepEqual([character.activity, character.profile, character.interaction, character.fps, character.paused],
    ['Thinking', { animationSpeed: 1.5 }, { enabled: true }, 30, true])
  assert.deepEqual(character.slots, { headwear: { asset: 'hat' } })
  assert.deepEqual(character.log, ['activity Thinking', 'preload hat', 'reset Working', 'override Working', 'equip headwear'])
})

test('activity, pause, fps and profile do not wait for a slow or a failed load', async () => {
  const w = world({ ...A, activity: 'Working', assets: [{ id: 'hat', model: 'hat.glb' }] })
  w.held.add('preload hat')
  w.session.mount(canvas())
  await tick()
  assert.equal(w.character.activity, 'Working')
  assert.deepEqual([w.session.getSnapshot().phase, w.session.getSnapshot().pending], ['loading', true])
  assert.equal(w.session.getSnapshot().character, w.character)
  w.session.update({ ...A, activity: 'Error', paused: true, fps: 30, profile: { idleFrequency: 2 }, assets: [{ id: 'hat', model: 'hat.glb' }] })
  assert.deepEqual([w.character.activity, w.character.paused, w.character.fps, w.character.profile], ['Error', true, 30, { idleFrequency: 2 }])
  assert.equal(w.session.play('Wink'), 'started')
  w.open('preload hat').reject(coded('FETCH_FAILED'))
  await tick()
  assert.equal(w.session.getSnapshot().phase, 'error')
  w.session.update({ ...A, activity: 'Ready', assets: [{ id: 'hat', model: 'hat.glb' }] })
  assert.equal(w.character.activity, 'Ready')
  await tick()
  assert.equal(w.count('preload hat'), 1, 'a change of activity does not repeat the failed download')
  assert.deepEqual(failures(w), [['assets', '{"id":"hat","model":"hat.glb"}', 'FETCH_FAILED']])
})

test('taking props away returns to the defaults and leaves other slots alone', async () => {
  const w = world({ ...A, activity: 'Working', profile: { animationSpeed: 2 }, interactions: { drag: true }, paused: true, fps: 30,
    behaviors: { Working: { posture: 'bowed' } }, accessories: { eyewear: { model: 'g.glb' } } })
  await w.session.mount(canvas())
  await w.character.accessories.equip('headwear', { model: 'mine.glb' })
  w.session.update(A)
  await tick()
  const c = w.character
  assert.deepEqual([c.activity, c.profile, c.interaction, c.paused, c.fps, c.behaviorsSet, c.slots],
    ['None', {}, null, false, 60, {}, { headwear: { model: 'mine.glb' } }])
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('the same meaning is a no-op whatever the key order', async () => {
  const buffer = new ArrayBuffer(4)
  const w = world({ source: { model: buffer }, profile: { animationSpeed: 1, idleFrequency: 2 } })
  await w.session.mount(canvas())
  const before = w.session.getSnapshot()
  const seen = w.seen.length
  w.session.update({ profile: { idleFrequency: 2, animationSpeed: 1, blinkFrequency: undefined }, source: { model: buffer }, activity: 'None' })
  assert.equal(w.session.getSnapshot(), before)
  assert.equal(w.seen.length, seen)
  w.session.update({ source: { model: new ArrayBuffer(4) }, profile: { animationSpeed: 1, idleFrequency: 2 } })
  await tick()
  assert.equal(w.character.source.byteLength, 4)
  assert.notEqual(w.character.source, buffer)
})

test('later changes to the objects passed in are not seen', async () => {
  const accessories = { eyewear: { model: 'g.glb', transform: { position: [0, 0, 0] } } }
  const w = world({ ...A, accessories })
  accessories.eyewear.transform.position[0] = 9
  await w.session.mount(canvas())
  assert.deepEqual(w.character.slots.eyewear.transform.position, [0, 0, 0])
})

test('A, B, C in a row loads C at once and drops B', async () => {
  const w = world(A)
  await w.session.mount(canvas())
  w.held.add('load b')
  w.session.update(from('b'))
  await tick()
  assert.equal(w.session.getSnapshot().phase, 'loading')
  assert.equal(w.session.getSnapshot().character, w.character, 'the old character stays while the next one loads')
  w.session.update(from('c'))
  await tick()
  assert.equal(w.open('load b').aborted, true)
  assert.deepEqual([w.character.source, w.session.getSnapshot().phase], ['c', 'ready'])
  assert.deepEqual(failures(w), [])
  assert.equal(w.characters.length, 1)
})

test('going back to A stops B, also when B could no longer be stopped', async () => {
  const w = world(A)
  await w.session.mount(canvas())
  w.held.add('load b')
  w.session.update(from('b'))
  await tick()
  w.session.update(A)
  await tick()
  assert.deepEqual([w.character.source, w.count('load a'), w.session.getSnapshot().phase], ['a', 0, 'ready'])

  w.session.update(from('b'))
  await tick()
  w.open('load b').resolve()
  await Promise.resolve()
  w.session.update(A)
  await tick()
  await tick()
  assert.deepEqual([w.character.source, w.session.getSnapshot().phase], ['a', 'ready'])
})

test('a failed source keeps the old model, is not repeated, and can be retried', async () => {
  const w = world(A)
  await w.session.mount(canvas())
  w.failing.set('load bad', coded('INVALID_PACKAGE'))
  w.session.update(from('bad'))
  await tick()
  const { phase, failure, appliedRevision, character } = w.session.getSnapshot()
  assert.deepEqual([phase, failure.step, failure.revision, appliedRevision, character.source], ['error', 'source', 2, 1, 'a'])
  w.session.update({ ...from('bad'), accessories: { eyewear: { model: 'g.glb' } } })
  await tick()
  assert.equal(w.count('load bad'), 1)
  assert.deepEqual(w.character.slots, { eyewear: { model: 'g.glb' } })
  w.failing.clear()
  w.session.retry()
  await tick()
  assert.deepEqual([w.character.source, w.session.getSnapshot().phase, w.session.getSnapshot().appliedRevision], ['bad', 'ready', 3])
})

test('a stale failure is silent', async () => {
  const w = world(A)
  await w.session.mount(canvas())
  w.held.add('equip slow.glb')
  w.session.update({ ...A, accessories: { eyewear: { model: 'slow.glb' } } })
  await tick()
  const slow = w.open('equip slow.glb')
  w.session.update({ ...A, accessories: { eyewear: { model: 'fast.glb' } } })
  slow.reject(coded('FETCH_FAILED'))
  await tick()
  assert.deepEqual(w.character.slots, { eyewear: { model: 'fast.glb' } })

  w.held.add('load b').add('preload hat')
  w.session.update({ ...from('b'), assets: [{ id: 'hat', model: 'hat.glb' }] })
  await tick()
  w.session.update(from('c'))
  w.open('load b').reject(coded('FETCH_FAILED'))
  await tick()
  w.session.update({ ...from('c'), assets: [{ id: 'hat', model: 'hat.glb' }] })
  await tick()
  w.session.update(from('c'))
  w.open('preload hat').reject(coded('FETCH_FAILED'))
  await tick()
  assert.deepEqual(failures(w), [])
  assert.deepEqual([w.character.source, w.session.getSnapshot().phase], ['c', 'ready'])
})

test('an accessory taken away while it loads is not left behind', async () => {
  const w = world(A)
  await w.session.mount(canvas())
  w.held.add('equip slow.glb')
  w.session.update({ ...A, accessories: { eyewear: { model: 'slow.glb' } } })
  await tick()
  w.session.update(A)
  w.open('equip slow.glb').resolve()
  await tick()
  assert.deepEqual(w.character.slots, {})
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('going back to the equipped accessory cancels the one that was loading', async () => {
  const eyewear = model => ({ ...A, accessories: { eyewear: { model } } })
  const w = world(eyewear('one.glb'))
  await w.session.mount(canvas())
  w.held.add('equip two.glb')
  w.session.update(eyewear('two.glb'))
  await tick()
  w.session.update(eyewear('one.glb'))
  await tick()
  w.open('equip two.glb').resolve()
  await tick()
  assert.deepEqual(w.character.slots, { eyewear: { model: 'one.glb' } })
})

test('one failed accessory does not stop the others, and is retried when the accessories change', async () => {
  const accessories = { eyewear: { asset: 'glasses' }, headwear: { model: 'hat.glb' } }
  const w = world({ ...A, accessories })
  await w.session.mount(canvas())
  assert.deepEqual(w.character.slots, { headwear: { model: 'hat.glb' } })
  assert.deepEqual([w.session.getSnapshot().phase, w.session.getSnapshot().appliedRevision], ['error', 0])
  assert.equal(w.session.getSnapshot().character, w.character)
  w.session.update({ ...A, accessories, assets: [{ id: 'glasses', model: 'g.glb' }] })
  await tick()
  assert.deepEqual(w.character.slots.eyewear, { asset: 'glasses' })
  assert.equal(w.session.getSnapshot().phase, 'ready')
  assert.deepEqual(failures(w), [['accessories', 'eyewear', 'UNKNOWN_ASSET']])
})

test('an attachment ID can be reused in the same slot and in another one', async () => {
  const w = world({ ...A, accessories: { eyewear: { id: 'x', model: 'one.glb' } } })
  await w.session.mount(canvas())
  w.session.update({ ...A, accessories: { eyewear: { id: 'x', model: 'two.glb' } } })
  await tick()
  assert.equal(w.character.slots.eyewear.model, 'two.glb')
  w.session.update({ ...A, accessories: { headwear: { id: 'x', model: 'two.glb' } } })
  await tick()
  assert.deepEqual(w.character.slots, { headwear: { id: 'x', model: 'two.glb' } })
  assert.deepEqual(failures(w), [])
})

for (const form of ['an object', 'a URL']) {
  test(`another asset takes the same ID though the old one is still leaving (${form})`, async () => {
    const manifests = { 'v1.json': { id: 'hat', model: 'v1.glb' }, 'v2.json': { id: 'hat', model: 'v2.glb' } }
    const entry = name => (form === 'a URL' ? `${name}.json` : manifests[`${name}.json`])
    const state = name => ({ ...A, assets: [entry(name)], accessories: { headwear: { asset: 'hat' } },
      behaviors: { Working: { accessories: { headwear: 'hat' } } } })
    const w = world(state('v1'), { manifests, leaving: true })
    await w.session.mount(canvas())
    w.session.update(state('v2'))
    await tick()
    assert.deepEqual(failures(w), [])
    assert.equal(w.session.getSnapshot().phase, 'ready')
    assert.equal(w.character.assets.get('hat').key, keyOf(manifests['v2.json']))
    assert.deepEqual(w.character.slots, { headwear: { asset: 'hat' } })
    assert.deepEqual(w.character.behaviorsSet, { Working: { accessories: { headwear: 'hat' } } })
  })
}

test('an asset that someone else still wears keeps its ID, and only that one is reported', async () => {
  const v = n => [{ id: 'hat', model: `v${n}.glb` }]
  const w = world({ ...A, assets: v(1) })
  await w.session.mount(canvas())
  await w.character.accessories.equip('mine', { asset: 'hat' })
  w.session.update({ ...A, assets: [...v(2), { id: 'g', model: 'g.glb' }], accessories: { eyewear: { asset: 'g' } } })
  await tick()
  assert.deepEqual(failures(w), [['assets', keyOf(v(2)[0]), 'DUPLICATE_ID']])
  assert.deepEqual(w.character.slots, { mine: { asset: 'hat' }, eyewear: { asset: 'g' } })
  w.character.accessories.unequip('mine')
  w.session.retry()
  await tick()
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('two URLs for one asset keep it until both are gone', async () => {
  const manifests = { './hat.json': { id: 'hat', model: 'h.glb' }, '/hat.json': { id: 'hat', model: 'h.glb' } }
  const w = world({ ...A, assets: ['./hat.json', '/hat.json'] }, { manifests })
  await w.session.mount(canvas())
  w.session.update({ ...A, assets: ['/hat.json'] })
  await tick()
  assert.equal(w.character.assets.get('hat').held, true)
  w.session.update(A)
  await tick()
  assert.equal(w.character.assets.size, 0)
})

test('an asset taken away while its manifest loads is unloaded, or kept if it is wanted again', async () => {
  const manifests = { 'hat.json': { id: 'hat', model: 'h.glb' } }
  const wearing = { ...A, assets: ['hat.json'] }
  const w = world(A, { manifests })
  await w.session.mount(canvas())
  w.held.add('preload hat.json')
  w.session.update(wearing)
  await tick()
  w.session.update(A)
  await tick()
  assert.equal(w.session.getSnapshot().phase, 'ready')
  w.session.update(wearing)
  await tick()
  assert.equal(w.count('preload hat.json'), 1)
  w.session.update(A)
  await tick()
  w.open('preload hat.json').resolve()
  await tick()
  assert.equal(w.character.assets.size, 0)
})

test('a half-applied behavior is reset before the retry and when it is taken away', async () => {
  const bad = { ...A, behaviors: { Working: { posture: 'bowed' } }, behaviorPatches: { Working: { bad: true } } }
  const w = world(bad)
  await w.session.mount(canvas())
  assert.deepEqual(failures(w), [['behaviors', 'Working', 'INVALID_BEHAVIOR']])
  assert.deepEqual(w.character.behaviorsSet, { Working: { posture: 'bowed' } })
  w.session.update(A)
  await tick()
  assert.deepEqual(w.character.behaviorsSet, {})
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('an invalid setting is reported once and cleared by the next value', async () => {
  const w = world(A)
  await w.session.mount(canvas())
  w.session.update({ ...A, activity: 'Sleeping' })
  w.session.update({ ...A, activity: 'Sleeping', profile: { animationSpeed: 9 } })
  assert.deepEqual(failures(w), [['activity', undefined, 'TypeError'], ['profile', undefined, 'RangeError']])
  w.session.update({ ...A, activity: 'Ready' })
  assert.deepEqual([w.session.getSnapshot().phase, w.session.getSnapshot().failure], ['ready', null])
})

test('a remount on the same canvas waits for the old creation, and only one character lives', async () => {
  const shared = canvas()
  const w = world(A, { deaf: true })
  w.held.add('create a')
  w.session.mount(shared).catch(() => {})
  await tick()
  w.session.dispose()
  const first = w.open('create a')
  w.start()
  const mounted = w.session.mount(shared)
  await tick()
  assert.equal(w.count('create a'), 1)
  w.held.clear()
  first.resolve()
  await mounted
  assert.deepEqual([w.characters.length, w.live, w.most], [2, 1, 1])
  assert.equal(w.characters[0].destroyed, true)
  assert.throws(() => new Session(A, () => {}).mount(shared), { name: 'InvalidStateError' })
})

test('changing the source while the character is created restarts with the new one', async () => {
  const w = world(A)
  w.held.add('create a')
  const mounted = w.session.mount(canvas())
  await tick()
  w.session.update(from('b'))
  await mounted
  assert.deepEqual([w.characters.length, w.character.source, w.open('create a').aborted], [1, 'b', true])
  assert.deepEqual(failures(w), [])
})

test('a failed creation rejects mount and another source recovers', async () => {
  const w = world(from('bad'))
  w.failing.set('create bad', coded('INVALID_MODEL'))
  await assert.rejects(w.session.mount(canvas()), { code: 'INVALID_MODEL' })
  assert.deepEqual([w.session.getSnapshot().phase, w.session.getSnapshot().character], ['error', null])
  w.session.update({ ...from('bad'), activity: 'Working' })
  await tick()
  assert.equal(w.count('create bad'), 1)
  w.session.update({ ...A, activity: 'Working' })
  await tick()
  assert.deepEqual([w.session.getSnapshot().phase, w.character.activity], ['ready', 'Working'])
})

test('dispose stops everything, twice is once, and nothing is told afterwards', async () => {
  const w = world({ ...A, accessories: { eyewear: { model: 'slow.glb' } } })
  w.held.add('equip slow.glb')
  const events = []
  w.session.onEvent(e => events.push(e))
  const mounted = w.session.mount(canvas())
  await tick()
  w.session.dispose()
  w.session.dispose()
  const seen = w.seen.length
  await assert.rejects(mounted, { name: 'AbortError' })
  w.character.emit({ type: 'start', motion: 'Wink' })
  await tick()
  assert.deepEqual([w.live, w.seen.length, events.length], [0, seen, 0])
  assert.deepEqual([w.session.getSnapshot().phase, w.session.getSnapshot().character], ['disposed', null])
  for (const call of [() => w.session.update(A), () => w.session.mount(canvas()), () => w.session.play('Wink')]) {
    assert.throws(call, { name: 'InvalidStateError' })
  }
})

test('a lost context fails the session and retry makes a new character with the same state', async () => {
  const w = world({ ...A, activity: 'Working', accessories: { eyewear: { model: 'g.glb' } } })
  await w.session.mount(canvas())
  const events = []
  w.session.onEvent(e => events.push(e.type))
  w.character.emit({ type: 'error', code: 'CONTEXT_LOST', message: 'lost' })
  assert.deepEqual([w.session.getSnapshot().phase, w.session.getSnapshot().failure.step, events], ['error', 'context', ['error']])
  w.session.retry()
  await tick()
  assert.deepEqual([w.characters.length, w.live, w.character.activity, w.character.slots, w.session.getSnapshot().phase],
    [2, 1, 'Working', { eyewear: { model: 'g.glb' } }, 'ready'])
})

test('listeners may call back into the session, and one that throws does not stop the others', async () => {
  const w = world(A)
  let calls = 0
  w.session.subscribe(() => { throw new Error('listener') })
  w.session.subscribe(() => {
    calls++
    if (w.session.getSnapshot().phase === 'ready' && w.character.activity === 'None') w.session.update({ ...from('b'), activity: 'Ready' })
  })
  await w.session.mount(canvas())
  await tick()
  assert.deepEqual([w.character.source, w.character.activity, w.session.getSnapshot().phase], ['b', 'Ready', 'ready'])
  assert.ok(calls > 0)
  assert.ok(reported.every(e => e.message === 'listener'))
})

test('every failure is listed, the first one leads, and the list keeps its identity', async () => {
  const w = world({ ...A, accessories: { eyewear: { asset: 'x' }, headwear: { asset: 'y' } }, profile: { animationSpeed: 9 } })
  await w.session.mount(canvas())
  const { failures: list, failure } = w.session.getSnapshot()
  assert.deepEqual(list.map(f => [f.step, f.key]), [['profile', undefined], ['accessories', 'eyewear'], ['accessories', 'headwear']])
  assert.equal(failure, list[0])
  w.session.update({ ...A, accessories: { eyewear: { asset: 'x' }, headwear: { asset: 'y' } }, profile: { animationSpeed: 9 }, activity: 'Ready' })
  assert.equal(w.session.getSnapshot().failures, list)
})

test('a source must be one thing', () => {
  for (const source of [undefined, {}, { package: 'a', model: 'b' }, { package: 'a', config: {} }]) {
    assert.throws(() => new Session({ source }, () => {}), TypeError)
  }
})

const custom = { characterId: 'doll', slots: { hair: { default: 'cap', required: false }, eyes: { default: 'round', required: true } } }
const look = (parts, morphs, extra) => ({ ...A, appearance: { version: 2, characterId: 'doll', parts, morphs, accessories: {}, ...extra } })

test('a character starts in the wanted look, and only what changes is applied later', async () => {
  const w = world(look({ hair: 'tall' }, { faceWidth: 0.5 }), { custom })
  await w.session.mount(canvas())
  assert.deepEqual(w.asked[0].parts, { hair: 'tall' })
  assert.deepEqual(w.character.log, [])
  w.session.update(look({ hair: 'tall', eyes: 'flat' }, { faceWidth: 0.5 }))
  await tick()
  w.session.update(look({ hair: 'tall', eyes: 'flat' }, { faceWidth: 0.6 }))
  assert.deepEqual(w.character.log, ['part eyes flat', 'style'])
  assert.equal(w.character.style.morphs.faceWidth, 0.6)
  w.session.update(A)
  await tick()
  assert.deepEqual(w.character.fits, { hair: 'cap', eyes: 'round' })
  assert.deepEqual(w.character.style, {})
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('colors do not wait for a part, and the last of several parts wins', async () => {
  const w = world(look({}), { custom })
  await w.session.mount(canvas())
  w.held.add('part a')
  w.session.update(look({ hair: 'a' }))
  await tick()
  w.session.update(look({ hair: 'a' }, { faceWidth: 1 }))
  assert.equal(w.character.style.morphs.faceWidth, 1)
  w.session.update(look({ hair: 'b' }, { faceWidth: 1 }))
  await tick()
  assert.equal(w.character.fits.hair, 'b')
  assert.deepEqual(failures(w), [])
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('a part that is taken back while it loads leaves the default', async () => {
  const w = world(look({}), { custom })
  await w.session.mount(canvas())
  w.held.add('part a')
  w.session.update(look({ hair: 'a' }))
  await tick()
  w.session.update(look({}))
  await tick()
  assert.equal(w.character.fits.hair, 'cap')
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('one bad part does not keep the rest of the look away', async () => {
  const w = world(look({ hair: 'none', eyes: 'flat' }, { faceWidth: 1 }), { custom, badLook: true, failing: new Map([['part none', coded('UNKNOWN_PART')]]) })
  await w.session.mount(canvas())
  assert.equal(w.character.fits.eyes, 'flat')
  assert.equal(w.character.style.morphs.faceWidth, 1)
  assert.deepEqual(failures(w), [['appearance', 'hair', 'UNKNOWN_PART']])
  w.session.update(look({ hair: 'tall', eyes: 'flat' }, { faceWidth: 1 }))
  await tick()
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('a rejected style is reported and a good one clears it', async () => {
  const w = world(look({}), { custom })
  await w.session.mount(canvas())
  w.session.update(look({}, { faceWidth: 2 }))
  assert.deepEqual(w.session.getSnapshot().failures.map(f => [f.step, f.key]), [['appearance', 'style']])
  w.session.update(look({}, { faceWidth: 1 }))
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('a style that was refused stays reported until it is another one, and is tried again on request', async () => {
  const w = world(look({}), { custom })
  await w.session.mount(canvas())
  const phase = () => w.session.getSnapshot().phase
  const bad = { faceWidth: 2 }
  w.session.update(look({}, bad))
  w.session.update(look({ hair: 'a' }, bad))
  await tick()
  assert.equal(phase(), 'error', 'another change does not hide it')
  w.session.retry()
  await tick()
  assert.equal(phase(), 'error', 'a retry does not hide it')
  assert.equal(w.session.getSnapshot().failures.length, 1)
  w.session.update(look({ hair: 'a' }))
  await tick()
  assert.equal(phase(), 'ready', 'the style from before is still on')
})

test('a look for another character is not applied, and is reported once', async () => {
  const w = world(look({ hair: 'a' }, { faceWidth: 1 }, { characterId: 'cat' }), { custom, badLook: true })
  await w.session.mount(canvas())
  assert.deepEqual(w.character.log, [])
  assert.deepEqual(failures(w), [['appearance', undefined, 'INVALID_APPEARANCE']])
  w.session.update(look({ hair: 'a' }))
  await tick()
  assert.equal(w.character.fits.hair, 'a')
  assert.equal(w.session.getSnapshot().phase, 'ready')
})

test('accessories of the look are worn, and those given directly win', async () => {
  const accessories = { headwear: { model: 'cap.glb' }, eyewear: { model: 'a.glb' } }
  const w = world({ ...look({}, {}, { accessories }), accessories: { eyewear: { model: 'b.glb' }, headwear: undefined } }, { custom })
  await w.session.mount(canvas())
  assert.equal(w.character.slots.eyewear.model, 'b.glb')
  assert.equal(w.session.getSnapshot().phase, 'ready')
})
