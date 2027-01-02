import type { Activity, AppearancePresetV2 } from 'ambit-character'

/** One call, or the same thing written for each way to use Ambit. */
export type Code = string | Record<string, string>

const word = (key: string) => (/^[\w$]+$/.test(key) ? key : JSON.stringify(key))

/** A value as it is written in code. What fits in a line stays in one. */
function literal(value: unknown, indent = '', before = 0): string {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const entries = Object.entries(value)
  if (!entries.length) return '{}'
  const line = `{ ${entries.map(([k, v]) => `${word(k)}: ${literal(v)}`).join(', ')} }`
  if (indent.length + before + line.length <= 62) return line
  return `{\n${entries.map(([k, v]) => `${indent}  ${word(k)}: ${literal(v, `${indent}  `, k.length + 2)},`).join('\n')}\n${indent}}`
}

const PACKAGE = '/3Dmodels/human/character.json'
const CATALOG = '/3Dmodels/catalog.json'

/** The code that shows a character as it is now. */
export function codeOf(look: AppearancePresetV2, activity: Activity): Code {
  const { accessories, ...rest } = look
  const worn = Object.values(accessories).map(({ asset }) => `/3Dmodels/accessories/${asset}/accessory.json`)
  const dressed = { ...rest, accessories: {} }
  const assets = (indent: string) => `[\n${worn.map(url => `${indent}  "${url}",\n`).join('')}${indent}]`
  const has = worn.length > 0
  return {
    React: [
      'import { AmbitCharacter } from "ambit-character-react"',
      '',
      'export const Avatar = () => (',
      '  <AmbitCharacter',
      `    package="${PACKAGE}"`,
      `    catalog="${CATALOG}"`,
      `    activity="${activity}"`,
      `    appearance={${literal(dressed, '    ')}}`,
      ...(has ? [`    assets={${assets('    ')}}`, `    accessories={${literal(accessories, '    ')}}`] : []),
      '    size={320}',
      '  />',
      ')',
    ].join('\n'),
    HTML: [
      '<ambit-character',
      `  src="${PACKAGE}"`,
      `  catalog="${CATALOG}"`,
      `  activity="${activity}"`,
      '  size="320"',
      '></ambit-character>',
      '',
      '<script type="module">',
      '  import { defineAmbitCharacter } from "ambit-character/web-component"',
      '',
      '  defineAmbitCharacter()',
      '  const avatar = document.querySelector("ambit-character")',
      `  avatar.appearance = ${literal(dressed, '  ')}`,
      ...(has ? [`  avatar.assets = ${assets('  ')}`, `  avatar.accessories = ${literal(accessories, '  ')}`] : []),
      '</script>',
    ].join('\n'),
    TypeScript: [
      'import { Character } from "ambit-character"',
      '',
      'const character = await Character.create({',
      '  canvas,',
      `  package: "${PACKAGE}",`,
      `  catalog: "${CATALOG}",`,
      ...(has ? [`  assets: ${assets('  ')},`] : []),
      `  appearance: ${literal(look, '  ')},`,
      '})',
      `character.setActivity("${activity}")`,
    ].join('\n'),
  }
}

const TOKEN = /(\/\/.*)|("[^"\n]*")|(<\/?[\w-]+|\/?>(?=\n|$))|\b(import|from|export|const|await|new|true|false|null)\b|([\w-]+)(?==["{])|(\b[\w$]+)(?=\()|(-?\b\d[\d.]*\b)/g
const KINDS = ['comment', 'string', 'tag', 'keyword', 'attribute', 'call', 'number']

/** Colors the few kinds of code that the examples show. */
export function highlight(code: string): Node[] {
  const nodes: Node[] = []
  let at = 0
  for (const match of code.matchAll(TOKEN)) {
    nodes.push(document.createTextNode(code.slice(at, match.index)))
    const span = document.createElement('span')
    span.className = `t-${KINDS[match.slice(1).findIndex(group => group !== undefined)]}`
    span.textContent = match[0]
    nodes.push(span)
    at = match.index + match[0].length
  }
  nodes.push(document.createTextNode(code.slice(at)))
  return nodes
}
