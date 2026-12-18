import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
  '.json': 'application/json', '.glb': 'model/gltf-binary',
}

export function serve(port = 0) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const to = url.searchParams.get('to')
    if (to?.startsWith('/')) return res.writeHead(302, { location: to }).end()
    const path = normalize(decodeURIComponent(url.pathname))
    const file = join(root, path.endsWith('/') ? join(path, 'index.html') : path)
    if (!file.startsWith(root)) return res.writeHead(403).end()
    try {
      if (!statSync(file).isFile()) throw new Error('not a file')
    } catch {
      return res.writeHead(404).end()
    }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  return new Promise(done => server.listen(port, '127.0.0.1', () => done(server)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serve(Number(process.env.PORT ?? 8080))
  for (const name of ['basic', 'accessories', 'behavior-customization', 'interactions']) {
    console.log(`http://127.0.0.1:${server.address().port}/runtime/examples/${name}/`)
  }
}
