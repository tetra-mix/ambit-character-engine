#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [source, flag, against, ...rest] = process.argv.slice(2)
if (!source || (flag !== undefined && (flag !== '--against' || !against)) || rest.length) {
  console.error('usage: ambit-character-validate <manifest-or-config.json> [--against <character.json>]')
  process.exit(2)
}

const web = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('file:')) return web(input, init)
  try {
    const type = url.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
    return new Response(await readFile(fileURLToPath(url)), { headers: { 'content-type': type } })
  } catch {
    return new Response(null, { status: 404 })
  }
}

const { validateAsset } = await import('../dist/index.js')
const local = path => (/^https?:/.test(path) ? path : pathToFileURL(path).href)
const report = await validateAsset(local(source), against ? { against: local(against) } : {})
for (const issue of report.issues) {
  console.log(`${issue.severity} ${issue.code}${issue.path ? ` ${issue.path}` : ''}: ${issue.message}`)
}
process.exitCode = report.issues.some(issue => issue.severity === 'error') ? 1 : 0
