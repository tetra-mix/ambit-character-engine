import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { writeFile } from 'node:fs/promises'
const server = await createServer()
await server.listen()
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage()
  page.on('console', (m) => console.log(m.text().slice(0, 180)))
  await page.setRequestInterception(true)
  page.on('request', (r) =>
    r.isNavigationRequest()
      ? r.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><body></body>' })
      : r.continue(),
  )
  await page.goto(server.resolvedUrls.local[0])
  const results = await page.evaluate(async () => {
    document.body.replaceChildren()
    const { presets, dress } = await import('/src/avatars.ts')
    const out = {}
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'width:384px;height:384px'
    document.body.append(canvas)
    canvas.getContext('webgl2', { preserveDrawingBuffer: true, alpha: true, antialias: true })
    for (const preset of presets) {
      const c = await dress(canvas, preset)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const icon = document.createElement('canvas')
      icon.width = icon.height = 240
      icon.getContext('2d').drawImage(canvas, 32, 49, 320, 320, 0, 0, 240, 240)
      out[preset.shape] = icon.toDataURL('image/webp', 0.97).split(',')[1]
      c.destroy()
    }
    return out
  })
  for (const [shape, data] of Object.entries(results)) {
    await writeFile('public/portraits/' + shape + '.webp', Buffer.from(data, 'base64'))
    console.log(shape, data.length)
  }
} finally {
  await browser.close()
  await server.close()
}
