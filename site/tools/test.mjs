// Tests what `npm run build` made: the links, the tables against the runtime, and the live examples.
import assert from 'node:assert/strict'
import { glob, mkdir, readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { ACTIVITIES } from '../src/data/activities.ts'
import { MOTION_GROUPS } from '../src/data/motions.ts'
import { cFunctions, exported, members } from '../src/api/api.ts'
import { CLASSES, PAGES } from '../src/api/pages.ts'
import { codeOf } from '../src/demos/code.ts'
import { brief } from '../src/demos/look.ts'

const BASE = '/ambit-character-engine/'
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const runtime = fileURLToPath(new URL('../../runtime/dist/', import.meta.url))
const output = fileURLToPath(new URL('../test-output/', import.meta.url))
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.webp': 'image/webp', '.png': 'image/png',
}

/** The file for a path, or undefined. Like GitHub Pages, it does not add the slash that a link leaves out. */
async function fileOf(path) {
  const [root, rest] = path.startsWith(BASE) ? [dist, path.slice(BASE.length)] : path.startsWith('/runtime/') ? [runtime, path.slice(9)] : []
  if (root === undefined) return undefined
  const file = join(root, decodeURIComponent(rest), rest === '' || rest.endsWith('/') ? 'index.html' : '')
  return (await stat(file).catch(() => undefined))?.isFile() ? file : undefined
}
const server = createServer(async (request, response) => {
  const file = await fileOf(new URL(request.url, 'http://localhost').pathname)
  if (!file) return response.writeHead(404).end()
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file))
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
await mkdir(output, { recursive: true })

async function open(path, viewport = { width: 1280, height: 900 }) {
  const page = await browser.newPage()
  page.errors = []
  page.on('pageerror', e => page.errors.push(e.message))
  page.on('console', m => m.type() === 'error' && page.errors.push(`${m.text()} ${m.location().url ?? ''}`))
  await page.setViewport(viewport)
  await page.goto(origin + BASE + path)
  return page
}

const live = name => async () => {
  const path = { front: '', playground: 'playground/' }[name] ?? `guides/${name}/`
  const page = await open(path)
  await page.$eval('ambit-demo', demo => demo.scrollIntoView())
  await page.waitForSelector('ambit-demo[data-state]', { timeout: 30000 })
  assert.equal(await page.$eval('ambit-demo', demo => demo.dataset.state), 'ready', page.errors.join('\n'))
  const buttons = await page.$$('ambit-demo button:not(:disabled)')
  const pressed = name === 'motions' ? buttons.slice(0, 12) : buttons
  for (const button of pressed) {
    await button.click()
    await new Promise(done => setTimeout(done, 60))
  }
  for (const select of await page.$$('ambit-demo select')) {
    for (const value of await select.$$eval('option', options => options.map(o => o.value))) await select.select(value)
  }
  for (const input of await page.$$('ambit-demo input')) await input.click()
  await new Promise(done => setTimeout(done, 1200))
  assert.ok(await page.$eval('ambit-demo .status', status => status.hidden), 'an example says that something went wrong')
  assert.deepEqual(page.errors, [])
  await page.screenshot({ path: join(output, `${name}.png`) })
  await page.close()
}

