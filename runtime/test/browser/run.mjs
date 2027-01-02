import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { serve } from './serve.mjs'

const BOY_PACKAGE = '/3Dmodels/boy/character.json'
const BOY = '/3Dmodels/boy/model.glb'
const BOY_CONFIG = '/docs/v0.1/boy.json'
const SPHERE = '/runtime/test/fixtures/sphere.glb'
const BOY_V2 = '/docs/v0.2/boy.json'
const ACC = '/3Dmodels/accessories/'
const output = new URL('./output/', import.meta.url)
mkdirSync(output, { recursive: true })

// GPU=webgpu draws with WebGPU. SHARD=1/3 runs the first third of the tests.
const gpu = process.env.GPU ?? 'webgl'
const server = await serve()
const base = `http://127.0.0.1:${server.address().port}`
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ...gpu === 'webgpu' ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader'] : []],
})

const sleep = ms => new Promise(done => setTimeout(done, ms))

/** Runs in the page. Adds loseGpu(), restoreGpu() and countBuffers(), which gives a function that tells how many buffers were added. */
function useGpu(gpu) {
  let live = 0
  window.countBuffers = () => {
    const before = live
    return () => live - before
  }
  if (gpu === 'webgl') {
    delete Navigator.prototype.gpu
    const { createBuffer, deleteBuffer } = WebGL2RenderingContext.prototype
    WebGL2RenderingContext.prototype.createBuffer = function () { live++; return createBuffer.call(this) }
    WebGL2RenderingContext.prototype.deleteBuffer = function (x) { live--; deleteBuffer.call(this, x) }
    let ext
    window.loseGpu = () => {
      ext = document.getElementById('a').getContext('webgl2').getExtension('WEBGL_lose_context')
      ext.loseContext()
    }
    window.restoreGpu = () => ext.restoreContext()
    return
  }
  const { createBuffer, destroy } = GPUDevice.prototype
  const { destroy: destroyBuffer } = GPUBuffer.prototype
  GPUDevice.prototype.createBuffer = function (o) { live++; return createBuffer.call(this, o) }
  GPUBuffer.prototype.destroy = function () { live--; destroyBuffer.call(this) }
  const { requestDevice } = GPUAdapter.prototype
  let device
  let available = Promise.resolve()
  let restore
  GPUAdapter.prototype.requestDevice = async function (o) {
    await available
    return device = await requestDevice.call(this, o)
  }
  window.loseGpu = () => {
    available = new Promise(done => { restore = done })
    destroy.call(device)
  }
  window.restoreGpu = () => restore()
}

async function openPage() {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setViewport({ width: 512, height: 1024, deviceScaleFactor: 1 })
  await page.evaluateOnNewDocument(useGpu, gpu)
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
      let changedMask = 0
      result.changedLeft = 0
      result.changedRight = 0
      for (let y = 0; y < a.height; y++) {
        for (let x = 0; x < a.width; x++) {
          const i = (y * a.width + x) * 4
          if ((a.data[i + 3] > 0) !== (b.data[i + 3] > 0)) changedMask++
          const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2])
          if (d > 24) x < a.width / 2 ? result.changedLeft++ : result.changedRight++
        }
      }
      result.silhouetteDiff = changedMask / (a.width * a.height)
    }
    return result
  }, first, second)
}

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('stage 1: the boy appears front and side with a transparent background', async page => {
  const started = Date.now()
  assert.equal(await page.evaluate(pkg => make('a', { package: pkg }), BOY_PACKAGE), 54)
  assert.deepEqual(await page.evaluate(() => a.getAnchors().sort()),
    ['back', 'ear.left', 'ear.right', 'face', 'front', 'head', 'neck'])
  const createMs = Date.now() - started
  await sleep(300)
  const frontImage = await shot(page, 'boy-front')
  const front = await analyze(page, frontImage)
  assert.equal(front.corner, 0)
  assert.equal(front.center, 255)
  assert.ok(front.coverage > 0.2 && front.coverage < 0.9, `coverage ${front.coverage}`)
  await page.evaluate(() => a.play('TurnToProfile'))
  await sleep(1000)
  // Two poses can cover the same area with different outlines. Compare the masks.
  const side = await analyze(page, await shot(page, 'boy-side'), frontImage)
  assert.equal(side.center, 255)
  assert.equal(side.corner, 0)
  assert.ok(side.silhouetteDiff > 0.02, `profile silhouette change: ${side.silhouetteDiff}`)
  return `create ${createMs} ms`
})

test('stage 2: blinkLeft closes the eye on the character\'s left only', async page => {
  await page.evaluate(pkg => make('a', { package: pkg }), BOY_PACKAGE)
  await page.evaluate(() => a.pause())
  await sleep(100)
  const open = await shot(page)
  assert.equal(await page.evaluate(() => a.setExpression('blinkLeft', 1)), true)
  await sleep(100)
  const left = await shot(page, 'boy-blink-left')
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
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
  await page.waitForFunction(() => events.a.length >= 2, { timeout: 20000 })
  assert.deepEqual(await page.evaluate(() => events.a), [
    { type: 'start', motion: 'Wink' },
    { type: 'end', motion: 'Wink', reason: 'finished' },
  ])
})

test('stage 4: boy → sphere → boy changes the available motions', async page => {
  assert.equal(await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG]), 54)
  await page.evaluate((s, c) => a.loadModel(s, c), SPHERE, BOY_CONFIG)
  assert.equal(await page.evaluate(() => a.getAnimations().length), 48)
  assert.equal(await page.evaluate(() => a.play('Wink')), 'unsupported')
  assert.equal(await page.evaluate(() => a.setExpression('blinkLeft', 1)), false)
  assert.equal(await page.evaluate(() => events.a.filter(e => e.code === 'BINDING_MISSING').length), 4)
  await sleep(200)
  const sphere = await analyze(page, await shot(page, 'sphere'))
  assert.equal(sphere.center, 255)
  await page.evaluate((m, c) => a.loadModel(m, c), BOY, BOY_CONFIG)
  assert.equal(await page.evaluate(() => a.getAnimations().length), 54)
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
})

test('stage 4: a failed swap keeps the previous model usable', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
  const codes = await page.evaluate(async () => {
    const out = []
    for (const model of ['/missing.glb', new ArrayBuffer(16)]) {
      try { await a.loadModel(model) } catch (e) { out.push(e.code) }
    }
    try { await a.loadModel('/3Dmodels/boy/model.glb', { version: 6 }) } catch (e) { out.push(e.code) }
    return out
  })
  assert.deepEqual(codes, ['FETCH_FAILED', 'INVALID_MODEL', 'INVALID_CONFIG'])
  assert.equal(await page.evaluate(() => a.getAnimations().length), 54)
  assert.equal(await page.evaluate(() => a.play('LookAround')), 'started')
})

test('stage 4: a newer loadModel aborts the older one', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
  const result = await page.evaluate(async (sphere, boy, config) => {
    const older = a.loadModel(sphere).then(() => 'resolved', e => e.name)
    const newer = a.loadModel(boy, config).then(() => 'resolved', e => e.name)
    return [await older, await newer, a.getAnimations().length]
  }, SPHERE, BOY, BOY_CONFIG)
  assert.deepEqual(result, ['AbortError', 'resolved', 54])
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
  await page.evaluate(m => Promise.all([make('a', { model: m[0], config: m[1] }), make('b', { model: m[0], config: m[1] })]), [BOY, BOY_CONFIG])
  await page.evaluate(() => { a.pause(); a.play('Wink'); b.play('Wink') })
  await page.waitForFunction(() => events.b.length >= 2, { timeout: 30000 })
  const result = await page.evaluate(() => [events.a.length, events.b.length])
  assert.deepEqual(result, [0, 2])
})

test('stage 5: destroy cancels, releases and blocks further calls', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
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

test('stage 5: the boy comes back after the WebGL context is lost and restored', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
  await page.evaluate(async () => {
    loseGpu()
    await new Promise(r => setTimeout(r, 200))
    restoreGpu()
  })
  await sleep(1000)
  const after = await analyze(page, await shot(page))
  assert.equal(after.center, 255)
  assert.deepEqual(await page.evaluate(() => events.a.filter(e => e.type === 'error')), [])
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
})

