import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { serve } from './serve.mjs'

const CAT = '/3Dmodels/cat/SoftCat.glb'
const CAT_CONFIG = '/docs/v0.1/cat.json'
const SPHERE = '/runtime/test/fixtures/sphere.glb'
const CAT_V2 = '/docs/v0.2/cat.json'
const ACC = '/runtime/test/fixtures/accessories/'
const output = new URL('./output/', import.meta.url)
mkdirSync(output, { recursive: true })

const server = await serve()
const base = `http://127.0.0.1:${server.address().port}`
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})

const sleep = ms => new Promise(done => setTimeout(done, ms))

async function openPage() {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setViewport({ width: 512, height: 1024, deviceScaleFactor: 1 })
  await page.goto(`${base}/runtime/test/browser/fixture.html`)
  await page.waitForFunction('window.ready')
  await page.evaluate(() => {
    window.events = { a: [], b: [] }
    window.make = async (id, options = {}) => {
      const c = await Character.create({ canvas: document.getElementById(id), ...options })
      c.on(e => events[id].push(e))
      window[id] = c
      return c.getAnimations().length
    }
  })
  page.errors = errors
  return page
}

async function shot(page, name, id = 'a') {
  const box = await page.$eval(`#${id}`, el => el.getBoundingClientRect().toJSON())
  const png = await page.screenshot({ omitBackground: true, clip: { x: box.x, y: box.y, width: 512, height: 512 } })
  if (name) writeFileSync(new URL(`${name}.png`, output), png)
  return Buffer.from(png).toString('base64')
}

async function analyze(page, first, second) {
  return page.evaluate(async (first, second) => {
    const decode = async b64 => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const c = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = c.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      return ctx.getImageData(0, 0, bitmap.width, bitmap.height)
    }
    const a = await decode(first)
    const alpha = (x, y) => a.data[(y * a.width + x) * 4 + 3]
    let covered = 0
    for (let i = 3; i < a.data.length; i += 4) covered += a.data[i] > 0
    const result = {
      corner: Math.max(alpha(2, 2), alpha(a.width - 3, 2), alpha(2, a.height - 3), alpha(a.width - 3, a.height - 3)),
      center: alpha(a.width >> 1, a.height >> 1),
      coverage: covered / (a.width * a.height),
    }
    if (second) {
      const b = await decode(second)
      result.changedLeft = 0
      result.changedRight = 0
      for (let y = 0; y < a.height; y++) {
        for (let x = 0; x < a.width; x++) {
          const i = (y * a.width + x) * 4
          const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2])
          if (d > 24) x < a.width / 2 ? result.changedLeft++ : result.changedRight++
        }
      }
    }
    return result
  }, first, second)
}

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('stage 1: the cat appears front and side with a transparent background', async page => {
  const started = Date.now()
  assert.equal(await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG]), 36)
  const createMs = Date.now() - started
  await sleep(300)
  const front = await analyze(page, await shot(page, 'cat-front'))
  assert.equal(front.corner, 0)
  assert.equal(front.center, 255)
  assert.ok(front.coverage > 0.2 && front.coverage < 0.9, `coverage ${front.coverage}`)
  await page.evaluate(() => a.play('TurnToProfile'))
  await sleep(1000)
  const side = await analyze(page, await shot(page, 'cat-side'))
  assert.equal(side.center, 255)
  assert.ok(Math.abs(side.coverage - front.coverage) > 0.02, 'the profile silhouette differs from the front')
  return `create ${createMs} ms`
})

test('stage 2: blinkLeft closes the eye on the character\'s left only', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  await page.evaluate(() => a.pause())
  await sleep(100)
  const open = await shot(page)
  assert.equal(await page.evaluate(() => a.setExpression('blinkLeft', 1)), true)
  await sleep(100)
  const left = await shot(page, 'cat-blink-left')
  const diff = await analyze(page, open, left)
  assert.equal(diff.changedLeft, 0)
  assert.ok(diff.changedRight > 100, `changed ${diff.changedRight}`)
  await page.evaluate(() => { a.setExpression('blinkLeft', null); a.setExpression('blinkRight', 1) })
  await sleep(100)
  const right = await analyze(page, open, await shot(page))
  assert.equal(right.changedRight, 0)
  assert.ok(right.changedLeft > 100)
})

test('stage 2: play reports one start and one end', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
  await page.waitForFunction(() => events.a.length >= 2, { timeout: 20000 })
  assert.deepEqual(await page.evaluate(() => events.a), [
    { type: 'start', motion: 'Wink' },
    { type: 'end', motion: 'Wink', reason: 'finished' },
  ])
})

