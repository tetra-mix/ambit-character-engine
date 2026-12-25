#!/usr/bin/env node
import { open, realpath } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const USAGE = 'usage: ambit-character-validate <manifest-or-config.json> [--against <character.json>] [--format text|json] [--local-only]'

// 0: no errors, 1: the report has errors, 2: there is no report
function quit(message) {
  console.error(message)
  process.exit(2)
}

function parse(args) {
  const { values, positionals, tokens } = parseArgs({
    args, allowPositionals: true, tokens: true,
    options: { against: { type: 'string' }, format: { type: 'string' }, 'local-only': { type: 'boolean' } },
  })
  const names = tokens.filter(token => token.kind === 'option').map(token => token.name)
  const { against, format = 'text', 'local-only': localOnly = false } = values
  if (new Set(names).size !== names.length) throw new Error('an option is given twice')
  if (positionals.length !== 1 || !positionals[0] || against === '') throw new Error('one file is needed')
  if (format !== 'text' && format !== 'json') throw new Error('--format is text or json')
  return { source: positionals[0], against, format, localOnly }
}

let options
try {
  options = parse(process.argv.slice(2))
} catch (error) {
  quit(`${error.message}\n${USAGE}`)
}

const isWeb = path => /^https?:/i.test(path)
const WASM = new URL('../dist/webgpu_bg.wasm', import.meta.url).href
const under = (path, directory) => path.startsWith(directory.endsWith(sep) ? directory : directory + sep)

// With --local-only, each input can only read files that really are in its own directory.
const roots = []
async function allowed(path) {
  const real = await realpath(path)
  for (const root of roots) {
    if (under(path, root) && under(real, await realpath(root))) return real
  }
  throw new Error(`--local-only: ${path} is outside the directory of the input`)
}

async function readLocal(url) {
  let path = fileURLToPath(url)
  if (options.localOnly && url !== WASM) {
    try {
      path = await allowed(path)
    } catch (error) {
      if (error.code === 'ENOENT') return new Response(null, { status: 404 })
      throw error
    }
  }
  let file
  try {
    file = await open(path)
    const stats = await file.stat()
    if (!stats.isFile()) throw new Error('not a file')
    const headers = { 'content-type': url === WASM ? 'application/wasm' : 'application/octet-stream', 'content-length': String(stats.size) }
    // Reading as a stream lets the validator stop at its limit. The stream closes the file.
    return new Response(Readable.toWeb(file.createReadStream()), { headers })
  } catch {
    await file?.close()
    return new Response(null, { status: 404 })
  }
}

const web = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.startsWith('file:')) return readLocal(url)
  if (options.localOnly) throw new Error(`--local-only: ${url} was not fetched`)
  return web(input, init)
}

function locate(path) {
  if (isWeb(path)) return path
  roots.push(dirname(resolve(path)))
  return pathToFileURL(path).href
}

try {
  const { validateAsset } = await import('../dist/index.js')
  const source = locate(options.source)
  const report = await validateAsset(source, options.against === undefined ? {} : { against: locate(options.against) })
  if (options.format === 'json') {
    console.log(JSON.stringify(report))
  } else {
    for (const issue of report.issues) {
      console.log(`${issue.severity} ${issue.code}${issue.path ? ` ${issue.path}` : ''}: ${issue.message}`)
    }
  }
  process.exitCode = report.issues.some(issue => issue.severity === 'error') ? 1 : 0
} catch (error) {
  console.error(`could not validate: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 2
}