test('without gestures the character only moves when it is told to', async page => {
  await page.evaluate(async pkg => {
    await make('a', { package: pkg,
      behaviors: { None: { idle: { selection: 'random', interval: [100, 100], animations: [{ animation: 'LittleHop' }] } } } })
    a.setGestures(false)
  }, BOY_PACKAGE)
  const moved = async () => {
    const start = await shot(page)
    let most = 0
    // Uneven, or a slow machine could take every picture at the same moment of the hop.
    for (const wait of [250, 480, 120, 370, 600, 200]) {
      await sleep(wait)
      most = Math.max(most, (await analyze(page, start, await shot(page))).silhouetteDiff)
    }
    return most
  }
  const without = await moved()
  await page.evaluate(() => a.setGestures(true))
  await sleep(500)
  const withThem = await moved()
  const report = `the outline moves over ${(withThem * 100).toFixed(1)}% with gestures, ${(without * 100).toFixed(1)}% without`
  assert.ok(withThem > without * 3, report)
  return report
})

test('contract: invalid arguments throw without breaking the character', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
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
  await page.evaluate(m => make('a', { model: m[0], config: m[1], autoPlay: false }), [BOY, BOY_CONFIG])
  await sleep(200)
  assert.equal((await analyze(page, await shot(page))).center, 255)
  assert.equal(await page.evaluate(() => a.play('Wink')), 'blocked')
  await page.evaluate(() => a.resume())
  assert.equal(await page.evaluate(() => a.play('Wink')), 'started')
})

test('contract: stop cancels synchronously and draws the neutral pose', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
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
  }, BOY)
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
  model: BOY, config: BOY_V2, autoPlay: false,
  assets: [
    { id: 'hat', model: `${ACC}hat/model.glb`, anchor: 'head', slot: 'headwear' },
    { id: 'glasses', model: `${ACC}glasses/model.glb`, anchor: 'face', slot: 'eyewear' },
    { id: 'sunglasses', model: `${ACC}sunglasses/model.glb`, anchor: 'face', slot: 'eyewear' },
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
  const dressed = await topCoverage(page, await shot(page, 'boy-hat-glasses'))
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
    await a.accessories.preload({ id: 'hat', model: '/3Dmodels/accessories/hat/model.glb', anchor: 'head', slot: 'headwear' })
    return a.accessories.list().length
  }), 2)
  assert.deepEqual(fetched, [])
  const fromJson = await page.evaluate(async () => {
    await a.accessories.preload('/3Dmodels/accessories/round-glasses.json')
    return a.accessories.get(await a.accessories.attach({ asset: 'round-glasses' }))
  })
  assert.deepEqual(fromJson.slot, 'eyewear')
  assert.deepEqual(fromJson.transform.position, [0, 0, 10])
  assert.ok(fetched.length === 1 && fetched[0].endsWith('/accessories/glasses/model.glb'), fetched.join())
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
    const first = a.accessories.equip('eyewear', { model: '/3Dmodels/accessories/sunglasses/model.glb', anchor: 'face' })
    const second = a.accessories.equip('eyewear', { asset: 'glasses' })
    const outcome = await first.then(() => 'resolved', e => e.name)
    await second
    await new Promise(r => setTimeout(r, 300))
    return { outcome, list: a.accessories.list().map(i => i.asset) }
  })
  assert.deepEqual(result, { outcome: 'AbortError', list: ['glasses'] })
})

test('v0.2: a model without the anchor hides the accessory and the boy brings it back', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const result = await page.evaluate(async m => {
    await a.accessories.equip('eyewear', { asset: 'glasses' })
    await a.loadModel(m.sphere)
    await new Promise(r => setTimeout(r, 50))
    const hidden = a.accessories.list()[0].shown
    const warnings = events.a.filter(e => e.type === 'warning').map(e => e.code)
    await a.loadModel(m.boy, m.config)
    return { hidden, warnings, shown: a.accessories.list()[0].shown }
  }, { sphere: SPHERE, boy: BOY, config: BOY_V2 })
  assert.deepEqual(result, { hidden: false, warnings: ['ANCHOR_MISSING'], shown: true })
})

