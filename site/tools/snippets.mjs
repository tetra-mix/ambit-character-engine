// Checks the types of every ts and tsx example in the pages against the SDK. `nocheck` after the language skips one.
import { spawnSync } from 'node:child_process'
import { glob, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CAST } from '../src/demos/cast.ts'
import { codeOf } from '../src/demos/code.ts'
import { brief } from '../src/demos/look.ts'

const site = fileURLToPath(new URL('..', import.meta.url))
const out = join(site, 'node_modules/.snippets')
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

// What the text around an example has already made.
await writeFile(join(out, 'given.d.ts'), `
import type { Character as C, CharacterSession } from 'ambit-character'
declare global {
  const canvas: HTMLCanvasElement
  const character: C
  const human: C
  const session: CharacterSession
  const Character: typeof C
}
`)

const where = new Map()
for await (const page of glob('src/content/docs/**/*.{md,mdx}', { cwd: site })) {
  const text = await readFile(join(site, page), 'utf8')
  for (const match of text.matchAll(/^([ \t]*)```(tsx?)\b([^\n]*)\n([\s\S]*?)^\1```/gm)) {
    const [, indent, language, options, body] = match
    if (/\bnocheck\b/.test(options)) continue
    const name = `${where.size}.${language}`
    where.set(name, { page, line: text.slice(0, match.index).split('\n').length })
    await writeFile(join(out, name), `${body.split('\n').map(line => line.slice(indent.length)).join('\n')}\nexport {}\n`)
  }
}
// The code that the front page and the playground write.
for (const [id] of CAST) {
  const look = JSON.parse(await readFile(join(site, `../3Dmodels/human/looks/${id}.json`), 'utf8'))
  look.accessories = { headwear: { asset: 'beret', transition: 'pop' } }
  const code = codeOf(brief(look), 'Thinking')
  for (const [language, body] of [['tsx', code.React], ['ts', code.TypeScript]]) {
    const name = `${where.size}.${language}`
    where.set(name, { page: `src/demos/code.ts (${id})`, line: 1 })
    await writeFile(join(out, name), `${body}\nexport {}\n`)
  }
}
await writeFile(join(out, 'tsconfig.json'), JSON.stringify({
  compilerOptions: {
    target: 'es2024', module: 'esnext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true, noEmit: true, skipLibCheck: true,
    lib: ['es2024', 'dom', 'dom.iterable'], types: ['react'],
    paths: {
      'ambit-character': ['../../../runtime/dist/index.d.ts'],
      'ambit-character/web-component': ['../../../runtime/dist/web-component.d.ts'],
      'ambit-character-react': ['../../../react/src/index.tsx'],
      react: ['../@types/react'],
      'react/jsx-runtime': ['../@types/react/jsx-runtime'],
    },
  },
  include: ['*'],
}))

const { stdout, stderr, status } = spawnSync(process.execPath, [join(site, 'node_modules/typescript/bin/tsc'), '-p', out, '--pretty', 'false'], { cwd: out, encoding: 'utf8' })
console.log((stdout + stderr).replace(/^(\d+\.tsx?)\((\d+),(\d+)\)/gm, (_, name, line, column) => {
  const { page, line: start } = where.get(name)
  return `${page}:${start + Number(line)}:${column}`
}))
if (status !== 0) process.exit(1)
console.log(`${where.size} examples have the right types`)