test('stage 4: cat → sphere → cat changes the available motions', async page => {
  assert.equal(await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG]), 36)
  await page.evaluate((s, c) => a.loadModel(s, c), SPHERE, CAT_CONFIG)
  assert.equal(await page.evaluate(() => a.getAnimations().length), 30)
  assert.equal(await page.evaluate(() => a.play('Wink')), 'unsupported')
  assert.equal(await page.evaluate(() => a.setExpression('blinkLeft', 1)), false)
  assert.equal(await page.evaluate(() => events.a.filter(e => e.code === 'BINDING_MISSING').length), 4)
  await sleep(200)
  const sphere = await analyze(page, await shot(page, 'sphere'))
  assert.equal(sphere.center, 255)
  await page.evaluate((m, c) => a.loadModel(m, c), CAT, CAT_CONFIG)
  assert.equal(await page.evaluate(() => a.getAnimations().length), 36)
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
})

test('stage 4: a failed swap keeps the previous model usable', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  const codes = await page.evaluate(async () => {
    const out = []
    for (const model of ['/missing.glb', new ArrayBuffer(16)]) {
      try { await a.loadModel(model) } catch (e) { out.push(e.code) }
    }
    try { await a.loadModel('/3Dmodels/cat/SoftCat.glb', { version: 3 }) } catch (e) { out.push(e.code) }
    return out
  })
  assert.deepEqual(codes, ['FETCH_FAILED', 'INVALID_MODEL', 'INVALID_CONFIG'])
  assert.equal(await page.evaluate(() => a.getAnimations().length), 36)
  assert.equal(await page.evaluate(() => a.play('LookAround')), 'started')
})

test('stage 4: a newer loadModel aborts the older one', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  const result = await page.evaluate(async (sphere, cat, config) => {
    const older = a.loadModel(sphere).then(() => 'resolved', e => e.name)
    const newer = a.loadModel(cat, config).then(() => 'resolved', e => e.name)
    return [await older, await newer, a.getAnimations().length]
  }, SPHERE, CAT, CAT_CONFIG)
  assert.deepEqual(result, ['AbortError', 'resolved', 36])
})

test('stage 5: overlapping pause and hidden tab do not fast-forward', async page => {
  await page.evaluate(m => make('a', { model: m }), SPHERE)
  await page.evaluate(() => {
    window.hidden = false
    Object.defineProperty(document, 'hidden', { get: () => window.hidden })
    a.play('LookAround')
  })
  await sleep(300)
  await page.evaluate(() => { a.pause(); window.hidden = true; document.dispatchEvent(new Event('visibilitychange')) })
  await sleep(1500)
  await page.evaluate(() => a.resume())
  await sleep(600)
  assert.equal(await page.evaluate(() => events.a.length), 1, 'still hidden, so the motion has not ended')
  const resumed = await page.evaluate(() => {
    window.hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    return performance.now()
  })
  await page.waitForFunction(() => events.a.length === 2, { timeout: 5000 })
  const endedAfter = (await page.evaluate(() => performance.now())) - resumed
  assert.ok(endedAfter > 1800, `ended ${endedAfter} ms after resuming`)
  return `ended ${Math.round(endedAfter)} ms after the last stop reason cleared`
})

test('stage 5: two characters are independent', async page => {
  await page.evaluate(m => Promise.all([make('a', { model: m[0], config: m[1] }), make('b', { model: m[0], config: m[1] })]), [CAT, CAT_CONFIG])
  await page.evaluate(() => { a.pause(); a.play('Wink'); b.play('Wink') })
  await page.waitForFunction(() => events.b.length >= 2, { timeout: 30000 })
  const result = await page.evaluate(() => [events.a.length, events.b.length])
  assert.deepEqual(result, [0, 2])
})

test('stage 5: destroy cancels, releases and blocks further calls', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  const result = await page.evaluate(async () => {
    a.play('TurnToProfile')
    await new Promise(r => setTimeout(r, 100))
    a.destroy()
    a.destroy()
    let error
    try { a.play('Wink') } catch (e) { error = e.name }
    const count = events.a.length
    await new Promise(r => setTimeout(r, 300))
    return { error, events: events.a, grew: events.a.length !== count }
  })
  assert.equal(result.error, 'InvalidStateError')
  assert.deepEqual(result.events, [
    { type: 'start', motion: 'TurnToProfile' },
    { type: 'end', motion: 'TurnToProfile', reason: 'cancelled' },
  ])
  assert.equal(result.grew, false)
})

