import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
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
  return new Promise(done => execFile('node', [CLI, ...args], (error, stdout) =>
    done({ code: error ? error.code : 0, lines: stdout.trim().split('\n').filter(Boolean) })))
}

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
