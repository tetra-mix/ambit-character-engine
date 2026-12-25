// Draws the same scenes with this build and with another checkout, and compares every pixel. For changes that must not be seen.
//   node test/browser/pixels.mjs <path of the other checkout>
import { createHash } from 'node:crypto'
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

async function render(root) {
  const child = spawn(process.execPath, [join(root, 'runtime/test/browser/serve.mjs')], { env: { ...process.env, PORT: '0' } })
  const base = await new Promise((done, fail) => {
    child.stdout.once('data', d => done(/http:\/\/[^/]+/.exec(d)[0]))
    child.once('exit', () => fail(new Error(`no server in ${root}`)))
  })
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  const out = {}
  try {
    for (const [name, { run, ...scene }] of Object.entries(SCENES)) {
      const page = await browser.newPage()
      await page.setViewport({ width: 512, height: 1024, deviceScaleFactor: 1 })
      await page.evaluateOnNewDocument(() => {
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
      })
      await page.goto(`${base}/runtime/test/browser/fixture.html`)
      await page.waitForFunction('window.ready', { polling: 50 })
      out[name] = await page.evaluate(async (scene, run, acc) => {
        const canvas = document.getElementById('a')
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

const [mine, theirs] = await Promise.all([render(here), render(resolve(other))])
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 12)
let failed = 0
for (const [name, { frames }] of Object.entries(SCENES)) {
  frames.forEach((frame, i) => {
    const same = mine[name][i] === theirs[name][i]
    if (!same) failed++
    console.log(`${same ? 'ok  ' : 'FAIL'} ${name}, frame ${frame}: ${hash(mine[name][i])}${same ? '' : ` and ${hash(theirs[name][i])}`}`)
  })
}
const distinct = new Set(Object.values(mine).flat()).size
console.log(`${failed} different, ${distinct} distinct pictures`)
process.exitCode = failed || distinct < 5 ? 1 : 0