test('stage 5: calling destroy, stop or loadModel from a listener is safe', async page => {
  await page.evaluate(m => make('a', { model: m }), SPHERE)
  const result = await page.evaluate(async () => {
    const seen = []
    a.on(e => {
      seen.push(e.reason ?? e.type)
      if (e.reason !== 'cancelled') return
      a.destroy()
      try { a.stop() } catch (error) { seen.push(error.name) }
      a.loadModel('/x.glb').catch(error => seen.push(error.name))
    })
    a.play('LookAround')
    a.destroy()
    await new Promise(r => setTimeout(r, 200))
    return seen
  })
  assert.deepEqual(result, ['start', 'cancelled', 'InvalidStateError', 'InvalidStateError'])
})

test('stage 5: the cat comes back after the WebGL context is lost and restored', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  await page.evaluate(async () => {
    const ext = document.getElementById('a').getContext('webgl2').getExtension('WEBGL_lose_context')
    ext.loseContext()
    await new Promise(r => setTimeout(r, 200))
    ext.restoreContext()
  })
  await sleep(1000)
  const after = await analyze(page, await shot(page))
  assert.equal(after.center, 255)
  assert.deepEqual(await page.evaluate(() => events.a.filter(e => e.type === 'error')), [])
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
})

test('contract: invalid arguments throw without breaking the character', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  const names = await page.evaluate(() => {
    const out = []
    const attempt = fn => { try { fn(); out.push('ok') } catch (e) { out.push(e.name) } }
    attempt(() => a.play('Jump'))
    attempt(() => a.play('Wink', { speed: 5 }))
    attempt(() => a.play('Wink', { intensity: NaN }))
    attempt(() => a.setExpression('blinkLeft', 1.5))
    attempt(() => a.setActivity('Sleeping'))
    attempt(() => a.play('Wink'))
    return out
  })
  assert.deepEqual(names, ['TypeError', 'RangeError', 'RangeError', 'RangeError', 'TypeError', 'ok'])
})

test('contract: autoPlay false starts stopped with the neutral pose drawn', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1], autoPlay: false }), [CAT, CAT_CONFIG])
  await sleep(200)
  assert.equal((await analyze(page, await shot(page))).center, 255)
  assert.equal(await page.evaluate(() => a.play('Wink')), 'blocked')
  await page.evaluate(() => a.resume())
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
})

test('contract: stop cancels synchronously and draws the neutral pose', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [CAT, CAT_CONFIG])
  await sleep(200)
  const front = await analyze(page, await shot(page))
  await page.evaluate(() => a.play('TurnToProfile'))
  await sleep(900)
  const during = await page.evaluate(() => { a.stop(); return events.a.map(e => e.reason ?? e.type) })
  assert.deepEqual(during, ['start', 'cancelled'])
  await sleep(200)
  const stopped = await analyze(page, await shot(page))
  assert.ok(Math.abs(stopped.coverage - front.coverage) < 0.01, `${stopped.coverage} vs ${front.coverage}`)
})

test('contract: binding warnings reach listeners registered after create', async page => {
  const result = await page.evaluate(async model => {
    const config = { version: 1, expressions: {
      blinkLeft: [{ node: 'Nope', target: 'Blink' }],
      blinkRight: [{ node: 'Eye.R', target: 'Blink' }, { node: 'Glint.R', target: 'Blink' }],
    } }
    await make('a', { model, config })
    await new Promise(r => setTimeout(r, 100))
    return { warnings: events.a.map(e => e.code), expressions: a.getExpressions() }
  }, CAT)
  assert.deepEqual(result, { warnings: ['BINDING_MISSING'], expressions: ['blinkRight'] })
})

async function topCoverage(page, b64) {
  return page.evaluate(async b64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = c.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height >> 2).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) n += d[i] > 0
    return n
  }, b64)
}

const withAssets = (extra = {}) => ({
  model: CAT, config: CAT_V2, autoPlay: false,
  assets: [
    { id: 'hat', model: `${ACC}hat.glb`, anchor: 'head', slot: 'headwear' },
    { id: 'glasses', model: `${ACC}glasses.glb`, anchor: 'face', slot: 'eyewear' },
    { id: 'sunglasses', model: `${ACC}sunglasses.glb`, anchor: 'face', slot: 'eyewear' },
  ],
  ...extra,
})

