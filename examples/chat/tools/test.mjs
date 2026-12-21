import puppeteer from 'puppeteer-core'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'

// Exercise the production server without contacting any configured provider.
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
const requests = []
const fake = createServer(async (req, res) => {
  let data = ''
  for await (const chunk of req) data += chunk
  requests.push({ path: req.url, authorization: req.headers.authorization, body: JSON.parse(data) })
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const chunk = (text) =>
    'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\r\n\r\n'
  res.write(chunk('ローカル') + 'da')
  setTimeout(() => res.end(chunk('接続テスト').slice(2) + 'data: [DONE]\n\n'), 100)
})
process.env.AMBIT_BASE_URL = (await listen(fake)) + '/v1/'
process.env.AMBIT_MODEL = 'mock'
process.env.AMBIT_API_KEY = 'mock-key'
const { createLocalServer } = await import('../server.mjs')
const local = createLocalServer()
const url = await listen(local)
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage()
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
  console.log(m.type(), m.text().slice(0, 320))
})
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.log(e.stack?.slice(0, 500))
})
page.on('response', (r) => {
  if (r.status() >= 400) console.log(r.status(), r.url())
})
page.setDefaultTimeout(20000)
const sleep = (n) => new Promise((res) => setTimeout(res, n))
const ready = async () => {
  await page.waitForSelector('.live[data-status="ready"]')
  await sleep(350)
}
const click = async (s) => {
  await page.waitForSelector(s)
  await page.click(s)
  await sleep(140)
}
await mkdir('test-output', { recursive: true })
const shot = async (name) => {
  await page.screenshot({ path: 'test-output/' + name + '.png' })
  console.log('Captured', name)
}
try {
  await page.setViewport({ width: 1440, height: 900 })
  await page.goto(url)
  await ready()
  await shot('home')
  const canvas = await page.$('canvas')
  assert.equal(await page.evaluate(() => document.querySelectorAll('canvas').length), 1)
  assert.equal(await page.evaluate(() => document.querySelector('canvas').ariaLabel), 'ハル')
  assert.equal(await page.$('.quick, .choose, .customize, .studio'), null)
  const pick = async (name) => click('dialog button[aria-label="' + name + '"]')
  const equipped = (where, frame, extra) =>
    page.waitForSelector(where + ' .live[data-frame="' + frame + '"][data-extra="' + extra + '"]')
  const tryOn = async (frame, extra, shotName) => {
    await equipped('dialog', frame, extra)
    await sleep(250)
    await (await page.$('dialog')).screenshot({ path: 'test-output/' + shotName + '.png' })
    console.log('Previewed', shotName)
  }
  await click('.open-accessories')
  await equipped('dialog', 'none', 'none')
  await pick('メガネ・サングラス')
  await pick('小物・帽子')
  await tryOn('sunglasses', 'hat', 'hat')
  await pick('メガネ・スクエア')
  await pick('小物・蝶ネクタイ')
  await pick('小物の色をローズにする')
  await tryOn('square', 'bow', 'bow')
  await pick('メガネ・丸メガネ')
  await pick('小物・ヘッドホン')
  await pick('小物の色をブルーにする')
  await tryOn('glasses', 'headphones', 'accessories')
  await click('dialog .save:enabled')
  await equipped('main', 'glasses', 'headphones')
  await sleep(300)
  await shot('outfit')
  await click('.prompts button:nth-child(3)')
  await page.waitForSelector('.partner .live[data-activity=Working]')
  await page.waitForSelector('.actions', { timeout: 16000 })
  assert.ok(await canvas.evaluate((el) => el.isConnected))
  await shot('chat')
  await click('[aria-label="再生成"]')
  await click('[aria-label="停止"]')
  await sleep(400)
  await click('.new')
  await page.setViewport({
    width: 390,
    height: 844,
    isMobile: true,
    deviceScaleFactor: 1,
    hasTouch: true,
  })
  await page.reload()
  await ready()
  await equipped('main', 'glasses', 'headphones')
  await shot('mobile')
  await click('.edit-face')
  await equipped('dialog', 'glasses', 'headphones')
  assert.ok(await page.$('button[aria-label="小物の色をブルーにする"][aria-pressed=true]'))
  await shot('mobile-accessories')
  await click('.outfit-actions button:first-child')
  await equipped('dialog', 'none', 'none')
  await page.keyboard.press('Escape')
  await page.waitForSelector('dialog', { hidden: true })
  await equipped('main', 'glasses', 'headphones')
  await click('.open-accessories')
  await equipped('dialog', 'glasses', 'headphones')
  await pick('メガネ・なし')
  await pick('小物・なし')
  await equipped('dialog', 'none', 'none')
  await click('dialog .save:enabled')
  await equipped('main', 'none', 'none')
  assert.equal(await page.evaluate(() => document.querySelectorAll('canvas').length), 1)
  assert.equal(await page.evaluate(() => document.querySelector('canvas').ariaLabel), 'ハル')
  assert.equal(await page.$('.quick, .choose, .customize, .studio'), null)
  await click('[aria-label="メニュー"]')
  await click('.history .entry button:first-child')
  await page.waitForSelector('.question')
  await shot('history')
  await click('button[aria-label="新しいチャット"]')
  await page.type('textarea', 'hello')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.reply')?.textContent.includes('こんにちは'))
  await page.waitForSelector('.actions')
  await sleep(200)
  await page.reload()
  await click('[aria-label="メニュー"]')
  await click('.history .entry button:first-child')
  await page.waitForFunction(() => document.querySelector('.reply')?.textContent.includes('こんにちは'))
  assert.equal(requests.length, 0)
  await click('.mode')
  await click('.option + .option')
  await page.type('textarea', 'test')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.body.textContent.includes('ローカル接続テスト'))
  await sleep(300)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/v1/chat/completions')
  assert.equal(requests[0].authorization, 'Bearer mock-key')
  assert.equal(requests[0].body.messages.length, 3)
  assert.equal(requests[0].body.messages.at(-1).content, 'test')
  assert.equal(requests[0].body.model, 'mock')
  await page.reload()
  await click('[aria-label="メニュー"]')
  await click('.history .entry button:first-child')
  await page.waitForFunction(() => document.body.textContent.includes('ローカル接続テスト'))
  console.log('Demo, history and local streaming API passed')
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('error')
  console.log(await page.evaluate(() => document.body.innerText.slice(0, 400)))
  throw e
} finally {
  await browser.close()
  local.close()
  fake.close()
}
