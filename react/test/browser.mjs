import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { serve } from '../../runtime/test/browser/serve.mjs'

const puppeteer = createRequire(new URL('../../runtime/package.json', import.meta.url))('puppeteer-core')
const PKG = '/runtime/test/fixtures/packages/'
const BOY = { model: '/3Dmodels/boy/model.glb', config: '/docs/v0.2/boy.json' }
const GLASSES = { model: '/3Dmodels/accessories/glasses/model.glb', anchor: 'face' }

await build({
  entryPoints: [new URL('./app.mjs', import.meta.url).pathname],
  outfile: new URL('./output/app.js', import.meta.url).pathname,
  bundle: true, format: 'esm', external: ['ambit-character'], logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"development"' },
})

const server = await serve()
const base = `http://127.0.0.1:${server.address().port}`
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const sleep = ms => new Promise(done => setTimeout(done, ms))

const page = await browser.newPage()
const pageErrors = []
page.on('pageerror', e => pageErrors.push(e.message))
page.on('console', m => { if (m.type() === 'error') pageErrors.push(m.text()) })
await page.goto(`${base}/react/test/page.html`)
await page.waitForFunction('window.appReady')

const state = () => page.evaluate(() => ({
  ...window.lifecycle,
  live: window.lifecycle.created - window.lifecycle.destroyed,
  ready: window.readyCount,
  errors: window.errors,
  animations: window.ref.current?.getAnimations().length ?? null,
}))
const until = (fn, what) => page.waitForFunction(fn, { timeout: 20000 }).catch(() => { throw new Error(`timed out: ${what}`) })