const tests = {
  async 'every link and anchor leads somewhere'() {
    const pages = new Map()
    for await (const file of glob('**/*.html', { cwd: dist })) pages.set(BASE + file.replace(/index\.html$/, ''), await readFile(join(dist, file), 'utf8'))
    const broken = []
    for (const [path, html] of pages) {
      if (path.endsWith('404.html')) continue
      for (const [, , value] of html.matchAll(/<[^>]+?\s(href|src)="([^"]+)"/g)) {
        const url = new URL(value.replaceAll('&amp;', '&'), `https://tetra-mix.github.io${path}`)
        const source = /^https:\/\/github\.com\/tetra-mix\/ambit-character-engine\/(?:blob|tree)\/main\/(.+)$/.exec(url.href)
        if (source && !(await stat(new URL(`../../${source[1]}`, import.meta.url)).catch(() => undefined))) broken.push(`${path} -> ${value}`)
        if (url.origin !== 'https://tetra-mix.github.io') continue
        const id = decodeURIComponent(url.hash.slice(1))
        const target = pages.get(url.pathname)
        if (!(await fileOf(url.pathname)) || (id && target && !target.includes(`id="${id}"`))) broken.push(`${path} -> ${value}`)
      }
    }
    assert.deepEqual(broken, [])
  },
  async 'the reference tells about everything that is exported'() {
    const headings = async page => new Set([...(await readFile(join(dist, `reference/${page}/index.html`), 'utf8')).matchAll(/<h[1-6][^>]* id="([^"]+)"/g)].map(match => match[1]))
    const lost = exported().filter(name => !Object.values(PAGES).flat().includes(name))
    for (const [page, names] of Object.entries(PAGES)) {
      const there = await headings(page)
      const wanted = names.flatMap(name => [...(CLASSES.includes(name) ? members(name) : [name])])
      lost.push(...wanted.filter(name => !there.has(name.toLowerCase())).map(name => `${page}: ${name}`))
    }
    for (const [page, header] of [['renderer-h', 'ambit_renderer.h'], ['ambit-h', 'ambit.h']]) {
      const there = await headings(page)
      lost.push(...cFunctions(header).filter(name => !there.has(name)))
    }
    assert.deepEqual(lost, [])
  },
  async 'the tables of activities and motions say what the runtime does'() {
    const page = await open('404.html')
    const real = await page.evaluate(async names => {
      const { Character } = await import('/runtime/index.js')
      const canvas = document.body.appendChild(document.createElement('canvas'))
      const c = await Character.create({ canvas, package: '/ambit-character-engine/3Dmodels/boy/character.json' })
      return { motions: c.getMotionCatalog(), activities: names.map(name => c.behaviors.getDefault(name)) }
    }, ACTIVITIES.map(a => a.name))
    const places = { body: '体', eyeLeft: '目', eyeRight: '目', browLeft: '眉', browRight: '眉' }
    const byName = list => list.toSorted((a, b) => (a[0] < b[0] ? -1 : 1))
    assert.deepEqual(
      byName(MOTION_GROUPS.flatMap(g => g.motions).map(([name, , seconds, place]) => [name, seconds, place])),
      byName(real.motions.map(m => [m.motion, m.duration, [...new Set(m.channels.map(c => places[c]))].join('・') || '体'])))
    assert.deepEqual(
      ACTIVITIES.map(a => [a.posture, a.enter, a.idle, a.seconds.map(s => s * 1000)]),
      real.activities.map(d => [d.posture, d.onEnter?.animations[0].animation, d.idle.animations.map(a => a.animation), d.idle.interval]))
    await page.close()
  },
  ...Object.fromEntries(['front', 'playground', 'activities', 'motions', 'expressions', 'appearance', 'accessories', 'interactions', 'behaviors', 'profile']
    .map(name => [`the live example of ${name} works`, live(name)])),
  async 'the element on its page works'() {
    const page = await open('integrate/web-component/')
    await page.waitForFunction(() => document.querySelector('ambit-character')?.snapshot?.phase === 'ready', { timeout: 30000 })
    assert.deepEqual(page.errors, [])
    await page.close()
  },
  async 'the code of the playground shows what it says'() {
    const look = JSON.parse(await readFile(new URL('../../3Dmodels/human/looks/mio.json', import.meta.url), 'utf8'))
    look.accessories = { headwear: { asset: 'beret', transition: 'pop' } }
    const html = codeOf(brief(look), 'Thinking').HTML.replaceAll('"/3Dmodels/', `"${BASE}3Dmodels/`)
    const page = await open('integrate/web-component/')
    await page.waitForFunction(() => document.querySelector('ambit-character')?.snapshot?.phase === 'ready', { timeout: 30000 })
    const shown = await page.evaluate(async html => {
      document.querySelector('ambit-character').remove()
      const script = /avatar\.appearance[\s\S]*(?=<\/script>)/.exec(html)[0]
      document.querySelector('main').insertAdjacentHTML('afterbegin', html.slice(0, html.indexOf('<script')))
      const avatar = document.querySelector('ambit-character')
      new Function('avatar', script)(avatar)
      while (avatar.snapshot?.phase !== 'ready' || avatar.snapshot.pending) await new Promise(done => setTimeout(done, 50))
      const { parts, accessories } = avatar.character.appearance.export({ version: 2 })
      return { hair: parts.hair, accessories: Object.keys(accessories), failures: avatar.snapshot.failures.length }
    }, html)
    assert.match(shown.hair, /^hair-long/)
    assert.deepEqual([shown.accessories, shown.failures], [['headwear'], 0])
    await page.close()
  },
  async 'nothing is wider than a phone'() {
    const page = await open('', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    for (const path of ['', 'playground/', 'start/', 'guides/motions/', 'guides/appearance/', 'reference/character/', 'reference/renderer-h/']) {
      await page.goto(origin + BASE + path)
      const [width, view] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
      assert.ok(width <= view, `${path || 'the front page'} is ${width} px wide`)
      if (await page.$('ambit-demo')) await page.waitForSelector('ambit-demo[data-state=ready]', { timeout: 30000 })
      await page.screenshot({ path: join(output, `phone-${path.split('/').at(-2) ?? 'front'}.png`) })
    }
    await page.close()
  },
}

let failed = 0
const only = process.env.ONLY
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue
  try {
    await test()
    console.log(`ok   ${name}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${name}\n${error.stack}`)
  }
}
await browser.close()
server.close()
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