test('v0.2: accessories come back after the WebGL context is restored', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  await page.evaluate(() => a.accessories.equip('headwear', { asset: 'hat' }))
  await sleep(200)
  const before = await shot(page)
  await page.evaluate(async () => {
    loseGpu()
    await new Promise(r => setTimeout(r, 200))
    restoreGpu()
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

const PKG = '/runtime/test/fixtures/packages/'

async function center(page) {
  const box = await page.$eval('#a', el => el.getBoundingClientRect().toJSON())
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

const interactions = page => page.evaluate(() =>
  events.a.filter(e => e.type === 'interaction' && !e.interaction.startsWith('pointer')).map(e => e.interaction))

test('v0.3: clicks, double clicks, long presses and drags are told apart', async page => {
  await page.evaluate(m => make('a', { model: m }), SPHERE)
  await page.evaluate(() => a.interactions.configure({ enabled: true, drag: true }))
  assert.equal(await page.$eval('#a', el => el.style.touchAction), 'none')
  const { x, y } = await center(page)
  await page.mouse.move(x, y)
  await page.mouse.click(x, y)
  await sleep(450)
  await page.mouse.click(x, y)
  await sleep(80)
  await page.mouse.click(x, y)
  await sleep(450)
  await page.mouse.down()
  await sleep(700)
  await page.mouse.up()
  await sleep(450)
  await page.mouse.down()
  await page.mouse.move(x + 60, y, { steps: 4 })
  await page.mouse.move(x + 600, y + 300, { steps: 4 })
  await page.mouse.up()
  await sleep(100)
  assert.deepEqual(await interactions(page), ['click', 'doubleClick', 'longPress', 'dragStart', 'dragEnd'])
  assert.ok(await page.evaluate(() => events.a.some(e => e.interaction === 'pointerEnter')))
  await page.evaluate(() => a.interactions.configure({ drag: false }))
  assert.equal(await page.$eval('#a', el => el.style.touchAction), '')
})

test('a canvas that changes out of view while the character is paused is drawn when it comes back', async page => {
  await page.evaluate(m => make('a', { model: m[0], config: m[1] }), [BOY, BOY_CONFIG])
  await page.evaluate(async () => {
    const canvas = document.getElementById('a')
    const wait = ms => new Promise(done => setTimeout(done, ms))
    a.pause()
    await wait(100)
    canvas.style.transform = 'translateY(4000px)'
    await wait(200)
    canvas.style.width = canvas.style.height = '300px'
    await wait(200)
    canvas.style.width = canvas.style.height = ''
    await wait(200)
    canvas.style.transform = ''
    await wait(300)
  })
  assert.equal((await analyze(page, await shot(page))).center, 255)
})

test('nothing moves or is drawn before create has finished', async page => {
  const frames = await page.evaluate(async (pkg, catalog, hat) => {
    const { fetch, requestAnimationFrame } = window
    let frames = 0
    window.requestAnimationFrame = f => { frames++; return requestAnimationFrame(f) }
    let early
    window.fetch = async (url, options) => {
      if (String(url).includes('accessories')) {
        await new Promise(done => setTimeout(done, 300))
        early = frames
      }
      return fetch(url, options)
    }
    await make('a', { package: pkg, catalog, autoPlay: false, assets: [hat] })
    return early
  }, DOLL, CATALOG, `${ACC}hat/accessory.json`)
  assert.equal(frames, 0)
})

test('without the file for WebGPU the character is drawn with WebGL2', async page => {
  await page.evaluate(m => {
    const { fetch } = window
    window.fetch = (url, options) => String(url).includes('webgpu_bg') ? Promise.reject(new TypeError('blocked')) : fetch(url, options)
    return make('a', { model: m[0], config: m[1] })
  }, [BOY, BOY_CONFIG])
  await sleep(200)
  assert.equal((await analyze(page, await shot(page))).center, 255)
})

test('when no Wasm can be loaded the error says why', async page => {
  const error = await page.evaluate(m => {
    const { fetch } = window
    window.fetch = (url, options) => String(url).includes('_bg.wasm') ? Promise.reject(new TypeError('blocked')) : fetch(url, options)
    return make('a', { model: m }).then(() => null, e => [e.code, e.message])
  }, SPHERE)
  assert.equal(error[0], 'FETCH_FAILED')
  assert.match(error[1], /could not be loaded: .*blocked/)
})

test('v0.3: a second press that is no click leaves the first click a click, and a slow one is still a double click', async page => {
  await page.evaluate(m => make('a', { model: m }), SPHERE)
  await page.evaluate(() => a.interactions.configure({ enabled: true, drag: true }))
  const { x, y } = await center(page)
  await page.mouse.move(x, y)
  const second = async work => {
    await page.mouse.click(x, y)
    await sleep(150)
    await page.mouse.down()
    await work()
    await page.mouse.up()
    await sleep(400)
    return page.evaluate(() => events.a.splice(0).filter(e => e.type === 'interaction' && !e.interaction.startsWith('pointer')).map(e => e.interaction))
  }
  assert.deepEqual(await second(() => sleep(250)), ['doubleClick'])
  assert.deepEqual(await second(() => sleep(700)), ['click', 'longPress'])
  assert.deepEqual(await second(() => page.mouse.move(x + 60, y, { steps: 4 })), ['click', 'dragStart', 'dragEnd'])
})

test('v0.3: a listener may pause or destroy the character that tells it of an interaction', async page => {
  const { x, y } = await center(page)
  for (const call of ['pause', 'destroy']) {
    await page.evaluate(async (m, call) => {
      await make('a', { model: m })
      a.interactions.configure({ enabled: true, drag: true })
      a.on(e => { if (e.interaction === 'click') a[call]() })
    }, SPHERE, call)
    await page.mouse.click(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 60, y, { steps: 4 })
    await page.mouse.up()
    await sleep(100)
    assert.deepEqual(await interactions(page), ['click'], call)
    await page.evaluate(() => { a.destroy(); events.a.length = 0 })
  }
  assert.deepEqual(page.errors, [])
})

test('v0.3: without a double-click reaction a click is immediate; pause, cancel and destroy leave nothing behind', async page => {
  await page.evaluate(m => make('a', { model: m }), SPHERE)
  await page.evaluate(() => a.interactions.configure({ enabled: true, actions: { doubleClick: null } }))
  const { x, y } = await center(page)
  await page.mouse.click(x, y)
  assert.deepEqual(await interactions(page), ['click'])
  await page.mouse.click(x, y)
  assert.deepEqual(await interactions(page), ['click', 'click'])
  await page.evaluate(() => a.pause())
  await page.mouse.click(x, y)
  await page.evaluate(() => a.resume())
  await page.mouse.down()
  await page.$eval('#a', el => el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, isPrimary: true })))
  await page.mouse.up()
  await sleep(50)
  assert.deepEqual(await interactions(page), ['click', 'click'])
  const settings = await page.evaluate(() => a.interactions.get())
  assert.equal(settings.actions.doubleClick, null)
  assert.deepEqual(settings.actions.click, { mode: 'sequence', animations: [{ animation: 'LittleHop' }] })
  const codes = await page.evaluate(() => {
    const out = []
    for (const config of [{ actions: { click: { mode: 'sequence', animations: [{ animation: 'Moonwalk' }] } } },
      { actions: { tap: null } }, { enabled: 'yes' }]) {
      try { a.interactions.configure(config) } catch (e) { out.push(e.code ?? e.name) }
    }
    return out
  })
  assert.deepEqual(codes, ['INVALID_BEHAVIOR', 'TypeError', 'TypeError'])
  await page.evaluate(() => a.destroy())
  await page.mouse.click(x, y)
  await sleep(350)
  assert.deepEqual(await interactions(page), ['click', 'click'])
})

test('v0.3: profile layers resolve in order and bad values change nothing', async page => {
  await page.evaluate(p => make('a', { package: p + 'sphere/character.json', profile: { blinkFrequency: 2 } }), PKG)
  const read = () => page.evaluate(() => a.getProfile())
  assert.deepEqual(await read(), { animationSpeed: 0.5, animationIntensity: 1, idleFrequency: 2, blinkFrequency: 2 })
  const errors = await page.evaluate(() => {
    a.setProfile({ animationSpeed: 1.5 })
    const out = []
    for (const p of [{ animationSpeed: 3 }, { animationIntensity: -1 }, { idleFrequency: NaN }, { mood: 1 }]) {
      try { a.setProfile(p) } catch (e) { out.push(e.name) }
    }
    return out
  })
  assert.deepEqual(errors, ['RangeError', 'RangeError', 'RangeError', 'TypeError'])
  assert.equal((await read()).animationSpeed, 1.5)
  await page.evaluate(m => a.loadModel(m), SPHERE)
  assert.deepEqual(await read(), { animationSpeed: 1.5, animationIntensity: 1, idleFrequency: 1, blinkFrequency: 2 })
  await page.evaluate(() => a.resetProfile())
  assert.deepEqual(await read(), { animationSpeed: 1, animationIntensity: 1, idleFrequency: 1, blinkFrequency: 2 })
})

test('v0.3: the motion catalog and brows follow the model', async page => {
  await page.evaluate(p => make('a', { package: p + 'face/character.json' }), PKG)
  const catalog = await page.evaluate(() => a.getMotionCatalog())
  assert.equal(catalog.length, 55)
  const byName = Object.fromEntries(catalog.map(c => [c.motion, c]))
  assert.deepEqual(byName.StudyOddOneLeft, { motion: 'StudyOddOneLeft', duration: 1.8, channels: ['body', 'eyeLeft'],
    requires: ['body'], supported: true })
  assert.deepEqual(byName.RaiseABrow, { motion: 'RaiseABrow', duration: 1.2, channels: ['browLeft'], requires: [],
    supported: true })
  assert.equal(byName.Breathe.duration, 0)
  assert.deepEqual(await page.evaluate(() => a.getExpressions()), ['blinkLeft', 'blinkRight', 'browLeft', 'browRight'])
  assert.equal(await page.evaluate(() => a.play('RaiseABrow')), 'started')
  assert.equal(await page.evaluate(() => a.setExpression('browRight', 1)), true)
  await page.evaluate(m => a.loadModel(m), SPHERE)
  assert.equal(await page.evaluate(() => a.play('RaiseABrow')), 'unsupported')
  assert.equal(await page.evaluate(() => a.getMotionCatalog().filter(c => c.supported).length), 48)
})

test('v0.3: packages resolve relative paths and a rejected one leaves the character as it was', async page => {
  assert.equal(await page.evaluate(p => make('a', { package: p + 'sphere/character.json' }), PKG), 48)
  const codes = await page.evaluate(async p => {
    const out = {}
    for (const name of ['escape', 'data', 'remote', 'redirect', 'missing', 'kind', 'version', 'config']) {
      try { await a.loadPackage(`${p}bad/${name}.json`); out[name] = 'loaded' } catch (e) { out[name] = e.code ?? e.name }
    }
    try { await a.loadPackage('ftp://example.com/character.json') } catch (e) { out.ftp = e.code }
    try { await Character.create({ canvas: document.getElementById('b'), package: 'x.json', model: 'y.glb' }) } catch (e) {
      out.both = e.name
    }
    return out
  }, PKG)
  assert.deepEqual(codes, {
    escape: 'INVALID_PACKAGE', data: 'INVALID_PACKAGE', remote: 'INVALID_PACKAGE', redirect: 'INVALID_PACKAGE',
    missing: 'FETCH_FAILED', kind: 'INVALID_PACKAGE', version: 'INVALID_PACKAGE', config: 'INVALID_CONFIG',
    ftp: 'INVALID_PACKAGE', both: 'TypeError',
  })
  assert.equal(await page.evaluate(() => a.getAnimations().length), 48)
  assert.equal(await page.evaluate(() => a.getProfile().animationSpeed), 0.5)
  const race = await page.evaluate(async p => {
    const first = a.loadPackage(p + 'face/character.json').then(() => 'resolved', e => e.name)
    const second = a.loadPackage(p + 'sphere/character.json').then(() => 'resolved', e => e.name)
    return [await first, await second, a.getAnimations().length]
  }, PKG)
  assert.deepEqual(race, ['AbortError', 'resolved', 48])
})

test('v0.3: an accessory package preloads and is equipped by its id', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const info = await page.evaluate(async p => {
    await a.accessories.preload(p + 'glasses/accessory.json')
    const id = await a.accessories.equip('eyewear', { asset: 'package-glasses' })
    return a.accessories.get(id)
  }, PKG)
  assert.equal(info.anchor, 'face')
  assert.equal(info.slot, 'eyewear')
  assert.deepEqual(info.transform.position, [0, 0, 10])
  assert.equal(info.shown, true)
})

const TEST_CHARACTERS = '/3Dmodels/test/'

