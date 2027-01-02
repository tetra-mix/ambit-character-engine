// Reads what the packages export from their declarations, so that the reference cannot say anything else.
import { readFileSync } from 'node:fs'
import ts from 'typescript'

export interface Param { name: string; type: string; optional: boolean }
export interface Entry { code: string; lang: 'ts' | 'c'; params: Param[] }

const TYPES = [
  'runtime/dist/types.d.ts', 'runtime/dist/session/types.d.ts', 'runtime/dist/character.d.ts', 'runtime/dist/session/session.d.ts',
  'runtime/dist/parts.d.ts', 'runtime/dist/validate.d.ts', 'runtime/dist/web-component.d.ts', 'react/src/index.tsx',
]
const ENTRIES = ['runtime/dist/index.d.ts', 'runtime/dist/web-component.d.ts', 'react/src/index.tsx']
const HEADERS = ['ambit_renderer.h', 'ambit.h']

// The working directory is site/, both for Astro and for the tests.
const read = (path: string) => readFileSync(`../${path}`, 'utf8')
const parse = (path: string) => ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

type Named = ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.ClassDeclaration | ts.FunctionDeclaration
const declared = new Map<string, Named[]>()
const lists = new Map<string, ts.TypeNode>()
for (const path of TYPES) {
  for (const node of parse(path).statements) {
    if (ts.isVariableStatement(node)) {
      for (const { name, type } of node.declarationList.declarations) if (type) lists.set(name.getText(), type)
    } else if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name) {
      declared.set(node.name.text, [...(declared.get(node.name.text) ?? []), node])
    }
  }
}

const text = (node: ts.Node) => node.getText().replace(/Extract<[\s\S]*>\['(model|config)'\]/, (_, key) => (key === 'model' ? 'Model' : 'Config')).replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/;(?=\s*\})/g, '').replace(/;\n/g, '; ').replace(/\s+/g, ' ').replace(/\(typeof (\w+)\)\[number\]/g, '$1')

function find(name: string): Named[] {
  const nodes = declared.get(name)
  if (!nodes) throw new Error(`the packages declare no ${name}`)
  return nodes
}

/** What the entry points of the packages give away. */
export function exported(): string[] {
  const names: string[] = []
  for (const path of ENTRIES) {
    for (const node of parse(path).statements) {
      if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) names.push(...node.exportClause.elements.map(e => e.name.text))
      else if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
        if (ts.isVariableStatement(node)) names.push(...node.declarationList.declarations.map(d => d.name.getText()))
        else names.push((node as Named).name!.text)
      }
    }
  }
  return [...new Set(names)]
}

const hidden = (node: ts.ClassElement | ts.TypeElement) =>
  !node.name || ts.isPrivateIdentifier(node.name) || (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.PrivateKeyword))

/** The members of a class or a controller, but neither what the browser calls by itself nor the properties of the element. */
export function members(name: string): string[] {
  const nodes = find(name).flatMap(node => (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ? [...node.members] as (ts.ClassElement | ts.TypeElement)[] : []))
  return [...new Set(nodes.filter(node => !hidden(node) && !ts.isAccessor(node)).map(node => node.name!.getText()))].filter(member => !/Callback$|^observedAttributes$/.test(member))
}

function paramsOf(list: readonly ts.ParameterDeclaration[], own?: string): Param[] {
  return list.flatMap(({ name, type, questionToken }) => {
    const label = ts.isIdentifier(name) ? name.text : own ?? 'options'
    if (type && ts.isTypeLiteralNode(type)) {
      return type.members.map(member => ({
        name: `${label}.${member.name!.getText()}`, type: text((member as ts.PropertySignature).type!), optional: Boolean(questionToken || (member as ts.PropertySignature).questionToken),
      }))
    }
    return [{ name: label, type: type ? text(type) : 'unknown', optional: Boolean(questionToken) }]
  })
}

/** A function, or a method such as Character.play. */
export function entry(of: string): Entry {
  if (/^(anr|ambit)_/.test(of)) return cFunction(of)
  const [name, member] = of.split('.')
  const nodes = (member
    ? find(name).flatMap(node => (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ? [...node.members] as ts.Node[] : []))
      .filter(node => (node as ts.ClassElement).name?.getText() === member)
    : find(name)) as (ts.SignatureDeclaration & { name?: ts.Node; type?: ts.TypeNode })[]
  if (!nodes.length) throw new Error(`there is no ${of}`)
  const code = nodes.map(node => {
    const fixed = ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.StaticKeyword) ? `${name}.` : ''
    const params = node.parameters.map(p => `${ts.isIdentifier(p.name) ? p.name.text : 'view'}${p.questionToken ? '?' : ''}: ${text(p.type!)}`)
    const line = `${fixed}${node.name!.getText()}(${params.join(', ')}): ${text(node.type!)}`
    return line.length <= 76 ? line : `${fixed}${node.name!.getText()}(\n${params.map(p => `  ${p},\n`).join('')}): ${text(node.type!)}`
  }).join('\n')
  const params = nodes.flatMap(node => paramsOf(node.parameters, 'view'))
  return { code, lang: 'ts', params: params.filter((p, i) => params.findIndex(other => other.name === p.name) === i) }
}

function merge(groups: Param[][], union: boolean): Param[] {
  const all = new Map<string, Param & { count: number }>()
  for (const group of groups) {
    for (const field of group) {
      const known = all.get(field.name)
      if (!known) all.set(field.name, { ...field, count: 1 })
      else all.set(field.name, { ...known, type: known.type === field.type ? known.type : `${known.type} | ${field.type}`, optional: known.optional || field.optional, count: known.count + 1 })
    }
  }
  return [...all.values()].map(({ count, ...field }) => ({ ...field, optional: field.optional || (union && count < groups.length) }))
}

