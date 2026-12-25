import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'

// Tests what `npm run build` made.
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } })
const url = server.resolvedUrls.local[0]
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const output = new URL('../test-output/', import.meta.url)
await mkdir(output, { recursive: true })

async function open(viewport = { width: 1280, height: 800 }) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()))
  await page.setViewport(viewport)
  await page.goto(url)
  await page.waitForSelector('.app[data-ready]', { timeout: 30000 })
  return page
}
const draft = (page) => page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.startsWith('ambit-creator:'))[1]))
const press = async (page, name, within = 'body') => {
  const button = await page.waitForSelector(`${within} ::-p-aria([name="${name}"][role="button"])`, { timeout: 5000 })
  await button.click()
}
const shot = async (page, name) => page.screenshot({ path: new URL(`${name}.png`, output).pathname })
const pictures = (page) => page.waitForFunction(() => {
  const area = document.querySelector('.body').getBoundingClientRect()
  return [...document.querySelectorAll('.choice .thumbnail')].every((t) => t.getBoundingClientRect().top > area.bottom || t.children.length)
}, { timeout: 60000 })

const tests = {
  async 'a part, a color and a slider change the look, and each can be undone'() {
    const page = await open()
    await shot(page, 'face')
    await press(page, '髪', 'nav')
    await pictures(page)
    await press(page, 'ボブ')
    await press(page, '髪の色 #b23a3a')
    await shot(page, 'hair')
    let look = await draft(page)
    assert.deepEqual([look.parts.hair, look.materials.hair], ['hair-bob', { color: '#b23a3a' }])

    await press(page, '目', 'nav')
    await pictures(page)
    const box = await (await page.$('#morph-eyeSize')).boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, { steps: 12 })
    await page.mouse.up()
    await shot(page, 'eyes')
    assert.ok((await draft(page)).morphs.eyeSize > 0.8)
    await press(page, '元に戻す')
    assert.equal((await draft(page)).morphs.eyeSize, undefined, 'a drag is one step')
    await page.keyboard.down('Control')
    await page.keyboard.press('z')
    await page.keyboard.press('z')
    await page.keyboard.up('Control')
    look = await draft(page)
    assert.deepEqual([look.parts.hair, look.materials], ['hair-short', {}])
    assert.ok(await page.$eval('[aria-label="元に戻す"]', (b) => b.disabled))
    await press(page, 'やり直す')
    assert.equal((await draft(page)).parts.hair, 'hair-bob')
    return page
  },

  async 'what is on the page is still there after a reload'() {
    const page = await open()
    await press(page, 'ハート形')
    await press(page, '小物', 'nav')
    await press(page, '帽子')
    await press(page, 'メガネ')
    const before = await draft(page)
    assert.deepEqual(before.accessories, { headwear: { asset: 'hat' }, eyewear: { asset: 'glasses' } })
    await page.reload()
    await page.waitForSelector('.app[data-ready]')
    assert.deepEqual(await draft(page), before)
    await new Promise((done) => setTimeout(done, 600))
    await shot(page, 'accessories')
    await press(page, '最初に戻す')
    assert.deepEqual((await draft(page)).accessories, {})
    return page
  },

  async 'a saved file opens again, and a broken one changes nothing'() {
    const page = await open()
    const download = join(tmpdir(), `ambit-creator-${Date.now()}`)
    const client = await page.createCDPSession()
    await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: download, browserContextId: page.browserContext().id })
    await press(page, 'おまかせ')
    await new Promise((done) => setTimeout(done, 1500))
    await press(page, '保存')
    let file
    for (let i = 0; i < 50 && !file; i++) {
      await new Promise((done) => setTimeout(done, 100))
      file = (await readdir(download).catch(() => [])).find((name) => name.endsWith('.look.json'))
    }
    const saved = JSON.parse(await readFile(join(download, file), 'utf8'))
    assert.match(saved.parts.eyes, /@\d+$/)
    const input = await page.$('input[type=file]')
    await press(page, '最初に戻す')
    await input.uploadFile(join(download, file))
    await page.waitForFunction((eyes) => Object.values(localStorage)[0].includes(eyes), {}, saved.parts.eyes)
    const { parts, morphs, materials } = await draft(page)
    assert.deepEqual({ parts, morphs, materials }, { parts: saved.parts, morphs: saved.morphs, materials: saved.materials })

    for (const [name, content] of [['text', 'hello'], ['part', JSON.stringify({ ...saved, parts: { hair: 'hair-none' } })], ['old', '{"version":1}']]) {
      await writeFile(join(download, `${name}.json`), content)
      await input.uploadFile(join(download, `${name}.json`))
      await page.waitForSelector('[role=alert]')
      await press(page, '閉じる')
      await page.waitForFunction(() => !document.querySelector('[role=alert]'))
      assert.deepEqual((await draft(page)).parts, saved.parts, name)
    }
    return page
  },

  async 'a draft that cannot be opened is kept until something is changed'() {
    const page = await open()
    await press(page, 'ハート形')
    const parts = await page.evaluate(() => {
      const [[key, value]] = Object.entries(localStorage)
      const draft = JSON.parse(value)
      draft.parts.hair = 'hair-none'
      localStorage.setItem(key, JSON.stringify(draft))
      return draft.parts
    })
    await page.reload()
    await page.waitForSelector('.app[data-ready]')
    await page.waitForSelector('[role=alert]')
    assert.deepEqual((await draft(page)).parts, parts)
    await press(page, '閉じる')
    await press(page, '髪', 'nav')
    await press(page, 'ボブ')
    assert.equal((await draft(page)).parts.hair, 'hair-bob')
    return page
  },

  async 'the character turns, grows and moves'() {
    const page = await open()
    const picture = async () => Buffer.from(await (await page.$('.character')).screenshot()).toString('base64')
    await press(page, '止める')
    await new Promise((done) => setTimeout(done, 300))
    const front = await picture()
    await press(page, '横')
    await new Promise((done) => setTimeout(done, 200))
    const side = await picture()
    assert.notEqual(side, front)
    await shot(page, 'side')
    await press(page, '拡大')
    await new Promise((done) => setTimeout(done, 200))
    assert.notEqual(await picture(), side)
    await press(page, '正面')
    await new Promise((done) => setTimeout(done, 200))
    const plain = await picture()
    for (const [id, name] of [['smile', '笑顔'], ['surprise', 'おどろき'], ['worry', '困り顔']]) {
      await press(page, name)
      await new Promise((done) => setTimeout(done, 600))
      assert.notEqual(await picture(), plain, name)
      await shot(page, `expression-${id}`)
    }
    await press(page, 'ふつうの顔')
    await new Promise((done) => setTimeout(done, 600))
    assert.equal(await picture(), plain)
    await press(page, '動かす')
    await press(page, 'はねる')
    return page
  },

  async 'it fits a phone'() {
    const page = await open({ width: 390, height: 844, deviceScaleFactor: 2 })
    await press(page, '髪', 'nav')
    await pictures(page)
    await shot(page, 'phone')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    return page
  },
}

let failed = 0
const only = process.env.ONLY && new RegExp(process.env.ONLY)
for (const [name, run] of Object.entries(tests)) {
  if (only && !only.test(name)) continue
  try {
    const start = Date.now()
    const page = await run()
    assert.deepEqual(page.errors, [])
    await page.browserContext().close()
    console.log(`ok   ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`)
  } catch (error) {
    failed++
    console.log(`FAIL ${name}\n     ${error.stack}`)
  }
}
await browser.close()
await server.close()
process.exit(failed ? 1 : 0)
