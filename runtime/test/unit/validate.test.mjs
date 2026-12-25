import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, open, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../../bin/validate.mjs', import.meta.url))
const MODELS = fileURLToPath(new URL('../../../3Dmodels/', import.meta.url))

function glb(materials) {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1])
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Part' }],
    meshes: [{ primitives: materials.map((_, i) => ({ attributes: { POSITION: 0, NORMAL: 1 }, material: i })) }],
    materials: materials.map(name => ({ name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } })),
    buffers: [{ byteLength: positions.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonChunk = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20)
  jsonChunk.set(text)
  const bin = new Uint8Array(positions.buffer)
  const out = new DataView(new ArrayBuffer(12 + 8 + jsonChunk.length + 8 + bin.length))
  out.setUint32(0, 0x46546c67, true)
  out.setUint32(4, 2, true)
  out.setUint32(8, out.byteLength, true)
  out.setUint32(12, jsonChunk.length, true)
  out.setUint32(16, 0x4e4f534a, true)
  new Uint8Array(out.buffer).set(jsonChunk, 20)
  out.setUint32(20 + jsonChunk.length, bin.length, true)
  out.setUint32(24 + jsonChunk.length, 0x004e4942, true)
  new Uint8Array(out.buffer).set(bin, 28 + jsonChunk.length)
  return new Uint8Array(out.buffer)
}

async function accessory(manifest, materials = ['Frame', 'Lens']) {
  const dir = await mkdtemp(join(tmpdir(), 'ace-validate-'))
  await mkdir(join(dir, 'pkg'))
  await writeFile(join(dir, 'pkg', 'model.glb'), glb(materials))
  await writeFile(join(dir, 'pkg', 'accessory.json'), JSON.stringify({ packageVersion: 2, kind: 'accessory', id: 'thing',
    model: './model.glb', ...manifest }))
  return join(dir, 'pkg', 'accessory.json')
}

function validate(...args) {
  return run(...args).then(({ code, stdout }) => ({ code, lines: stdout.trim().split('\n').filter(Boolean) }))
}

function run(...args) {
  return new Promise(done => execFile('node', [CLI, ...args], (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })))
}

async function character(extra = {}, model = glb(['Skin'])) {
  const dir = await mkdtemp(join(tmpdir(), 'ace-validate-'))
  await mkdir(join(dir, 'pkg'))
  await writeFile(join(dir, 'pkg', 'model.glb'), model)
  await writeFile(join(dir, 'pkg', 'character.json'), JSON.stringify({ packageVersion: 1, kind: 'character', id: 'c', model: './model.glb', ...extra }))
  return { dir, file: join(dir, 'pkg', 'character.json') }
}

const summary = ({ code, stdout }) => [code, ...JSON.parse(stdout).issues.map(i => `${i.severity} ${i.code}${i.path ? ` ${i.path}` : ''}`)]

test('the shipped accessories fit both test characters', async () => {
  for (const [name, character] of [['hat', 'round'], ['glasses', 'wide'], ['sunglasses', 'round'], ['headphones', 'wide']]) {
    assert.deepEqual(await validate(`${MODELS}accessories/${name}/accessory.json`, '--against', `${MODELS}test/${character}/character.json`),
      { code: 0, lines: [] })
  }
})

test('the Soft Boy package loads and fits all four shipped accessories', async () => {
  const boy = `${MODELS}boy/character.json`
  assert.deepEqual(await validate(boy), { code: 0, lines: [] })
  for (const name of ['hat', 'glasses', 'sunglasses', 'headphones']) {
    assert.deepEqual(await validate(`${MODELS}accessories/${name}/accessory.json`, '--against', boy),
      { code: 0, lines: [] })
  }
})

test('every problem is reported, with errors failing the command and warnings not', async () => {
  const bad = await accessory({ anchor: 'tail', dynamics: { frequency: 99 } }, ['Frame', 'Frame'])
  const result = await validate(bad)
  assert.equal(result.code, 1)
  assert.deepEqual(result.lines.map(line => line.split(':')[0]), ['error INVALID_ATTACHMENT', 'warning MATERIAL_DUPLICATED model'])

  const unfit = await accessory({ anchor: 'tail', fit: { measurement: 'tailLength', reference: 1, referenceHeight: 1 } }, ['Frame', 'Frame'])
  const against = await validate(unfit, '--against', `${MODELS}test/round/character.json`)
  assert.equal(against.code, 1)
  assert.deepEqual(against.lines.map(line => line.split(':')[0]),
    ['warning MATERIAL_DUPLICATED model', 'error UNKNOWN_ANCHOR anchor', 'warning MEASUREMENT_MISSING fit'])

  const warned = await accessory({ anchor: 'head' }, ['Frame', 'Frame'])
  assert.deepEqual(await validate(warned, '--against', `${MODELS}test/round/character.json`),
    { code: 0, lines: ['warning MATERIAL_DUPLICATED model: the model has more than one material Frame'] })
})

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url))
const DOLL = `${FIXTURES}packages/doll/character.json`

