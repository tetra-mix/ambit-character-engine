// Photograph character packages with the Ambit engine in headless Chrome.
//   node shoot.mjs <list.json> <folder> <engine dist>
// list.json: [{ "id": "a", "blink": 0 }]; <folder>/<id>/character.json becomes <folder>/<id>.png
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, normalize, resolve } from 'node:path'

const [list, folder, dist] = process.argv.slice(2).map(p => resolve(p))
const { chromium } = createRequire(join(process.env.PLAYWRIGHT ?? process.cwd(), 'x.js'))('playwright')
const jobs = JSON.parse(readFileSync(list))
const size = Number(process.env.SIZE ?? 420)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname)
  if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<body style="margin:0"><canvas style="width:${size}px;height:${size}px"></canvas>`)
  const file = path.startsWith('/dist/') ? join(dist, path.slice(6)) : join(folder, path)
  try { statSync(file) } catch { return res.writeHead(404).end() }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: size, height: size }, reducedMotion: 'reduce' })
page.on('pageerror', e => console.error(String(e)))
await page.goto(`http://127.0.0.1:${server.address().port}/`)
for (const job of jobs) {
  await page.evaluate(async ({ id, blink, wear }) => {
    const { Character } = await import('/dist/index.js')
    window.character?.destroy()
    const old = document.querySelector('canvas'), canvas = old.cloneNode()
    old.replaceWith(canvas)
    const c = window.character = await Character.create({ canvas, package: `/${id}/character.json` })
    const has = c.getExpressions()
    for (const e of ['blinkLeft', 'blinkRight']) if (has.includes(e)) c.setExpression(e, blink ?? 0)
    if (wear) {
      await c.accessories.preload(`/${id}/${wear}/accessory.json`)
      await c.accessories.equip('item', { asset: wear })
    }
    await new Promise(r => setTimeout(r, 350))
    c.pause()
  }, job)
  await page.screenshot({ path: join(folder, `${job.id}.png`), omitBackground: true })
}
await browser.close()
server.close()