async function boxes(page, b64) {
  return page.evaluate(async b64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = c.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
    const box = () => ({ x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, n: 0 })
    const all = box(), red = box()
    const add = (b, x, y) => { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); b.n++ }
    for (let y = 0; y < bitmap.height; y++) {
      for (let x = 0; x < bitmap.width; x++) {
        const i = (y * bitmap.width + x) * 4
        if (d[i + 3] < 128) continue
        add(all, x, y)
        if (d[i] > 180 && d[i] - d[i + 1] > 60 && d[i] - d[i + 2] > 50) add(red, x, y)
      }
    }
    return { all, red }
  }, b64)
}

test('v0.4: the same sunglasses fit two characters of different proportions and GLB units', async page => {
  const ratios = {}
  for (const [name, eyes] of [['round', 0.32], ['wide', 0.5]]) {
    const result = await page.evaluate(async (pkg, acc) => {
      if (window.a instanceof Character) await a.loadPackage(pkg)
      else {
        await make('a', { package: pkg, assets: [acc], autoPlay: false })
        await a.accessories.equip('eyewear', { asset: 'sunglasses' })
      }
      return { compatibility: a.accessories.checkCompatibility('sunglasses'), warnings: events.a.filter(e => e.type === 'warning') }
    }, `${TEST_CHARACTERS}${name}/character.json`, `${ACC}sunglasses/accessory.json`)
    assert.equal(result.compatibility.status, 'compatible')
    assert.deepEqual(result.warnings, [])
    await sleep(100)
    const { all, red } = await boxes(page, await shot(page, `v04-${name}-sunglasses`))
    ratios[name] = (red.x1 - red.x0 + 1) / (all.y1 - all.y0 + 1)
    const expected = eyes * (342 + 2 * 116) / 342
    assert.ok(Math.abs(ratios[name] / expected - 1) < 0.06, `${name}: width/height ${ratios[name].toFixed(3)}, expected ${expected.toFixed(3)}`)
  }
  return `round ${ratios.round.toFixed(3)}, wide ${ratios.wide.toFixed(3)}`
})

test('v0.4: compatibility reports a missing measurement or anchor, and v4 config fields are checked', async page => {
  const result = await page.evaluate(async (pkg, acc) => {
    await make('a', { package: pkg, assets: [acc + 'headphones/accessory.json', acc + 'hat/accessory.json'], autoPlay: false })
    const before = a.accessories.checkCompatibility('hat')
    const config = { version: 4, anchors: { face: { position: [0, 0.7, 0.3] } }, measurements: { eyeDistance: 0.3 } }
    await a.loadModel('/3Dmodels/test/round/model.glb', config)
    const hat = a.accessories.checkCompatibility('hat')
    const reasons = []
    for (const bad of [
      { version: 3, measurements: { eyeDistance: 0.3 } },
      { version: 4, measurements: { eyeDistance: -1 } },
      { version: 4, measurements: { 'eye distance': 0.3 } },
      { version: 4, accessoryOverrides: { hat: { position: [0, 2, 0] } } },
    ]) {
      try { await a.loadModel('/3Dmodels/test/round/model.glb', bad) } catch (e) { reasons.push(e.code) }
    }
    await a.loadModel('/3Dmodels/test/round/model.glb', { version: 4, anchors: { head: { position: [0, 1, 0] } } })
    events.a.length = 0
    await a.accessories.equip('headwear', { asset: 'headphones' })
    let unknown
    try { a.accessories.checkCompatibility('nothing') } catch (e) { unknown = e.code }
    return { before, hat, reasons, after: a.accessories.checkCompatibility('headphones'), warnings: events.a.map(e => e.code), unknown }
  }, `${TEST_CHARACTERS}round/character.json`, ACC)
  assert.equal(result.before.status, 'compatible')
  assert.deepEqual(result.hat, { status: 'incompatible', missingAnchors: ['head'], missingMeasurements: ['headWidth'],
    warnings: result.hat.warnings, scale: null })
  assert.deepEqual(result.reasons, ['INVALID_CONFIG', 'INVALID_CONFIG', 'INVALID_CONFIG', 'INVALID_CONFIG'])
  assert.equal(result.after.status, 'requires-adjustment')
  assert.deepEqual(result.after.missingMeasurements, ['headWidth'])
  assert.deepEqual(result.warnings, ['MEASUREMENT_MISSING'])
  assert.equal(result.unknown, 'UNKNOWN_ASSET')
})

test('v0.4: a fitted package on a character without measurements draws where v0.3 did', async page => {
  const warnings = await page.evaluate(async (boy, config, acc) => {
    await make('a', { model: boy, config, autoPlay: false, assets: [{ id: 'hat', model: acc + 'hat/model.glb', anchor: 'head' }] })
    await make('b', { model: boy, config, autoPlay: false, assets: [acc + 'hat/accessory.json'] })
    await a.accessories.equip('headwear', { asset: 'hat' })
    await b.accessories.equip('headwear', { asset: 'hat' })
    return events.b.map(e => e.code)
  }, BOY, BOY_V2, ACC)
  await sleep(100)
  const diff = await analyze(page, await shot(page, 'v04-boy-legacy-hat', 'a'), await shot(page, 'v04-boy-fitted-hat', 'b'))
  assert.deepEqual(warnings, ['MEASUREMENT_MISSING'])
  assert.ok(diff.changedLeft + diff.changedRight < 50, `changed ${diff.changedLeft + diff.changedRight} pixels`)
})

test('v0.4: what is missing for the first look is told once somebody listens', async page => {
  await page.evaluate((boy, config, acc) => make('a', {
    model: boy, config, autoPlay: false, assets: [acc + 'hat/accessory.json'],
    appearance: { version: 1, accessories: { headwear: { asset: 'hat' } } },
  }), BOY, BOY_V2, ACC)
  await sleep(100)
  assert.deepEqual(await page.evaluate(() => events.a.map(e => e.code)), ['MEASUREMENT_MISSING'])
})

test('v0.4: behaviors.patch merges slots, takes equip options and updates a running activity', async page => {
  await page.evaluate(o => make('a', o), withAssets({
    behaviors: { Searching: { accessories: { eyewear: 'glasses' }, idle: { selection: 'random', interval: [2000, 4000], animations: [{ animation: 'LookAround' }] } } },
  }))
  const result = await page.evaluate(async () => {
    a.behaviors.patch('Searching', { accessories: { headwear: { asset: 'hat', transition: 'instant' } } })
    const merged = a.behaviors.get('Searching').accessories
    let code
    try { a.behaviors.patch('Searching', { accessories: { eyewear: 'monocle' } }) } catch (e) { code = e.code }
    const kept = a.behaviors.get('Searching').accessories
    a.behaviors.patch('Searching', { idle: null })
    return { merged, code, kept, idle: 'idle' in a.behaviors.get('Searching') }
  })
  assert.deepEqual(result, {
    merged: { eyewear: 'glasses', headwear: { asset: 'hat', transition: 'instant' } },
    code: 'UNKNOWN_ASSET',
    kept: { eyewear: 'glasses', headwear: { asset: 'hat', transition: 'instant' } },
    idle: false,
  })
  await page.evaluate(() => a.setActivity('Searching'))
  await sleep(600)
  const before = await shot(page, 'v04-patch-before')
  await page.evaluate(() => a.behaviors.patch('Searching', {
    accessories: { headwear: { asset: 'hat', transform: { position: [0, 150, 0] }, transition: 'instant' } },
  }))
  await sleep(100)
  const after = await shot(page, 'v04-patch-moved')
  const diff = await analyze(page, before, after)
  assert.ok(diff.changedLeft + diff.changedRight > 200, `changed ${diff.changedLeft + diff.changedRight} pixels`)
})

async function hues(page, b64) {
  return page.evaluate(async b64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = c.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
    const out = { green: 0, blue: 0 }
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue
      if (d[i + 1] - Math.max(d[i], d[i + 2]) > 80) out.green++
      if (d[i + 2] - Math.max(d[i], d[i + 1]) > 80) out.blue++
    }
    return out
  }, b64)
}