test('v0.2: a hat and glasses are drawn together and follow the anchors', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const bare = await topCoverage(page, await shot(page))
  const ids = await page.evaluate(async () => [
    await a.accessories.equip('headwear', { asset: 'hat' }),
    await a.accessories.equip('eyewear', { asset: 'glasses' }),
  ])
  await sleep(300)
  const dressed = await topCoverage(page, await shot(page, 'cat-hat-glasses'))
  assert.ok(dressed > bare * 1.3, `top coverage ${bare} → ${dressed}`)
  assert.deepEqual(await page.evaluate(() => a.accessories.list().map(i => [i.id, i.asset, i.slot, i.shown])),
    [[ids[0], 'hat', 'headwear', true], [ids[1], 'glasses', 'eyewear', true]])
  assert.deepEqual(await page.evaluate(() => a.getAnchors().sort()),
    ['back', 'face', 'front', 'head', 'leftEar', 'neck', 'rightEar'])
})

test('v0.2: a preloaded asset is equipped without fetching again', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const fetched = []
  page.on('request', r => { if (r.url().endsWith('.glb')) fetched.push(r.url()) })
  await page.evaluate(async () => {
    await a.accessories.equip('headwear', { asset: 'hat' })
    await a.accessories.attach({ asset: 'hat', id: 'second', slot: 'spare' })
  })
  assert.deepEqual(fetched, [])
  assert.equal(await page.evaluate(async () => {
    await a.accessories.preload({ id: 'hat', model: '/runtime/test/fixtures/accessories/hat.glb', anchor: 'head', slot: 'headwear' })
    return a.accessories.list().length
  }), 2)
  assert.deepEqual(fetched, [])
  const fromJson = await page.evaluate(async () => {
    await a.accessories.preload('/runtime/test/fixtures/accessories/round-glasses.json')
    return a.accessories.get(await a.accessories.attach({ asset: 'round-glasses' }))
  })
  assert.deepEqual(fromJson.slot, 'eyewear')
  assert.deepEqual(fromJson.transform.position, [0, 0, 10])
  assert.ok(fetched.length === 1 && fetched[0].endsWith('/accessories/glasses.glb'), fetched.join())
})

test('v0.2: a failed swap keeps the previous accessory', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const codes = await page.evaluate(async () => {
    await a.accessories.equip('eyewear', { asset: 'glasses' })
    const out = []
    for (const model of ['/missing.glb', new ArrayBuffer(16)]) {
      try { await a.accessories.equip('eyewear', { model, anchor: 'face' }) } catch (e) { out.push(e.code) }
    }
    return out
  })
  assert.deepEqual(codes, ['FETCH_FAILED', 'INVALID_MODEL'])
  assert.deepEqual(await page.evaluate(() => a.accessories.list().map(i => [i.asset, i.shown])), [['glasses', true]])
})

test('v0.2: the last equip on a slot wins and the earlier one is aborted', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const result = await page.evaluate(async () => {
    const first = a.accessories.equip('eyewear', { model: '/runtime/test/fixtures/accessories/sunglasses.glb', anchor: 'face' })
    const second = a.accessories.equip('eyewear', { asset: 'glasses' })
    const outcome = await first.then(() => 'resolved', e => e.name)
    await second
    await new Promise(r => setTimeout(r, 300))
    return { outcome, list: a.accessories.list().map(i => i.asset) }
  })
  assert.deepEqual(result, { outcome: 'AbortError', list: ['glasses'] })
})

test('v0.2: a model without the anchor hides the accessory and the cat brings it back', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const result = await page.evaluate(async m => {
    await a.accessories.equip('eyewear', { asset: 'glasses' })
    await a.loadModel(m.sphere)
    await new Promise(r => setTimeout(r, 50))
    const hidden = a.accessories.list()[0].shown
    const warnings = events.a.filter(e => e.type === 'warning').map(e => e.code)
    await a.loadModel(m.cat, m.config)
    return { hidden, warnings, shown: a.accessories.list()[0].shown }
  }, { sphere: SPHERE, cat: CAT, config: CAT_V2 })
  assert.deepEqual(result, { hidden: false, warnings: ['ANCHOR_MISSING'], shown: true })
})

test('v0.2: accessories come back after the WebGL context is restored', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  await page.evaluate(() => a.accessories.equip('headwear', { asset: 'hat' }))
  await sleep(200)
  const before = await shot(page)
  await page.evaluate(async () => {
    const ext = document.getElementById('a').getContext('webgl2').getExtension('WEBGL_lose_context')
    ext.loseContext()
    await new Promise(r => setTimeout(r, 200))
    ext.restoreContext()
  })
  await sleep(1000)
  const diff = await analyze(page, before, await shot(page))
  assert.ok(diff.changedLeft + diff.changedRight < 200, `changed ${diff.changedLeft + diff.changedRight} pixels`)
  assert.equal(await page.evaluate(() => a.accessories.list()[0].shown), true)
})