test('a part is checked alone and against the character that wears it', async () => {
  for (const name of ['hair-cap', 'hair-tall', 'eyes-round', 'eyes-flat']) {
    assert.deepEqual(await validate(`${FIXTURES}parts/${name}/part.json`, '--against', DOLL), { code: 0, lines: [] })
  }
  const other = await run(`${FIXTURES}parts/hair-other/part.json`, '--against', DOLL, '--format', 'json')
  assert.equal(JSON.parse(other.stdout).kind, 'part')
  assert.deepEqual(summary(other), [1, 'error INCOMPATIBLE_PART family'])
  const plain = await character()
  assert.deepEqual(summary(await run(`${FIXTURES}parts/hair-cap/part.json`, '--against', plain.file, '--format', 'json')), [1, 'error INCOMPATIBLE_PART'])

  const dir = await mkdtemp(join(tmpdir(), 'ace-validate-'))
  await writeFile(join(dir, 'model.glb'), glb(['Hair']))
  await writeFile(join(dir, 'part.json'), JSON.stringify({ packageVersion: 1, kind: 'part', id: 'odd', family: 'doll-v1', slot: 'tail',
    model: './model.glb', expressions: { blinkLeft: [{ node: 'Part', target: 'Blink' }] }, under: { scalp: { hide: ['Top'] } } }))
  assert.deepEqual(summary(await run(join(dir, 'part.json'), '--against', DOLL, '--format', 'json')),
    [1, 'warning BINDING_MISSING model', 'error INVALID_PACKAGE under.scalp', 'error INCOMPATIBLE_PART slot'])

  await writeFile(join(dir, 'part.json'), JSON.stringify({ packageVersion: 1, kind: 'part', id: 'odd', family: 'doll-v1', slot: 'hair',
    model: './model.glb', expressions: { wonder: [] } }))
  assert.deepEqual(summary(await run(join(dir, 'part.json'), '--against', DOLL, '--format', 'json')), [0, 'warning BINDING_MISSING expressions.wonder'])
})

test('the customization of a character is checked with it', async () => {
  assert.deepEqual(await validate(DOLL), { code: 0, lines: [] })
  const customization = { version: 1, family: 'c-v1', slots: {}, morphs: { wide: { target: 'Wide', min: -1, max: 1, measurements: { headWidth: 1 } } },
    materials: {} }
  const missing = await character({ packageVersion: 2, customization })
  assert.deepEqual(summary(await run(missing.file, '--format', 'json')), [0, 'warning MEASUREMENT_MISSING customization.morphs.wide.measurements'])
  const bad = await character({ packageVersion: 2, customization: { ...customization, version: 2 } })
  assert.deepEqual(summary(await run(bad.file, '--format', 'json')), [1, 'error INVALID_PACKAGE customization'])
})

test('a broken model, a bad config and a missing file are errors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ace-validate-'))
  await writeFile(join(dir, 'model.glb'), 'not a glb')
  await writeFile(join(dir, 'character.json'), JSON.stringify({ packageVersion: 1, kind: 'character', id: 'c', model: './model.glb',
    config: { version: 4, measurements: { eyeDistance: -1 } } }))
  const result = await validate(join(dir, 'character.json'))
  assert.equal(result.code, 1)
  assert.deepEqual(result.lines.map(line => line.split(':')[0]), ['error INVALID_CONFIG config', 'error INVALID_MODEL model'])
  assert.equal((await validate(join(dir, 'missing.json'))).lines[0].split(':')[0], 'error FETCH_FAILED')
})

test('--format json prints the report once, and the exit code is the same as for text', async () => {
  const good = await character()
  const fine = await run(good.file, '--format', 'json')
  assert.deepEqual([fine.code, JSON.parse(fine.stdout), fine.stderr], [0, { kind: 'character', issues: [] }, ''])
  const bad = await character({ config: { version: 9 } }, 'not a glb')
  for (const args of [['--format=json', bad.file], [bad.file, '--local-only', '--format', 'json']]) {
    assert.deepEqual(summary(await run(...args)), [1, 'error INVALID_CONFIG config', 'error INVALID_MODEL model'])
  }
  assert.deepEqual((await validate(bad.file)).lines.map(line => line.split(':')[0]), ['error INVALID_CONFIG config', 'error INVALID_MODEL model'])
})