test('v0.4: the same glasses are worn twice in different colors, and materials can be changed and reset', async page => {
  await page.evaluate(o => make('a', o), withAssets({
    behaviors: { Searching: { accessories: { eyewear: { asset: 'glasses', transition: 'instant', materials: { Frame: { color: '#0000FF' } } } } } },
  }))
  const errors = await page.evaluate(async () => {
    await a.accessories.attach({ asset: 'glasses', id: 'green', materials: { Frame: { color: '#00FF00' } } })
    await a.accessories.attach({ asset: 'glasses', id: 'blue', slot: 'second', transform: { position: [0, -260, 0] },
      materials: { Frame: { color: '#00F' }, Lens: { color: '#0000FF', opacity: 0.9 } } })
    const codes = []
    const attempt = async fn => { try { await fn() } catch (e) { codes.push(e.code) } }
    await attempt(() => a.accessories.attach({ asset: 'glasses', id: 'bad', slot: 'third', materials: { Strap: {} } }))
    await attempt(() => a.accessories.setMaterial('green', 'Strap', { color: '#fff' }))
    await attempt(() => a.accessories.setMaterial('green', 'Frame', { opacity: 2 }))
    return { codes, missing: a.accessories.setMaterial('nothing', 'Frame', {}), count: a.accessories.list().length }
  })
  assert.deepEqual(errors, { codes: ['UNKNOWN_MATERIAL', 'UNKNOWN_MATERIAL', 'INVALID_ATTACHMENT'], missing: false, count: 2 })
  await sleep(100)
  const both = await hues(page, await shot(page, 'v04-materials-two'))
  assert.ok(both.green > 300 && both.blue > 300, `green ${both.green}, blue ${both.blue}`)

  const info = await page.evaluate(() => {
    a.accessories.setMaterial('green', 'Frame', { opacity: 0 })
    a.accessories.setMaterial('green', 'Lens', { opacity: 0 })
    return a.accessories.get('green').materials
  })
  assert.deepEqual(info, { Frame: { color: '#00FF00', opacity: 0 }, Lens: { opacity: 0 } })
  await sleep(100)
  const hidden = await hues(page, await shot(page, 'v04-materials-transparent'))
  assert.equal(hidden.green, 0)
  assert.ok(hidden.blue > 300)

  await page.evaluate(() => { a.accessories.resetMaterial('green', 'Lens'); a.accessories.resetMaterial('blue') })
  assert.deepEqual(await page.evaluate(() => [a.accessories.get('green').materials, a.accessories.get('blue').materials]),
    [{ Frame: { color: '#00FF00', opacity: 0 } }, {}])
  await page.evaluate(() => { a.accessories.resetMaterial('green'); a.accessories.detach('blue'); a.setActivity('Searching') })
  await sleep(100)
  const behavior = await hues(page, await shot(page, 'v04-materials-behavior'))
  assert.ok(behavior.blue > 300 && behavior.green === 0, `green ${behavior.green}, blue ${behavior.blue}`)
  return `two: green ${both.green}, blue ${both.blue}`
})

async function greenBox(page, b64) {
  return page.evaluate(async b64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = c.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
    let x = 0, y = 0, n = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128 || d[i + 1] - Math.max(d[i], d[i + 2]) < 80) continue
      x += (i / 4) % bitmap.width
      y += Math.floor(i / 4 / bitmap.width)
      n++
    }
    return { x: x / n, y: y / n, n }
  }, b64)
}

test('v0.4: a hat with dynamics trails the motion and comes back to rest where a hat without them is', async page => {
  const codes = await page.evaluate(async o => {
    // Both breathe in step, so that only the hats can differ.
    await make('a', { ...o, autoPlay: false })
    await make('b', { ...o, autoPlay: false })
    a.resume()
    b.resume()
    const green = { Hat: { color: '#00FF00' }, Band: { color: '#00FF00' } }
    const loose = { frequency: 1, dampingRatio: 0.3, maxOffset: 0.2, maxAngle: 45 }
    await a.accessories.equip('headwear', { asset: 'hat', materials: green, dynamics: loose })
    await b.accessories.equip('headwear', { asset: 'hat', materials: green,
      dynamics: { maxOffset: 0.2, maxAngle: 0, translationAxes: [false, false, false] } })
    const codes = []
    for (const dynamics of [{ frequency: 50 }, { maxOffset: 0.5 }, { translationAxes: [true] }]) {
      try { await b.accessories.attach({ asset: 'hat', slot: 'other', dynamics }) } catch (e) { codes.push(e.code) }
    }
    return codes
  }, { package: `${TEST_CHARACTERS}round/character.json`, assets: [`${ACC}hat/accessory.json`], behaviors: { None: {} } })
  assert.deepEqual(codes, ['INVALID_ATTACHMENT', 'INVALID_ATTACHMENT', 'INVALID_ATTACHMENT'])
  await sleep(300)
  await page.evaluate(() => { a.play('Shimmy'); b.play('Shimmy') })
  await sleep(350)
  // Shimmy sways at 3.3 Hz, so the two hats meet every 150 ms. One picture can catch that moment, five in a row cannot.
  let during, moving = 0
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => { a.pause(); b.pause() })
    const name = i === 0 ? 'v04-dynamics-during' : ''
    const [loose, still] = [await greenBox(page, await shot(page, name, 'a')), await greenBox(page, await shot(page, '', 'b'))]
    during ??= loose
    moving = Math.max(moving, Math.hypot(loose.x - still.x, loose.y - still.y))
    await page.evaluate(() => { a.resume(); b.resume() })
    await sleep(60)
  }
  await sleep(3000)
  await page.evaluate(() => { a.pause(); b.pause() })
  const [after, rest] = [await greenBox(page, await shot(page, 'v04-dynamics-rest', 'a')), await greenBox(page, await shot(page, '', 'b'))]
  const settled = Math.hypot(after.x - rest.x, after.y - rest.y)
  assert.ok(during.n > 500 && after.n > 500, `hat pixels ${during.n}, ${after.n}`)
  assert.ok(moving > 4, `the swaying hat is ${moving.toFixed(1)} px from the fixed one during the motion`)
  assert.ok(settled < 1, `${settled.toFixed(2)} px apart at rest`)
  return `${moving.toFixed(1)} px during, ${settled.toFixed(2)} px at rest`
})

test('v0.4: appearance exports slot equips from assets and applies a preset all at once or not at all', async page => {
  await page.evaluate(o => make('a', o), withAssets())
  const result = await page.evaluate(async acc => {
    const list = () => a.accessories.list().map(i => [i.slot, i.asset, i.visible, i.transform.position, i.materials])
    await a.accessories.equip('eyewear', { asset: 'glasses', materials: { Frame: { color: '#00FF00' } }, dynamics: { maxAngle: 4 } })
    a.accessories.setTransform(a.accessories.list()[0].id, { position: [0, 20, 0] })
    const hat = await a.accessories.equip('headwear', { asset: 'hat', followMode: 'deform' })
    a.accessories.setVisible(hat, false)
    await a.accessories.attach({ model: acc + 'sunglasses/model.glb', anchor: 'face', id: 'free' })
    await a.accessories.attach({ model: acc + 'sunglasses/model.glb', anchor: 'face', slot: 'direct' })
    const preset = JSON.parse(JSON.stringify(a.appearance.export()))
    const before = list()

    a.accessories.unequip('eyewear')
    await a.accessories.equip('headwear', { asset: 'sunglasses', anchor: 'head' })
    await a.accessories.equip('neck', { asset: 'glasses', anchor: 'face' })
    const changed = list()

    const failures = []
    const many = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`s${i}`, { asset: 'hat' }]))
    for (const bad of [
      { version: 1, accessories: 3 },
      { version: 1, accessories: { eyewear: { asset: 'monocle' } } },
      { version: 1, accessories: { eyewear: { asset: 'glasses', materials: { Strap: {} } } } },
      { version: 1, accessories: { eyewear: { asset: 'glasses', dynamics: { frequency: 99 } } } },
      { version: 1, accessories: { eyewear: { asset: 'glasses', anchor: 'tail' } } },
      { version: 1, accessories: { eyewear: { asset: 'glasses' }, ...many } },
      { version: 1, accessories: { eyewear: { asset: 'glasses' }, headwear: { model: acc + 'hat/model.glb', anchor: 'head' } } },
    ]) {
      try { await a.appearance.apply(bad) } catch (e) { failures.push([e.code, e.cause?.code]) }
    }
    const untouched = JSON.stringify(list()) === JSON.stringify(changed)

    await a.appearance.apply(preset)
    return { preset, before, after: list(), failures, untouched, again: a.appearance.export() }
  }, ACC)
  assert.deepEqual(result.preset, { version: 1, accessories: {
    eyewear: { asset: 'glasses', dynamics: { maxAngle: 4 }, transform: { position: [0, 20, 0] }, materials: { Frame: { color: '#00FF00' } } },
    headwear: { asset: 'hat', followMode: 'deform', visible: false },
  } })
  assert.deepEqual(result.failures, [
    ['INVALID_APPEARANCE', 'INVALID_ATTACHMENT'], ['INVALID_APPEARANCE', 'UNKNOWN_ASSET'],
    ['INVALID_APPEARANCE', 'UNKNOWN_MATERIAL'], ['INVALID_APPEARANCE', 'INVALID_ATTACHMENT'],
    ['INVALID_APPEARANCE', 'UNKNOWN_ANCHOR'], ['INVALID_APPEARANCE', 'LIMIT_EXCEEDED'],
    ['INVALID_APPEARANCE', 'INVALID_ATTACHMENT'],
  ])
  assert.equal(result.untouched, true)
  const sort = rows => [...rows].sort((x, y) => String(x[0]).localeCompare(String(y[0])))
  assert.deepEqual(sort(result.after), sort(result.before.filter(row => row[0] !== 'direct')))
  assert.deepEqual(result.again, result.preset)
  const other = await page.evaluate(async (o, preset) => {
    await make('b', o)
    await b.appearance.apply(preset)
    return b.appearance.export()
  }, withAssets(), result.preset)
  assert.deepEqual(other, result.preset)
})