let failed = 0
async function step(name, fn) {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${name}\n     ${error.message.split('\n').join('\n     ')}`)
  }
}

await step('StrictMode leaves exactly one live character', async () => {
  await page.evaluate(p => render({ package: p + 'sphere/character.json', activity: 'Working' }), PKG)
  await until('window.ref.current', 'the character is created')
  await sleep(500)
  const s = await state()
  assert.equal(s.live, 1)
  assert.equal(s.animations, 48)
  assert.equal(s.ready, 1)
})

await step('activity, profile, interactions and paused change without re-creating', async () => {
  const before = await state()
  await page.evaluate(p => render({
    package: p + 'sphere/character.json', activity: 'Thinking', profile: { animationSpeed: 1.5 },
    interactions: { enabled: true, followPointer: true }, paused: true,
  }), PKG)
  await until("window.ref.current.getProfile().animationSpeed === 1.5", "the profile is applied")
  const after = await page.evaluate(() => ({
    profile: window.ref.current.getProfile(), interactions: window.ref.current.interactions.get(),
  }))
  assert.equal(after.profile.animationSpeed, 1.5)
  assert.equal(after.profile.idleFrequency, 2)
  assert.equal(after.interactions.enabled, true)
  await page.evaluate(p => render({ package: p + 'sphere/character.json', activity: 'Thinking' }), PKG)
  await until("!window.ref.current.interactions.get().enabled", "the interactions are reset")
  const reset = await page.evaluate(() => ({
    profile: window.ref.current.getProfile(), interactions: window.ref.current.interactions.get(),
  }))
  assert.equal(reset.profile.animationSpeed, 0.5)
  assert.equal(reset.interactions.enabled, false)
  const s = await state()
  assert.equal(s.created, before.created)
  assert.equal(s.loads, before.loads)
})

await step('a profile given at mount can be taken away again', async () => {
  await page.evaluate(() => unmount())
  await page.evaluate(p => render({ package: p + 'sphere/character.json', profile: { animationSpeed: 1.75 } }), PKG)
  await until('window.ref.current?.getProfile().animationSpeed === 1.75', 'the mount profile is applied')
  await page.evaluate(p => render({ package: p + 'sphere/character.json' }), PKG)
  await until('window.ref.current.getProfile().animationSpeed === 0.5', 'the model profile returns')
  assert.equal((await state()).live, 1)
})

await step('a new package loads in place and a bad one reports through onError', async () => {
  await page.evaluate(p => render({ package: p + 'face/character.json' }), PKG)
  await until('window.ref.current?.getAnimations().length === 55', 'the face package loads')
  await page.evaluate(p => render({ package: p + 'bad/escape.json' }), PKG)
  await until('window.errors.length === 1', 'the error is reported')
  const s = await state()
  assert.deepEqual(s.errors, ['INVALID_PACKAGE'])
  assert.equal(s.animations, 55)
  assert.equal(s.live, 1)
})

await step('behaviors and accessories are applied by difference', async () => {
  await page.evaluate(boy => render({ ...boy }), BOY)
  await until('window.ref.current?.getAnchors().length === 7', 'the boy loads')
  const definition = { posture: 'attentive', idle: { selection: 'random', interval: [1000, 2000], animations: [{ animation: 'Wave' }] } }
  await page.evaluate((boy, d, g) => render({ ...boy, behaviors: { Working: d }, accessories: { eyewear: g } }), BOY, definition, GLASSES)
  await until('window.ref.current.accessories.list().length === 1', 'the glasses are equipped')
  const applied = await page.evaluate(() => window.ref.current.behaviors.get('Working'))
  assert.deepEqual(applied, definition)
  await page.evaluate((boy, d, g) => render({ ...boy, behaviors: { Working: d }, accessories: { eyewear: g } }), BOY, definition, GLASSES)
  await sleep(200)
  const first = await page.evaluate(() => window.ref.current.accessories.list()[0].id)
  await page.evaluate(boy => render({ ...boy, accessories: { eyewear: null } }), BOY)
  await until('window.ref.current.accessories.list().length === 0', 'the glasses are removed')
  const after = await page.evaluate(() => ({
    list: window.ref.current.accessories.list().length,
    working: window.ref.current.behaviors.get('Working'),
    standard: window.ref.current.behaviors.getDefault('Working'),
  }))
  assert.equal(after.list, 0)
  assert.deepEqual(after.working, after.standard)
  assert.ok(first)
  assert.equal((await state()).live, 1)
})

await step('assets, behavior patches and accessories go in order, failures are retried and the last props win', async () => {
  const ROUND = { package: '/3Dmodels/test/round/character.json' }
  const ACC = '/3Dmodels/accessories/'
  const assets = [`${ACC}glasses/accessory.json`, `${ACC}hat/accessory.json`]
  const green = { asset: 'hat', materials: { Hat: { color: '#00FF00' } } }
  await page.evaluate(() => { window.errors.length = 0 })
  await page.evaluate(r => render(r), ROUND)
  // Both models have a head anchor. Wait until the previous model has been replaced.
  await until("window.ref.current?.getAnchors().includes('head') && window.ref.current.getAnchors().length === 4",
    'the round character loads')
  await page.evaluate(r => render({ ...r, accessories: { eyewear: { asset: 'glasses' } } }), ROUND)
  await until("window.errors.includes('UNKNOWN_ASSET')", 'the missing asset is reported')

  await page.evaluate((r, assets, green) => render({ ...r, assets, behaviorPatches: { Searching: { accessories: { headwear: green } } },
    accessories: { eyewear: { asset: 'glasses' } } }), ROUND, assets, green)
  await until('window.ref.current.accessories.list().length === 1', 'the glasses are equipped once the asset arrives')
  assert.deepEqual(await page.evaluate(() => window.ref.current.behaviors.get('Searching').accessories.headwear), green)

  await page.evaluate((r, assets) => {
    render({ ...r, assets, accessories: { eyewear: { asset: 'hat', anchor: 'face' } } })
    render({ ...r, assets, accessories: { eyewear: { asset: 'glasses', materials: { Frame: { color: '#0000FF' } } } } })
  }, ROUND, assets)
  await until("window.ref.current.accessories.list()[0]?.materials.Frame?.color === '#0000FF'", 'the last props are applied')
  await sleep(300)
  assert.deepEqual(await page.evaluate(() => window.ref.current.accessories.list().map(i => i.asset)), ['glasses'])
  assert.deepEqual(await page.evaluate(() => window.ref.current.behaviors.get('Searching')),
    await page.evaluate(() => window.ref.current.behaviors.getDefault('Searching')))

  await page.evaluate((r, acc) => render({ ...r, assets: [`${acc}hat/accessory.json`] }), ROUND, ACC)
  await until(`(() => { try { window.ref.current.accessories.checkCompatibility('glasses'); return false } catch (e) { return e.code === 'UNKNOWN_ASSET' } })()`,
    'the glasses asset is unloaded')
  assert.deepEqual(await page.evaluate(() => [window.ref.current.accessories.list().length,
    window.ref.current.accessories.checkCompatibility('hat').status]), [0, 'compatible'])
  assert.deepEqual((await state()).errors, ['UNKNOWN_ASSET'])
})

await step('onReady comes once, after every prop is applied, and activity does not wait for a slow accessory', async () => {
  await page.evaluate(() => {
    unmount()
    window.readyCount = 0
    window.errors.length = 0
    const real = window.fetch
    window.fetch = async (...args) => {
      if (String(args[0]).includes('glasses/model.glb')) await new Promise(done => { window.release = done })
      return real(...args)
    }
    window.restoreFetch = () => { window.fetch = real }
  })
  const props = { ...BOY, activity: 'Working', profile: { animationSpeed: 1.5 }, accessories: { eyewear: GLASSES } }
  await page.evaluate(p => render(p), props)
  await until('window.release && window.ref.current', 'the character is shown while the glasses load')
  await page.evaluate(p => {
    window.activities = []
    const { setActivity } = window.ref.current
    window.ref.current.setActivity = function (activity) { window.activities.push(activity); setActivity.call(this, activity) }
    render(p)
  }, { ...props, activity: 'Error' })
  await until('window.activities.length === 1', 'the activity changes before the glasses arrive')
  assert.equal((await state()).ready, 0)
  await page.evaluate(() => { window.restoreFetch(); window.release() })
  await until('window.readyCount === 1', 'the character is ready')
  assert.deepEqual(await page.evaluate(() => [window.atReady.ref, window.atReady.accessories, window.atReady.profile.animationSpeed]), [true, 1, 1.5])
  await page.evaluate(p => render(p), { ...props, activity: undefined })
  await until("window.activities.at(-1) === 'None'", 'a removed activity returns to None')
  const s = await state()
  assert.deepEqual([s.live, s.ready, s.errors], [1, 1, []])
})

await step('packages changed in a row end on the last one', async () => {
  const { created } = await state()
  await page.evaluate(async p => {
    for (const name of ['sphere', 'face', 'sphere']) {
      render({ package: `${p}${name}/character.json` })
      await new Promise(requestAnimationFrame)
    }
  }, PKG)
  await until('window.ref.current.getAnimations().length === 48', 'the sphere loads')
  await sleep(300)
  const s = await state()
  assert.deepEqual([s.animations, s.live, s.created, s.errors], [48, 1, created, []])
})

await step('src and size work, and src with package is an error', async () => {
  await page.evaluate(p => render({ src: p + 'face/character.json', size: 96, style: undefined }), PKG)
  await until('window.ref.current.getAnimations().length === 55', 'src loads the face package')
  assert.deepEqual(await page.evaluate(() => {
    const { width, height } = document.querySelector('canvas').getBoundingClientRect()
    return [width, height]
  }), [96, 96])
  await page.evaluate(p => { window.errors.length = 0; render({ src: p + 'face/character.json', package: p + 'sphere/character.json' }) }, PKG)
  await until('window.errors.length === 1', 'the conflict is reported')
  assert.deepEqual((await state()).errors, ['TypeError'])
})

await step('unmounting destroys the character', async () => {
  await page.evaluate(() => unmount())
  await until("window.lifecycle.created === window.lifecycle.destroyed", "the character is destroyed")
  const s = await state()
  assert.equal(s.live, 0)
})

await step('no page errors', async () => {
  assert.deepEqual(pageErrors, [])
})

await browser.close()
server.close()
console.log(failed ? `${failed} failed` : 'all passed')
process.exitCode = failed ? 1 : 0
