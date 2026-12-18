import { writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { serve } from './serve.mjs'

const SECONDS = Number(process.env.SECONDS ?? 5)
const LONG_SECONDS = Number(process.env.LONG_SECONDS ?? 60)
const ROUND = '/3Dmodels/test/round/character.json'
const ACC = '/3Dmodels/accessories/'
const EQUIPS = [
  ['headwear', { asset: 'hat' }],
  ['eyewear', { asset: 'glasses' }],
  ['ears', { asset: 'headphones' }],
  ['second', { asset: 'sunglasses', transform: { position: [0, -200, 0] } }],
]
const SWAY = { frequency: 4, dampingRatio: 0.5 }
const FADE = { hat: ['Hat', 'Band'], glasses: ['Frame'], headphones: ['Band', 'Cup'], sunglasses: ['Frame'] }

const server = await serve()
const base = `http://127.0.0.1:${server.address().port}`
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info',
    '--js-flags=--expose-gc'],
})

async function run(name, scenario) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1600, height: 1200, deviceScaleFactor: 1 })
  await page.goto(`${base}/runtime/test/browser/fixture.html`)
  await page.waitForFunction('window.ready')
  const result = await page.evaluate(async (scenario, setup) => {
    const { ROUND, ACC, EQUIPS, SWAY, FADE } = setup
    const wait = ms => new Promise(done => setTimeout(done, ms))
    const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const heap = () => { gc(); return Math.round(performance.memory.usedJSHeapSize / 1e5) / 10 }
    document.querySelectorAll('canvas').forEach(c => c.remove())
    const assets = ['hat', 'glasses', 'headphones', 'sunglasses'].map(n => `${ACC}${n}/accessory.json`)
    const characters = []
    const t0 = performance.now()
    for (let i = 0; i < scenario.characters; i++) {
      const canvas = document.createElement('canvas')
      canvas.style.cssText = 'width:256px;height:256px;display:inline-block'
      document.body.append(canvas)
      const c = await Character.create({ canvas, package: ROUND, assets: scenario.accessories ? assets : [] })
      for (const [slot, options] of EQUIPS.slice(0, scenario.accessories)) {
        await c.accessories.equip(slot, { ...options, ...(scenario.dynamics ? { dynamics: SWAY } : {}),
          ...(scenario.blend ? { materials: Object.fromEntries(FADE[options.asset].map(m => [m, { opacity: 0.6 }])) } : {}) })
      }
      c.setActivity('Working')
      characters.push(c)
    }
    await frame()
    const initMs = Math.round(performance.now() - t0)
    const heapStart = heap()

    const out = { initMs, heapStartMB: heapStart }
    if (scenario.swaps) {
      const c = characters[0]
      const s0 = performance.now()
      for (let i = 0; i < scenario.swaps; i++) await c.accessories.equip('eyewear', { asset: i % 2 ? 'glasses' : 'sunglasses', transition: 'instant' })
      out.swapMs = Math.round((performance.now() - s0) / scenario.swaps * 100) / 100
      await wait(500)
      out.heapAfterSwapsMB = heap()
    }

    const frames = []
    let last = performance.now()
    const end = last + scenario.seconds * 1000
    await new Promise(done => {
      const tick = now => {
        frames.push(now - last)
        last = now
        if (now < end) requestAnimationFrame(tick)
        else done()
      }
      requestAnimationFrame(tick)
    })
    frames.sort((a, b) => a - b)
    const pick = q => Math.round(frames[Math.min(frames.length - 1, Math.floor(q * frames.length))] * 10) / 10
    Object.assign(out, { medianMs: pick(0.5), p95Ms: pick(0.95), heapEndMB: heap() })
    for (const c of characters) c.destroy()
    return out
  }, scenario, { ROUND, ACC, EQUIPS, SWAY, FADE })
  await page.close()
  console.log(name, JSON.stringify(result))
  return [name, { ...scenario, ...result }]
}

const results = []
for (const characters of [1, 4, 8]) {
  for (const accessories of [0, 2, 4]) {
    results.push(await run(`${characters} characters, ${accessories} accessories`, { characters, accessories, seconds: SECONDS }))
  }
}
results.push(await run('4 characters, 4 accessories, dynamics', { characters: 4, accessories: 4, dynamics: true, seconds: SECONDS }))
results.push(await run('4 characters, 4 accessories, blend', { characters: 4, accessories: 4, blend: true, seconds: SECONDS }))
results.push(await run('100 swaps', { characters: 1, accessories: 2, swaps: 100, seconds: 1 }))
results.push(await run(`${LONG_SECONDS} s, 4 characters, 4 accessories, dynamics`,
  { characters: 4, accessories: 4, dynamics: true, seconds: LONG_SECONDS }))
await browser.close()
server.close()
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(Object.fromEntries(results), null, 2) + '\n')