test('v0.4: a canvas scrolled out of view stops its clock until it comes back', async page => {
  const result = await page.evaluate(async pkg => {
    await make('a', { package: pkg, autoPlay: true })
    const canvas = document.getElementById('a')
    const ends = () => events.a.filter(e => e.type === 'end' && e.motion === 'LittleHop').length
    const wait = ms => new Promise(done => setTimeout(done, ms))
    await wait(300)
    const played = a.play('LittleHop')
    canvas.style.transform = 'translateY(4000px)'
    await wait(2500)
    const away = ends()
    canvas.style.transform = ''
    await wait(2500)
    const duration = a.getMotionCatalog().find(m => m.motion === 'LittleHop').duration
    return { played, away, back: ends(), short: duration < 2 }
  }, `${TEST_CHARACTERS}round/character.json`)
  assert.deepEqual(result, { played: 'started', away: 0, back: 1, short: true })
})

test('v0.4: validateAsset reports the same problems in the browser', async page => {
  const result = await page.evaluate(async (acc, round) => {
    const { validateAsset } = await import('/runtime/dist/index.js')
    return [
      await validateAsset(acc + 'hat/accessory.json', { against: round }),
      await validateAsset({ packageVersion: 2, kind: 'accessory', id: 'hat', model: acc + 'hat/model.glb', anchor: 'tail' }, { against: round }),
      await validateAsset({ version: 4, measurements: { eyeDistance: 0 } }),
    ]
  }, ACC, `${TEST_CHARACTERS}round/character.json`)
  assert.deepEqual(result[0], { kind: 'accessory', issues: [] })
  assert.deepEqual(result[1].issues.map(i => [i.severity, i.code, i.path]), [['error', 'INVALID_PACKAGE', undefined]])
  assert.deepEqual(result[2].issues.map(i => [i.severity, i.code, i.path]), [['error', 'INVALID_CONFIG', 'config']])
})

let failed = 0
test('session: create and loadPackage stop on their signal, and setFps checks its value', async page => {
  const result = await page.evaluate(async p => {
    const canvas = document.getElementById('a')
    const name = promise => promise.then(() => 'done', e => e.name)
    const early = new AbortController()
    const creating = name(Character.create({ canvas, package: p + 'sphere/character.json', signal: early.signal }))
    early.abort()
    const c = await Character.create({ canvas, package: p + 'sphere/character.json' })
    const late = new AbortController()
    const loading = name(c.loadPackage(p + 'face/character.json', { signal: late.signal }))
    late.abort()
    const out = [await creating, await loading, c.getAnimations().length]
    await c.loadPackage(p + 'face/character.json')
    out.push(c.getAnimations().length)
    c.setFps(30)
    try { c.setFps(24) } catch (e) { out.push(e.name) }
    c.destroy()
    return out
  }, PKG)
  assert.deepEqual(result, ['AbortError', 'AbortError', 48, 55, 'RangeError'])
})

test('config 5: an expression with a name of its own is drawn, comes back after a context loss and ends with the model', async page => {
  const config = {
    version: 5,
    expressions: {
      blinkLeft: [{ node: 'Eye.L', target: 'Blink' }, { node: 'Glint.L', target: 'Blink' }],
      wonder: [{ node: 'Eye.R', target: 'Blink' }, { node: 'Glint.R', target: 'Blink' }],
      pout: [],
    },
  }
  await page.evaluate((model, config) => make('a', { model, config, autoPlay: false }), BOY, config)
  const rest = await shot(page)
  assert.deepEqual(await page.evaluate(() => [a.getExpressions(), a.getOwnExpressions(), a.setExpression('pout', 1),
    a.setExpression('unheard', 1), a.setExpression('wonder', 1)]), [['blinkLeft'], ['wonder'], false, false, true])
  await sleep(100)
  const wonder = await shot(page)
  const changed = await analyze(page, rest, wonder)
  assert.ok(changed.changedLeft > 50 && changed.changedRight === 0, `changed ${changed.changedLeft} left, ${changed.changedRight} right`)
  await page.evaluate(async () => {
    loseGpu()
    await new Promise(done => setTimeout(done, 100))
    restoreGpu()
  })
  await sleep(300)
  assert.ok(await shot(page) === wonder, 'the same picture after the context loss')
  await page.evaluate(() => a.setExpression('wonder', null))
  await sleep(100)
  assert.ok(await shot(page) === rest, 'the same picture as at the start')
  await page.evaluate(m => a.loadModel(m), SPHERE)
  assert.deepEqual(await page.evaluate(() => [a.getOwnExpressions(), a.setExpression('wonder', 1)]), [[], false])
})

test('session: an asset with the same ID is swapped while the old one plays its leaving transition', async page => {
  const result = await page.evaluate(async acc => {
    const state = scale => ({
      source: { package: '/3Dmodels/test/round/character.json' }, activity: 'Working',
      assets: [{ id: 'hat', model: `${acc}hat/model.glb`, anchor: 'head', transform: { scale: [scale, scale, scale] } }],
      accessories: { headwear: { asset: 'hat', transition: 'pop' } },
    })
    const session = createCharacterSession(state(1))
    const failures = []
    session.subscribe(() => { if (session.getSnapshot().failure) failures.push(session.getSnapshot().failure.error.code) })
    await session.mount(document.getElementById('a'))
    const { character } = session.getSnapshot()
    session.update(state(2))
    await new Promise(done => {
      const check = () => (session.getSnapshot().phase === 'ready' && !session.getSnapshot().pending ? done() : setTimeout(check, 20))
      check()
    })
    const out = { failures, scale: character.accessories.list().map(i => i.transform.scale[0]), same: session.getSnapshot().character === character }
    session.dispose()
    return { ...out, phase: session.getSnapshot().phase }
  }, ACC)
  assert.deepEqual(result, { failures: [], scale: [2], same: true, phase: 'disposed' })
})

test('session: after a failed source the old model keeps taking changes, and the new model recovers the failed slot', async page => {
  const result = await page.evaluate(async ([round, wide], acc) => {
    const state = (source, accessories) => ({
      source: { package: source }, activity: 'Working', accessories,
      assets: ['hat', 'glasses', 'headphones'].map(name => `${acc}${name}/accessory.json`),
    })
    const session = createCharacterSession(state(round, { headwear: { asset: 'hat' } }))
    await session.mount(document.getElementById('a'))
    const { character } = session.getSnapshot()
    const settled = () => new Promise(done => {
      const check = () => (session.getSnapshot().pending ? setTimeout(check, 20) : done())
      check()
    })
    const look = () => {
      const { phase, failures, appliedRevision, desiredRevision } = session.getSnapshot()
      return [phase, failures.map(f => [f.step, f.key ?? null, f.error.code]), character.accessories.list().map(i => i.slot).sort(),
        appliedRevision === desiredRevision, session.getSnapshot().character === character]
    }
    const out = [look()]
    // Only the wide model has a neck.
    const wanted = { headwear: { asset: 'hat' }, eyewear: { asset: 'glasses' }, neck: { asset: 'headphones', anchor: 'neck' } }
    session.update(state('/missing/character.json', wanted))
    await settled()
    out.push(look())
    session.update(state(wide, wanted))
    await settled()
    out.push(look())
    session.dispose()
    return out
  }, [`${TEST_CHARACTERS}round/character.json`, `${TEST_CHARACTERS}wide/character.json`], ACC)
  assert.deepEqual(result, [
    ['ready', [], ['headwear'], true, true],
    ['error', [['source', null, 'FETCH_FAILED'], ['accessories', 'neck', 'UNKNOWN_ANCHOR']], ['eyewear', 'headwear'], false, true],
    ['ready', [], ['eyewear', 'headwear', 'neck'], true, true],
  ])
})

