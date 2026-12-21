import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// The optional upstream is configured only on the server. A bare environment
// always runs the offline demo, even if another tool has an OpenAI key set.
const { AMBIT_MODEL: model, AMBIT_BASE_URL: base, AMBIT_API_KEY: key } = process.env
const enabled = Boolean(model && base)
export async function api(req, res, next) {
  if (!req.url.startsWith('/api/')) return next()
  res.setHeader('Cache-Control', 'no-store')
  if (req.url === '/api/status') return res.end(JSON.stringify({ model: enabled ? model : null }))
  const fail = (code) => {
    res.statusCode = code
    res.end()
  }
  if (req.url !== '/api/chat' || !enabled) return fail(404)
  if (
    req.method !== 'POST' ||
    req.headers['content-type'] !== 'application/json' ||
    req.headers.origin !== 'http://' + req.headers.host
  )
    return fail(403)
  const cancel = new AbortController()
  res.on('close', () => cancel.abort())
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 100000) return fail(413)
    }
    const { messages } = JSON.parse(body)
    if (
      !Array.isArray(messages) ||
      !messages.length ||
      messages.some((m) => !['assistant', 'user'].includes(m?.role) || typeof m.content !== 'string')
    )
      return fail(400)
    const reply = await fetch(base.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(90000)]),
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
      },
      body: JSON.stringify({
        model,
        stream: true,
        messages: messages.map(({ role, content }) => ({ role, content })),
      }),
    })
    if (!reply.ok || !reply.body) return fail(502)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for await (const chunk of reply.body) res.write(chunk)
    res.end()
  } catch {
    if (!res.headersSent) fail(502)
    else res.destroy()
  }
}
const root = fileURLToPath(new URL('./dist/', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}
export function createLocalServer() {
  return createServer((req, res) => {
    if (!['localhost', '127.0.0.1'].includes(req.headers.host?.split(':')[0])) {
      res.writeHead(403).end()
      return
    }
    api(req, res, async () => {
      try {
        const path = new URL(req.url, 'http://localhost').pathname
        const file = resolve(root, path === '/' ? 'index.html' : '.' + decodeURIComponent(path))
        if (!file.startsWith(resolve(root) + sep)) throw Error()
        const data = await readFile(file)
        res
          .writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' })
          .end(data)
      } catch {
        res.writeHead(404).end()
      }
    })
  })
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173)
  createLocalServer().listen(port, '127.0.0.1', () =>
    console.log('Ambit Chat  http://127.0.0.1:' + port),
  )
}
