// Draws the same scenes with this build and with another checkout, and compares every pixel. For changes that must not be seen.
//   [GPU=webgpu] node test/browser/pixels.mjs <path of the other checkout>
// Along an edge a pixel can be a mix of its neighbors in another proportion, since each GPU API smooths edges in its own way.
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const here = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const other = process.argv[2]
if (!other) throw new Error('usage: node test/browser/pixels.mjs <path of the other checkout>')

const BOY = '/3Dmodels/boy/character.json'
const FACE = '/runtime/test/fixtures/packages/face/character.json'
const ACC = '/3Dmodels/accessories/'
const SCENES = {
  neutral: { package: BOY, frames: [0] },
  expressions: { package: BOY, frames: [10], run: c => (c.setExpression('blinkLeft', 0.6), c.setExpression('blinkRight', 1)) },
  working: { package: BOY, frames: [1, 40, 200], run: c => c.setActivity('Working') },
  jump: { package: BOY, frames: [10, 25, 60], run: c => c.play('LittleHop') },
  worn: {
    package: BOY, frames: [5, 60, 200],
    run: async (c, acc) => {
      await c.accessories.preload(`${acc}hat/accessory.json`)
      await c.accessories.preload(`${acc}glasses/accessory.json`)
      await c.accessories.equip('headwear', { asset: 'hat' })
      await c.accessories.equip('eyewear', { asset: 'glasses' })
      c.setActivity('Thinking')
    },
  },
  sphere: { package: FACE, frames: [0, 90], run: c => c.setActivity('Working') },
}

const launch = gpu => puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ...gpu === 'webgpu' ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader'] : []],
})

async function render(root, gpu) {
  const child = spawn(process.execPath, [join(root, 'runtime/test/browser/serve.mjs')], { env: { ...process.env, PORT: '0' } })
  const base = await new Promise((done, fail) => {
    child.stdout.once('data', d => done(/http:\/\/[^/]+/.exec(d)[0]))
    child.once('exit', () => fail(new Error(`no server in ${root}`)))
  })
  const browser = await launch(gpu)
  const out = {}
  try {
    for (const [name, { run, ...scene }] of Object.entries(SCENES)) {
      const page = await browser.newPage()
      await page.setViewport({ width: 512, height: 1024, deviceScaleFactor: 1 })
      await page.evaluateOnNewDocument(gpu => {
        if (gpu === 'webgl') delete Navigator.prototype.gpu
        // The same seed, and a clock that only moves by hand.
        crypto.getRandomValues = array => array.fill(7)
        Math.random = () => 0.5
        let queue = new Map(), next = 1, now = 1000
        window.requestAnimationFrame = f => (queue.set(next, f), next++)
        window.cancelAnimationFrame = id => queue.delete(id)
        window.step = () => {
          now += 1000 / 60
          const due = queue
          queue = new Map()
          for (const f of due.values()) f(now)
        }
      }, gpu)
      await page.goto(`${base}/runtime/test/browser/fixture.html`)
      await page.waitForFunction('window.ready', { polling: 50 })
      out[name] = await page.evaluate(async (scene, run, acc) => {
        const canvas = document.getElementById('a')
        canvas.style.width = canvas.style.height = '1024px'
        const get = canvas.getContext.bind(canvas)
        canvas.getContext = (type, options) => get(type, { ...options, preserveDrawingBuffer: true })
        const c = await Character.create({ canvas, model: '/runtime/test/fixtures/sphere.glb' })
        await c.loadPackage(scene.package)
        await new Promise(done => setTimeout(done, 200)) // The observers report once.
        await eval(run)?.(c, acc)
        const shots = []
        for (let i = 0; i <= scene.frames.at(-1); i++) {
          step()
          if (scene.frames.includes(i)) shots.push(canvas.toDataURL())
        }
        c.destroy()
        return shots
      }, scene, run ? `(${run})` : 'undefined', ACC)
      await page.close()
    }
  } finally {
    await browser.close()
    child.kill()
  }
  return out
}

/** Runs in a page. Gives the pixels that differ, those that no mix of the neighbors explains, and the largest of those differences. */
async function compare(first, second) {
  const [a, b] = await Promise.all([first, second].map(async url => {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob(), { premultiplyAlpha: 'premultiply' })
    const ctx = new OffscreenCanvas(bitmap.width / 2, bitmap.height / 2).getContext('2d')
    // Drawn at twice the size, so that thin lines do not depend on where a GPU takes its samples.
    ctx.imageSmoothingQuality = 'medium'
    ctx.drawImage(bitmap, 0, 0, bitmap.width / 2, bitmap.height / 2)
    const image = ctx.getImageData(0, 0, bitmap.width / 2, bitmap.height / 2)
    // With premultiplied colors, a pixel that is barely covered weighs little.
    for (let i = 0; i < image.data.length; i++) if (i % 4 < 3) image.data[i] *= image.data[i | 3] / 255
    return image
  }))
  const { width, height } = a
  const outside = (p, q, x, y, c) => {
    let low = 255, high = 0
    for (let v = Math.max(y - 1, 0); v <= Math.min(y + 1, height - 1); v++) {
      for (let u = Math.max(x - 1, 0); u <= Math.min(x + 1, width - 1); u++) {
        const value = q.data[(v * width + u) * 4 + c]
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
    }
    const value = p.data[(y * width + x) * 4 + c]
    return Math.max(low - value, value - high, 0)
  }
  let differ = 0, wrong = 0, worst = 0, covered = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      if (a.data[at + 3] > 0) covered++
      if ([0, 1, 2, 3].every(c => Math.abs(a.data[at + c] - b.data[at + c]) <= 1)) continue
      differ++
      const off = Math.max(...[0, 1, 2, 3].map(c => Math.max(outside(a, b, x, y, c), outside(b, a, x, y, c))))
      if (off > 8) wrong++
      worst = Math.max(worst, off)
    }
  }
  return { covered, differ, wrong, worst }
}

const [mine, theirs] = await Promise.all([render(here, process.env.GPU ?? 'webgl'), render(resolve(other), 'webgl')])
const browser = await launch('webgl')
const page = await browser.newPage()
let failed = 0
for (const [name, { frames }] of Object.entries(SCENES)) {
  for (const [i, frame] of frames.entries()) {
    const { covered, differ, wrong, worst } = await page.evaluate(compare, mine[name][i], theirs[name][i])
    // A line thinner than a pixel is not in every neighbor. Anything that is really different covers more than this.
    const same = covered > 0 && wrong <= covered / 2000
    if (!same) failed++
    console.log(`${same ? 'ok  ' : 'FAIL'} ${name}, frame ${frame}: ${covered} pixels drawn, ${differ} differ along edges, ${wrong} elsewhere (by up to ${worst})`)
  }
}
await browser.close()
const distinct = new Set(Object.values(mine).flat()).size
console.log(`${failed} different, ${distinct} distinct pictures`)
process.exitCode = failed || distinct < 5 ? 1 : 0