test('v0.5: another asset takes the ID of an unloaded one that is only leaving, also while the clock stands still', async page => {
  const result = await page.evaluate(async (pkg, acc) => {
    const hat = scale => ({ id: 'hat', model: `${acc}hat/model.glb`, anchor: 'head', transform: { scale: [scale, scale, scale] } })
    const code = promise => promise.then(() => 'ok', e => e.code)
    await make('a', { package: pkg, assets: [hat(1)] })
    const canvas = document.getElementById('a')
    const wait = ms => new Promise(done => setTimeout(done, ms))
    const wear = () => a.accessories.equip('headwear', { asset: 'hat', transition: 'pop' })
    const scale = () => a.accessories.list().map(i => i.transform.scale[0])
    const out = {}

    await wear()
    await wait(500)
    a.behaviors.override('Searching', { accessories: { headwear: 'hat' } })
    a.accessories.unload('hat')
    out.worn = await code(a.accessories.preload(hat(2)))
    a.accessories.unequip('headwear')
    out.inBehavior = await code(a.accessories.preload(hat(2)))
    a.behaviors.reset('Searching')
    out.leaving = await code(a.accessories.preload(hat(2)))
    await wear()
    out.scales = [scale()]

    await wait(500)
    a.pause()
    a.accessories.unequip('headwear')
    out.held = await code(a.accessories.preload(hat(3)))
    a.accessories.unload('hat')
    out.paused = await code(a.accessories.preload(hat(3)))
    a.resume()
    await wear()
    out.scales.push(scale())

    await wait(500)
    canvas.style.transform = 'translateY(4000px)'
    await wait(300)
    a.accessories.unequip('headwear')
    a.accessories.unload('hat')
    out.offscreen = await code(a.accessories.preload(hat(4)))
    canvas.style.transform = ''
    await wear()
    out.scales.push(scale())
    return out
  }, `${TEST_CHARACTERS}round/character.json`, ACC)
  assert.deepEqual(result, {
    worn: 'DUPLICATE_ID', inBehavior: 'DUPLICATE_ID', leaving: 'ok', held: 'DUPLICATE_ID', paused: 'ok', offscreen: 'ok', scales: [[2], [3], [4]],
  })
})

test('web component: attributes and properties drive one character, and leaving the page destroys it', async page => {
  const result = await page.evaluate(async p => {
    defineAmbitCharacter()
    const el = document.createElement('ambit-character')
    const errors = []
    el.addEventListener('ambit-error', e => errors.push(e.detail.name))
    const ready = new Promise(done => el.addEventListener('ambit-ready', done, { once: true }))
    el.setAttribute('src', p + 'sphere/character.json')
    el.size = 64
    el.profile = { animationSpeed: 1.5 }
    document.body.append(el)
    await ready
    const { character } = el
    const box = el.getBoundingClientRect()
    const out = [box.width, box.height, character.getProfile().animationSpeed]
    document.body.prepend(el)
    await new Promise(requestAnimationFrame)
    out.push(el.character === character)
    el.model = '/x.glb'
    await new Promise(requestAnimationFrame)
    el.remove()
    await new Promise(requestAnimationFrame)
    let destroyed = false
    try { character.getAnchors() } catch { destroyed = true }
    return [...out, errors, el.character, destroyed]
  }, PKG)
  assert.deepEqual(result, [64, 64, 1.5, true, ['TypeError'], null, true])
})

const DOLL = '/runtime/test/fixtures/packages/doll/character.json'
const CATALOG = '/runtime/test/fixtures/catalog.json'
const still = page => page.evaluate(async () => { a.pause(); await new Promise(done => setTimeout(done, 80)) })

test('appearance: parts, colors and a shape change the picture, and blinking still works', async page => {
  await page.evaluate((pkg, catalog) => make('a', { package: pkg, catalog }), DOLL, CATALOG)
  await still(page)
  assert.deepEqual(await page.evaluate(() => a.getExpressions()), ['blinkLeft', 'blinkRight'])
  const plain = await shot(page, 'doll')
  const change = async (name, fn, arg) => {
    await page.evaluate(fn, arg)
    await still(page)
    return analyze(page, plain, await shot(page, name))
  }
  const wide = await change('doll-wide', () => a.appearance.setMorph('faceWidth', 1))
  assert.ok(wide.silhouetteDiff > 0.02, `wide ${wide.silhouetteDiff}`)
  const back = await change(null, () => a.appearance.setMorph('faceWidth', 0))
  assert.equal(back.changedLeft + back.changedRight, 0, 'a shape leaves no trace')
  const red = await change('doll-red', () => a.appearance.setMaterial('hair', { color: '#ff0000' }))
  assert.ok(red.changedLeft > 1000 && red.silhouetteDiff === 0)
  const tall = await change('doll-tall', () => a.appearance.setPart('hair', 'hair-tall'))
  assert.ok(tall.silhouetteDiff > 0.02)
  await page.evaluate(async () => { a.appearance.setMaterial('hair', null); await a.appearance.setPart('hair', 'hair-cap') })
  const blink = await change('doll-blink', () => a.setExpression('blinkLeft', 1))
  assert.equal(blink.changedLeft, 0)
  assert.ok(blink.changedRight > 100)
})

test('appearance: models that fail to load do not use up the room for parts', async page => {
  await page.evaluate((pkg, catalog) => make('a', { package: pkg, catalog }), DOLL, CATALOG)
  const result = await page.evaluate(async pkg => {
    const { fetch } = window
    window.fetch = async (url, options) => String(url).endsWith('doll/model.glb') ? new Response(new Uint8Array(64)) : fetch(url, options)
    const codes = new Set()
    for (let i = 0; i < 40; i++) await a.loadPackage(pkg).catch(e => codes.add(e.code))
    window.fetch = fetch
    await a.loadPackage(pkg)
    await a.appearance.setPart('hair', 'hair-tall')
    return [[...codes], a.appearance.export({ version: 2 }).parts.hair]
  }, DOLL)
  assert.deepEqual(result, [['INVALID_MODEL'], 'hair-tall@3'])
})

test('appearance: a part draws an expression with a name of the character', async page => {
  await page.evaluate(async (pkg, catalog) => {
    const { fetch } = window
    window.fetch = async (url, options) => {
      const response = await fetch(url, options)
      const change = {
        character: c => { c.config = { ...c.config, version: 5, expressions: { pout: [], wonder: [] } } },
        part: p => { p.expressions = { wonder: p.expressions.blinkLeft, shout: p.expressions.blinkRight } },
      }[String(url).match(/doll\/(character)\.json|eyes-round\/(part)\.json/)?.slice(1).find(Boolean)]
      if (!change) return response
      const data = await response.json()
      change(data)
      return Response.json(data)
    }
    await make('a', { package: pkg, catalog })
  }, DOLL, CATALOG)
  await still(page)
  const rest = await shot(page, 'own-rest')
  assert.deepEqual(await page.evaluate(() => [events.a.map(e => e.code), a.setExpression('pout', 1), a.setExpression('wonder', 1)]),
    [['BINDING_MISSING'], false, true])
  await still(page)
  const wonder = await analyze(page, rest, await shot(page, 'own-wonder'))
  assert.ok(wonder.changedLeft === 0 && wonder.changedRight > 100)
})

test('config 5: overrideBlink keeps the eyelids open during an expression', async page => {
  const expressions = { blinkLeft: [{ node: 'Eye.L', target: 'Blink' }], wonder: [{ node: 'Eye.R', target: 'Blink' }] }
  await page.evaluate((model, config) => make('a', { model, config, autoPlay: false }), BOY, { version: 5, expressions, overrideBlink: ['wonder'] })
  await page.evaluate(() => a.setExpression('wonder', 1))
  await sleep(100)
  const wonder = await shot(page)
  await page.evaluate(() => a.setExpression('blinkLeft', 1))
  await sleep(100)
  assert.ok(await shot(page) === wonder, 'the blink does not show')
  await page.evaluate(() => a.setExpression('wonder', null))
  await sleep(100)
  assert.ok(await shot(page) !== wonder, 'the blink is back')
})

