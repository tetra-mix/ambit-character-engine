import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, createReadStream, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { build } from 'esbuild'

const here = new URL('..', import.meta.url).pathname
const runtimeDir = new URL('../../runtime/', import.meta.url).pathname
const puppeteer = createRequire(join(runtimeDir, 'package.json'))('puppeteer-core')
const work = mkdtempSync(join(tmpdir(), 'ambit-pack-'))
const app = join(work, 'app')
const pub = join(app, 'public')
mkdirSync(pub, { recursive: true })

const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const pack = dir => JSON.parse(npm(['pack', '--json', '--pack-destination', work], dir))[0]
const runtimeTar = pack(runtimeDir)
const reactTar = pack(here)
const files = t => t.files.map(f => f.path).sort()
for (const f of ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'bin/validate.mjs', 'dist/index.d.ts', 'dist/index.js', 'dist/webgpu.js',
  'dist/webgpu_bg.wasm', 'dist/webgl.js', 'dist/webgl_bg.wasm']) {
  assert.ok(files(runtimeTar).includes(f), `ambit-character contains ${f}`)
}
assert.deepEqual(files(reactTar), ['LICENSE', 'README.md', 'dist/index.d.ts', 'dist/index.js', 'package.json'])

writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'pack-check', private: true, type: 'module' }))
npm(['install', '--no-audit', '--no-fund', join(work, runtimeTar.filename), join(work, reactTar.filename),
  'react@19', 'react-dom@19', '@types/react@19', '@types/react-dom@19'], app)

writeFileSync(join(app, 'main.tsx'), `
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { AmbitCharacter } from 'ambit-character-react'
import type { Character } from 'ambit-character'

let character: Character | null = null
createRoot(document.getElementById('root')!).render(createElement(AmbitCharacter, {
  package: '/sphere/character.json',
  activity: 'Working',
  style: { width: 256, height: 256 },
  onReady: (c: Character) => { character = c; (window as any).animations = c.getAnimations().length },
  onError: (e: Error) => { (window as any).failure = e.message },
}))
`)
writeFileSync(join(app, 'tsconfig.json'), JSON.stringify({
  compilerOptions: { target: 'ES2022', module: 'ES2022', moduleResolution: 'bundler', lib: ['ES2022', 'DOM'], strict: true,
    noEmit: true, skipLibCheck: false, jsx: 'react-jsx' },
  files: ['main.tsx'],
}))
execFileSync(join(here, 'node_modules/.bin/tsc'), ['-p', join(app, 'tsconfig.json')], { stdio: 'inherit' })

const models = new URL('../../3Dmodels/', import.meta.url).pathname
const validate = execFileSync(join(app, 'node_modules/.bin/ambit-character-validate'),
  [join(models, 'accessories/hat/accessory.json'), '--against', join(models, 'test/round/character.json')], { encoding: 'utf8' })
assert.equal(validate, '')

await build({
  absWorkingDir: app, entryPoints: ['main.tsx'], outfile: join(pub, 'app.js'), bundle: true, format: 'esm',
  logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
})
for (const f of ['webgpu_bg.wasm', 'webgl_bg.wasm']) cpSync(join(app, 'node_modules/ambit-character/dist', f), join(pub, f))
cpSync(new URL('../../runtime/test/fixtures/packages/sphere/', import.meta.url).pathname, join(pub, 'sphere'), { recursive: true })
writeFileSync(join(pub, 'index.html'),
  '<!DOCTYPE html><meta charset="utf-8"><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/app.js"></script>')

const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = createServer((req, res) => {
  const file = join(pub, normalize(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'))
  try {
    if (!file.startsWith(pub) || !statSync(file).isFile()) throw new Error()
  } catch {
    return res.writeHead(404).end()
  }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.waitForFunction('window.animations || window.failure', { timeout: 20000 })
  assert.equal(await page.evaluate(() => window.failure), undefined)
  assert.equal(await page.evaluate(() => window.animations), 48)
  assert.deepEqual(errors, [])
  console.log(`ok   npm pack: ${runtimeTar.filename} and ${reactTar.filename} install into a new app, type-check and render`)
} finally {
  await browser.close()
  server.close()
}
