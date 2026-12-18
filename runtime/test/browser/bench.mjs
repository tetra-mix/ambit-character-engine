import { writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { serve } from './serve.mjs'

const SECONDS = Number(process.env.SECONDS ?? 30)
const MODELS = {
  sphere: { model: '/runtime/test/fixtures/sphere.glb' },
  cat: { model: '/3Dmodels/cat/SoftCat.glb', config: '/docs/v0.1/cat.json' },
}

const server = await serve()
const base = `http://127.0.0.1:${server.address().port}`
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info',
    '--js-flags=--expose-gc'],
})
const results = {}
for (const [name, source] of Object.entries(MODELS)) {
  const page = await browser.newPage()
  await page.setViewport({ width: 512, height: 1024, deviceScaleFactor: 1 })
  await page.goto(`${base}/runtime/test/browser/fixture.html`)
  await page.waitForFunction('window.ready')
  results[name] = await page.evaluate(async (source, seconds, swapTo) => {
    const t0 = performance.now()
    const c = await Character.create({ canvas: document.getElementById('a'), ...source })
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const firstFrame = performance.now() - t0
    c.setActivity('Working')
    const frames = []
    let last = performance.now()
    const end = last + seconds * 1000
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
    const heap = () => { gc(); return performance.memory.usedJSHeapSize }
    const before = heap()
    for (let i = 0; i < 20; i++) await c.loadModel(i % 2 ? source.model : swapTo, i % 2 ? source.config : undefined)
    await new Promise(r => setTimeout(r, 200))
    const after = heap()
    c.destroy()
    return {
      firstFrameMs: Math.round(firstFrame), frames: frames.length, medianMs: pick(0.5), p95Ms: pick(0.95),
      heapBeforeSwapsMB: Math.round(before / 1e5) / 10, heapAfter20SwapsMB: Math.round(after / 1e5) / 10,
    }
  }, source, SECONDS, MODELS.sphere.model)
  await page.close()
  console.log(name, JSON.stringify(results[name]))
}
await browser.close()
server.close()
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results, null, 2) + '\n')
