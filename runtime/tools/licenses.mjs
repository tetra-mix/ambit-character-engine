// Writes THIRD_PARTY_LICENSES.md from the crates that end up in the Wasm files and in the C library.
//   node tools/licenses.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const cargo = args => execFileSync('cargo', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })

const { packages } = JSON.parse(cargo(['metadata', '--locked', '--all-features', '--format-version', '1']))
const source = new Map(packages.map(p => [`${p.name} v${p.version}`, p]))

function shipped(name, target, features) {
  // Without build scripts and macros, which stay behind on the machine that builds.
  const tree = cargo(['tree', '--locked', '--package', name, '--target', target, ...features, '--edges', 'normal,no-proc-macro',
    '--prefix', 'none', '--format', '{p}'])
  return tree.trim().split('\n').map(line => line.split(' ').slice(0, 2).join(' '))
}

const used = {
  WebGPU: shipped('ambit-web', 'wasm32-unknown-unknown', ['--features', 'webgpu']),
  WebGL2: shipped('ambit-web', 'wasm32-unknown-unknown', ['--features', 'webgl']),
  Linux: shipped('ambit-native', 'x86_64-unknown-linux-gnu', []),
  macOS: shipped('ambit-native', 'aarch64-apple-darwin', []),
  Windows: shipped('ambit-native', 'x86_64-pc-windows-msvc', []),
}

// Crates that share a text share its entry.
const texts = new Map()
for (const id of [...new Set(Object.values(used).flat())].sort()) {
  const crate = source.get(id)
  if (!crate) throw new Error(`no crate "${id}"`)
  if (!crate.source) continue // One of ours.
  const directory = dirname(crate.manifest_path)
  const files = readdirSync(directory).filter(f => /^(licen[cs]e|copying|notice|unlicense)/i.test(f)).sort()
  // Where there is a choice, MIT is the short one.
  const mit = files.filter(f => /mit/i.test(f))
  const picked = mit.length > 0 && /\bOR\b|\//.test(crate.license) ? mit : files
  const text = picked.length > 0
    ? picked.map(f => readFileSync(join(directory, f), 'utf8').replace(/\r/g, '').trim()).join('\n\n')
    : `Licensed under ${crate.license}. The crate comes without a copy of the text.\nAuthors: ${crate.authors.join(', ') || crate.repository}`
  const where = Object.keys(used).filter(k => used[k].includes(id))
  texts.set(text, [...texts.get(text) ?? [], `- ${id} (${crate.license}): ${where.join(', ')}`])
}

const entries = [...texts].map(([text, crates]) => `${crates.join('\n')}\n\n\`\`\`\n${text}\n\`\`\``)
writeFileSync(join(root, 'THIRD_PARTY_LICENSES.md'), `# Third-party licenses

The Wasm files (WebGPU and WebGL2) and the C library (Linux, macOS and Windows) include these Rust crates and the Rust standard
library, which is under MIT or Apache-2.0. \`node tools/licenses.mjs\` writes this file.

${entries.join('\n\n')}
`)