test('a view turns and enlarges the character, and the default view is the picture from before', async page => {
  await page.evaluate((pkg, catalog) => make('a', { package: pkg, catalog }), DOLL, CATALOG)
  await still(page)
  const front = await shot(page, 'view-front')
  const look = async (name, view) => {
    await page.evaluate(v => a.setView(v), view)
    await still(page)
    return analyze(page, front, await shot(page, name))
  }
  const back = await look('view-back', { yaw: 180 })
  assert.ok(back.changedLeft > 1000 && back.changedRight > 1000)
  assert.ok((await look('view-near', { zoom: 2 })).silhouetteDiff > 0.5)
  assert.ok((await look('view-top', { pitch: 60 })).changedLeft > 1000)
  const same = await look(null, {})
  assert.equal(same.changedLeft + same.changedRight, 0)
  assert.deepEqual(await page.evaluate(() => [{ yaw: 400 }, { pitch: NaN }, { zoom: 0 }].map(v => {
    try { a.setView(v) } catch (e) { return e.name }
  })), ['RangeError', 'RangeError', 'RangeError'])
})

test('appearance: a saved look comes back the same, also as the first look', async page => {
  const result = await page.evaluate(async (pkg, catalog, hat) => {
    await make('a', { package: pkg, catalog, assets: [hat] })
    await a.appearance.setPart('hair', 'hair-tall')
    a.appearance.setMorph('faceWidth', -0.5)
    a.appearance.setMaterial('skin', { color: '#8d5524' })
    await a.accessories.equip('headwear', { asset: 'hat' })
    const saved = JSON.parse(JSON.stringify(a.appearance.export({ version: 2 })))
    await make('b', { package: pkg, catalog, assets: [hat], appearance: saved })
    const first = JSON.stringify(b.appearance.export({ version: 2 })) === JSON.stringify(saved)
    await b.appearance.apply({ version: 2, characterId: 'doll', accessories: {} })
    const plain = b.appearance.export({ version: 2 })
    await b.appearance.apply(saved)
    return { saved, first, plain, again: b.appearance.export({ version: 2 }), v1: b.appearance.export() }
  }, DOLL, CATALOG, ACC + 'hat/accessory.json')
  assert.deepEqual(result.saved, {
    version: 2, characterId: 'doll', parts: { hair: 'hair-tall@3', eyes: 'eyes-round@1' }, morphs: { faceWidth: -0.5 },
    materials: { skin: { color: '#8d5524' } }, accessories: { headwear: { asset: 'hat' } },
  })
  assert.equal(result.first, true)
  assert.deepEqual([result.plain.parts, result.plain.materials, result.plain.accessories], [{ hair: 'hair-cap@1', eyes: 'eyes-round@1' }, {}, {}])
  assert.deepEqual(result.again, result.saved)
  assert.deepEqual(result.v1, { version: 1, accessories: { headwear: { asset: 'hat' } } })
  await sleep(500)
  await shot(page, 'doll-saved')
})

test('appearance: what fails leaves the look as it was, and a newer part wins', async page => {
  const result = await page.evaluate(async (pkg, catalog) => {
    await make('a', { package: pkg, catalog })
    const code = async fn => { try { await fn(); return 'ok' } catch (e) { return e.name === 'AbortError' ? e.name : e.code } }
    const before = JSON.stringify(a.appearance.export({ version: 2 }))
    const codes = [
      await code(() => a.appearance.setPart('hair', 'hair-other')),
      await code(() => a.appearance.setPart('hair', 'nothing')),
      await code(() => a.appearance.setPart('eyes', null)),
      await code(() => a.appearance.setMorph('faceWidth', 3)),
      await code(() => a.appearance.apply({ version: 2, characterId: 'doll', parts: { hair: 'hair-tall' }, accessories: { eyewear: { asset: 'none' } } })),
    ]
    const same = JSON.stringify(a.appearance.export({ version: 2 })) === before
    const old = code(() => a.appearance.setPart('hair', 'hair-tall'))
    await a.appearance.setPart('hair', null)
    return { codes, same, old: await old, hair: a.appearance.export({ version: 2 }).parts.hair }
  }, DOLL, CATALOG)
  assert.deepEqual(result.codes, ['INCOMPATIBLE_PART', 'UNKNOWN_PART', 'INVALID_APPEARANCE', 'INVALID_APPEARANCE', 'INVALID_APPEARANCE'])
  assert.deepEqual([result.same, result.old, result.hair], [true, 'AbortError', null])
})

test('appearance: it survives a lost context, also when it changes meanwhile, and ends with the model', async page => {
  await page.evaluate((pkg, catalog) => make('a', { package: pkg, catalog }), DOLL, CATALOG)
  await page.evaluate(async () => {
    a.pause()
    await a.appearance.setPart('hair', 'hair-tall')
    a.appearance.setMorph('faceWidth', 1)
    a.appearance.setMaterial('hair', { color: '#00ff00' })
  })
  await still(page)
  const before = await shot(page)
  await page.evaluate(async () => {
    a.appearance.setMorph('faceWidth', 0)
    await a.appearance.setPart('hair', 'hair-cap')
    loseGpu()
    await new Promise(done => setTimeout(done, 50))
    a.appearance.setMorph('faceWidth', 1)
    await a.appearance.setPart('hair', 'hair-tall')
    restoreGpu()
    await new Promise(done => setTimeout(done, 200))
  })
  await still(page)
  const after = await analyze(page, before, await shot(page, 'doll-restored'))
  assert.equal(after.changedLeft + after.changedRight, 0)
  const boy = await page.evaluate(async pkg => {
    await a.loadPackage(pkg)
    let code
    try { a.appearance.setMorph('faceWidth', 0) } catch (e) { code = e.code }
    return [a.appearance.describe(), code, a.getExpressions()]
  }, BOY_PACKAGE)
  assert.deepEqual(boy, [null, 'INVALID_APPEARANCE', ['blinkLeft', 'blinkRight']])
})

test('appearance: dragging a morph many times stays fast and does not leak meshes', async page => {
  const ms = await page.evaluate(async (pkg, catalog) => {
    await make('a', { package: pkg, catalog })
    a.appearance.setMorph('faceWidth', 0.01)
    const added = countBuffers()
    const start = performance.now()
    for (let i = 1; i <= 50; i++) a.appearance.setMorph('faceWidth', i / 50)
    const ms = (performance.now() - start) / 50
    // The GPU lets go of a mesh with the next picture.
    await new Promise(done => setTimeout(done, 300))
    window.leaked = added()
    return ms
  }, DOLL, CATALOG)
  // Buffers that only carry data to the GPU come and go.
  assert.ok(await page.evaluate(() => leaked) <= 0)
  return `${ms.toFixed(1)} ms each`
})

test('appearance: the session and the element take it as state', async page => {
  const result = await page.evaluate(async (pkg, catalog) => {
    defineAmbitCharacter()
    const el = document.createElement('ambit-character')
    const ready = new Promise((done, fail) => { el.addEventListener('ambit-ready', done); el.addEventListener('ambit-error', e => fail(e.detail)) })
    el.src = pkg
    el.catalog = catalog
    el.appearance = { version: 2, characterId: 'doll', parts: { hair: 'hair-tall' }, accessories: {} }
    document.body.append(el)
    await ready
    const first = el.character.appearance.export({ version: 2 }).parts.hair
    el.appearance = { version: 2, characterId: 'doll', morphs: { faceWidth: 1 }, accessories: {} }
    await new Promise(done => setTimeout(done, 500))
    const { parts, morphs } = el.character.appearance.export({ version: 2 })
    return [first, parts.hair, morphs.faceWidth, el.snapshot.phase]
  }, DOLL, CATALOG)
  assert.deepEqual(result, ['hair-tall@3', 'hair-cap@1', 1, 'ready'])
})

const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null
const [shard, shards] = (process.env.SHARD ?? '1/1').split('/').map(Number)
const selected = tests.filter(t => !only || only.test(t.name)).filter((_, i) => i % shards === shard - 1)
for (const { name, fn } of selected) {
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
console.log(`${selected.length} tests, ${failed} failed`)
process.exitCode = failed ? 1 : 0