function fieldsOf(node: ts.Node): Param[] {
  if (ts.isInterfaceDeclaration(node)) {
    const own = fieldsOfMembers(node.members)
    const more = (node.heritageClauses ?? []).flatMap(clause => clause.types.flatMap(type => fields(type.expression.getText())))
    return merge([more, own], false)
  }
  if (ts.isClassDeclaration(node)) {
    return node.members.filter(ts.isGetAccessor).map(get => {
      const set = node.members.find(other => ts.isSetAccessor(other) && other.name.getText() === get.name.getText())
      return { name: get.name.getText(), type: text(get.type!), optional: Boolean(set) }
    })
  }
  if (ts.isTypeAliasDeclaration(node)) return fieldsOf(node.type)
  if (ts.isTypeLiteralNode(node)) return fieldsOfMembers(node.members)
  if (ts.isParenthesizedTypeNode(node)) return fieldsOf(node.type)
  if (ts.isIntersectionTypeNode(node)) return merge(node.types.map(fieldsOf), false)
  if (ts.isUnionTypeNode(node)) return merge(node.types.map(fieldsOf), true)
  if (ts.isTypeReferenceNode(node)) {
    if (node.typeName.getText() !== 'Pick') return fields(node.typeName.getText())
    const [from, keys] = node.typeArguments!
    return fieldsOf(from).filter(field => keys.getText().includes(`'${field.name}'`))
  }
  throw new Error(`this has no fields: ${node.getText()}`)
}

const fieldsOfMembers = (list: ts.NodeArray<ts.TypeElement>) => list.filter(ts.isPropertySignature)
  .filter(member => member.type?.kind !== ts.SyntaxKind.NeverKeyword)
  .map(member => ({ name: ts.isStringLiteral(member.name) ? member.name.text : member.name.getText(), type: text(member.type!), optional: Boolean(member.questionToken) }))

export function fields(name: string): Param[] {
  if (/^(anr|ambit)_/.test(name)) return cFields(name)
  return find(name).flatMap(node => fieldsOf(node))
}

/** The words that a type like ErrorCode allows. */
export function values(name: string): string[] {
  if (/^(ANR|AMBIT)_/.test(name)) return cValues(name)
  const [node] = find(name)
  let type = (node as ts.TypeAliasDeclaration).type
  if (ts.isIndexedAccessTypeNode(type)) type = lists.get(/typeof (\w+)/.exec(type.getText())![1])!
  const parts = ts.isUnionTypeNode(type) ? type.types : ((ts.isTypeOperatorNode(type) ? type.type : type) as ts.TupleTypeNode).elements
  return parts.map(part => part.getText().slice(1, -1))
}

/** A type that is written in a line. */
export function alias(name: string): string {
  const [node] = find(name)
  return `type ${name} = ${text((node as ts.TypeAliasDeclaration).type)}`
}

const headers = new Map(HEADERS.map(name => [name, read(`runtime/crates/ambit-native/include/${name}`)]))
const plain = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '')
const FUNCTION = /^(?:ANR|AMBIT)_API ([\w ]+?) (\w+)\(([^)]*)\);/gm

export const cFunctions = (header: string) => [...plain(headers.get(header)!).matchAll(FUNCTION)].map(([, , name]) => name)

function cParam(declaration: string): Param {
  const [, type, name, size = ''] = /^(.*?[\s*])(\w+)(\[\d+\])?$/.exec(declaration.trim())!
  return { name, type: type.trim() + size, optional: false }
}

function cFunction(wanted: string): Entry {
  for (const source of headers.values()) {
    for (const [, type, name, list] of plain(source).matchAll(FUNCTION)) {
      if (name !== wanted) continue
      const params = list === 'void' ? [] : list.split(',').map(cParam)
      const line = `${type} ${name}(${list});`
      return { code: line.length <= 76 ? line : `${type} ${name}(\n${list.split(',').map(p => `  ${p.trim()}`).join(',\n')}\n);`, lang: 'c', params }
    }
  }
  throw new Error(`the headers have no ${wanted}`)
}

function cFields(name: string): Param[] {
  for (const source of headers.values()) {
    const body = new RegExp(`typedef struct ${name} \\{([^}]*)\\}`).exec(plain(source))?.[1]
    if (!body) continue
    return body.split(';').map(line => line.trim()).filter(Boolean).flatMap(line => {
      const [first, ...others] = line.split(',')
      const field = cParam(first)
      return [field, ...others.map(other => ({ ...field, name: other.trim() }))]
    })
  }
  throw new Error(`the headers have no struct ${name}`)
}

/** The enum that has this name in it, or with a name that is defined, every number the header defines. */
function cValues(name: string): string[] {
  for (const source of headers.values()) {
    const code = plain(source)
    for (const [, body] of code.matchAll(/enum \{([^}]*)\}/g)) {
      const names = [...body.matchAll(/(\w+)\s*=/g)].map(match => match[1])
      if (names.includes(name)) return names
    }
    const defined = [...code.matchAll(/^#define (\w+) [\d.]+u?$/gm)].map(match => match[1])
    if (defined.includes(name)) return defined
  }
  throw new Error(`the headers have no ${name}`)
}

/** The number behind a name of a header. */
export function cNumber(name: string): string {
  for (const source of headers.values()) {
    const found = new RegExp(`\\b${name}\\s*(?:=\\s*)?([\\d.]+)u?\\b`).exec(plain(source))
    if (found) return found[1]
  }
  return ''
}