test('v0.2: an activity swaps the eyewear and restores the base, keeping a change made meanwhile', async page => {
  await page.evaluate(o => make('a', o), withAssets({
    behaviors: { Searching: { accessories: { eyewear: 'glasses' }, idle: { selection: 'random', interval: [2000, 4000], animations: [{ animation: 'LookAround' }] } } },
  }))
  const result = await page.evaluate(async () => {
    await a.accessories.equip('eyewear', { asset: 'sunglasses', id: 'base' })
    a.setActivity('Searching')
    const during = a.accessories.get('base').shown
    await a.accessories.equip('eyewear', { asset: 'hat', anchor: 'face', id: 'changed' })
    const changedDuring = a.accessories.get('changed').shown
    a.setActivity('None')
    return { during, changedDuring, after: a.accessories.list().map(i => [i.id, i.shown]) }
  })
  assert.deepEqual(result, { during: false, changedDuring: false, after: [['changed', true]] })
})

test('v0.2: behaviors are validated, copied and reset', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const result = await page.evaluate(async () => {
    const codes = []
    const attempt = fn => { try { fn() } catch (e) { codes.push(e.code ?? e.name) } }
    const good = { onEnter: { mode: 'sequence', animations: [{ animation: 'CuriousTilt' }, { animation: 'DoubleBlink' }] } }
    a.behaviors.override('Searching', good)
    good.onEnter.animations.pop()
    attempt(() => a.behaviors.override('Searching', { onEnter: { mode: 'parallel', animations: [{ animation: 'SlowNod' }, { animation: 'CuriousTilt' }] } }))
    attempt(() => a.behaviors.override('Searching', { idle: { selection: 'random', interval: [5, 1], animations: [{ animation: 'Wink' }] } }))
    attempt(() => a.behaviors.override('Searching', { accessories: { eyewear: 'monocle' } }))
    attempt(() => a.behaviors.override('Searching', { onEnter: { mode: 'sequence', animations: [{ animation: 'Breathe' }] } }))
    attempt(() => a.behaviors.override('Sleeping', {}))
    const kept = a.behaviors.get('Searching').onEnter.animations.length
    a.behaviors.reset('Searching')
    return { codes, kept, reset: a.behaviors.get('Searching').onEnter.animations[0].animation, def: a.behaviors.getDefault('Payment').posture }
  })
  assert.deepEqual(result, {
    codes: ['INVALID_BEHAVIOR', 'INVALID_BEHAVIOR', 'UNKNOWN_ASSET', 'INVALID_BEHAVIOR', 'TypeError'],
    kept: 2, reset: 'LookAround', def: 'bowed',
  })
})

test('v0.2: attachment errors name the problem', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const codes = await page.evaluate(async () => {
    const out = []
    const attempt = async fn => { try { await fn() } catch (e) { out.push(e.code ?? e.name) } }
    await attempt(() => a.accessories.attach({ asset: 'hat', anchor: 'tail' }))
    await attempt(() => a.accessories.attach({ asset: 'monocle' }))
    await a.accessories.attach({ asset: 'hat', id: 'x' })
    await attempt(() => a.accessories.attach({ asset: 'hat', id: 'x' }))
    await attempt(() => a.accessories.attach({ asset: 'hat', transform: { scale: [0, 1, 1] } }))
    await attempt(() => a.accessories.equip('eyewear', { asset: 'glasses', slot: 'headwear' }))
    await attempt(() => a.accessories.preload({ id: 'hat', model: new ArrayBuffer(8) }))
    out.push(a.accessories.setVisible('nope', false), a.accessories.setTransform('x', { position: [0, 10, 0] }))
    return out
  })
  assert.deepEqual(codes, ['UNKNOWN_ANCHOR', 'UNKNOWN_ASSET', 'DUPLICATE_ID', 'INVALID_ATTACHMENT', 'INVALID_ATTACHMENT',
    'DUPLICATE_ID', false, true])
})

test('v0.2: create rejects when an asset cannot be loaded', async page => {
  const code = await page.evaluate(async o => {
    try { await make('a', o) } catch (e) { return e.code }
  }, withAssets({ assets: [{ id: 'gone', model: '/missing.glb', anchor: 'head' }] }))
  assert.equal(code, 'FETCH_FAILED')
})

let failed = 0
for (const { name, fn } of tests) {
  const page = await openPage()
  try {
    const note = await fn(page)
    assert.deepEqual(page.errors, [])
    console.log(`ok   ${name}${note ? ` (${note})` : ''}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${name}\n     ${error.message.split('\n').join('\n     ')}`)
  } finally {
    await page.close()
  }
}
await browser.close()
server.close()
console.log(`${tests.length} tests, ${failed} failed`)
process.exitCode = failed ? 1 : 0