test('wrong usage and a check that cannot be made exit with 2 and print no report', async () => {
  const { file } = await character()
  for (const args of [[], [file, file], [file, '--format', 'xml'], [file, '--format'], [file, '--against'], [file, '--quiet'],
    [file, '--format', 'json', '--format', 'text'], [file, '--against', file], [file, '--against', file, '--format', 'json']]) {
    const { code, stdout, stderr } = await run(...args)
    assert.deepEqual([code, stdout, stderr !== ''], [2, '', true], args.join(' '))
  }
})

test('--local-only reads the directory of the input and nothing else', async () => {
  const { dir, file } = await character()
  await writeFile(join(dir, 'outside.glb'), glb(['Skin']))
  await symlink(join(dir, 'outside.glb'), join(dir, 'pkg', 'linked.glb'))
  await symlink('model.glb', join(dir, 'pkg', 'alias.glb'))
  await writeFile(join(dir, 'pkg', 'fake.wasm'), 'x')
  const manifest = async (name, model) => {
    await writeFile(join(dir, 'pkg', name), JSON.stringify({ packageVersion: 1, kind: 'character', id: 'c', model }))
    return join(dir, 'pkg', name)
  }
  assert.deepEqual(summary(await run(file, '--local-only', '--format', 'json')), [0])
  assert.deepEqual(summary(await run(await manifest('alias.json', './alias.glb'), '--local-only', '--format', 'json')), [0])
  const linked = await manifest('linked.json', './linked.glb')
  assert.deepEqual(summary(await run(linked, '--local-only', '--format', 'json')), [1, 'error FETCH_FAILED model'])
  assert.deepEqual(summary(await run(linked, '--format', 'json')), [0], 'links are followed without the option')

  const legacy = join(dir, 'pkg', 'accessory.json')
  await writeFile(legacy, JSON.stringify({ version: 1, id: 'a', model: '../outside.glb', anchor: 'head' }))
  assert.deepEqual(summary(await run(legacy, '--local-only', '--format', 'json')), [1, 'error FETCH_FAILED model'])

  const worn = await accessory({ anchor: 'head' })
  assert.deepEqual(summary(await run(worn, '--against', file, '--local-only', '--format', 'json')), [1, 'error UNKNOWN_ANCHOR anchor'])

  let requests = 0
  const server = createServer((_, res) => { requests++; res.end() })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  try {
    const remote = await run(`http://127.0.0.1:${server.address().port}/character.json`, '--local-only', '--format', 'json')
    assert.deepEqual([...summary(remote), requests], [1, 'error FETCH_FAILED', 0])
  } finally {
    server.close()
  }
})

test('a file over the limit is refused before it is read', async () => {
  const { dir, file } = await character()
  const big = await open(join(dir, 'pkg', 'model.glb'), 'w')
  await big.truncate(256 * 1024 * 1024 + 1)
  await big.close()
  assert.deepEqual(summary(await run(file, '--format', 'json')), [1, 'error UNSUPPORTED_MODEL model'])
})

test('over HTTP a redirect must stay in the package, and a body without a length is cut at the limit', async () => {
  const text = (model, extra) => JSON.stringify({ packageVersion: 1, kind: 'character', id: 'c', model, ...extra })
  const files = {
    '/pkg/good.json': text('./moved.glb'), '/pkg/model.glb': glb(['Skin']), '/other/model.glb': glb(['Skin']),
    '/pkg/leaves.json': text('./gone.glb'), '/other/character.json': text('./model.glb'), '/pkg/config.json': text('./model.glb', { config: './endless' }),
  }
  const moved = { '/pkg/moved.glb': '/pkg/model.glb', '/pkg/gone.glb': '/other/model.glb', '/pkg/character.json': '/other/character.json' }
  let sent = 0
  const server = createServer((req, res) => {
    if (moved[req.url]) return res.writeHead(302, { location: moved[req.url] }).end()
    if (files[req.url]) return res.end(files[req.url])
    if (req.url !== '/pkg/endless') return res.writeHead(404).end()
    const chunk = Buffer.alloc(64 * 1024, 32)
    const more = () => { while (!res.destroyed && res.write(chunk)) sent += chunk.length }
    res.on('drain', more)
    more()
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  try {
    const check = async name => summary(await run(`http://127.0.0.1:${server.address().port}/pkg/${name}`, '--format', 'json'))
    assert.deepEqual(await check('good.json'), [0])
    assert.deepEqual(await check('leaves.json'), [1, 'error INVALID_PACKAGE model'])
    assert.deepEqual(await check('character.json'), [1, 'error INVALID_PACKAGE'])
    assert.deepEqual(await check('config.json'), [1, 'error INVALID_CONFIG config'])
    assert.ok(sent < 64 * 1024 * 1024, `${sent} bytes were sent`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
