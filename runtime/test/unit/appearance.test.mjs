import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseCustomization } from '../../dist/customization.js'
import { parseCatalog, parsePartManifest } from '../../dist/package.js'
import { PartLibrary, checkPreset, listParts, renumber } from '../../dist/parts.js'

const base = 'https://cdn.example.com/'
const fixtures = new URL('../fixtures/', import.meta.url)
const json = path => JSON.parse(readFileSync(new URL(path, fixtures), 'utf8'))
const custom = parseCustomization(json('packages/doll/customization.json'), 'doll')
const rejects = (fn, code, message) => assert.throws(fn, error => error.code === code && (!message || message.test(error.message)))

globalThis.document = { baseURI: base }
let requests = []
globalThis.fetch = async (url, { signal } = {}) => {
  requests.push(String(url).slice(base.length))
  await new Promise(done => setTimeout(done))
  signal?.throwIfAborted()
  try {
    const response = new Response(readFileSync(new URL(String(url).slice(base.length), fixtures)))
    Object.defineProperty(response, 'url', { value: String(url) })
    return response
  } catch {
    return new Response(null, { status: 404 })
  }
}

test('a customization gets its defaults', () => {
  assert.equal(custom.family, 'doll-v1')
  assert.deepEqual(custom.slots.hair, { name: 'Hair', default: 'hair-cap', required: false })
  assert.equal(custom.morphs.faceWidth.default, 0)
  assert.deepEqual(custom.materials.iris.swatches, [])
})

const changed = change => {
  const value = json('packages/doll/customization.json')
  change(value)
  return value
}
const bad = {
  'a newer version': c => { c.version = 2 },
  'an unknown key': c => { c.bones = {} },
  'no family': c => { delete c.family },
  'a required slot without a default': c => { c.slots.eyes.default = null },
  'an empty range': c => { c.morphs.faceWidth.min = 1 },
  'a default out of range': c => { c.morphs.faceWidth.default = 2 },
  'two morphs with one target': c => { c.morphs.again = { target: 'FaceWidth' } },
  'two keys for one material': c => { c.materials.again = { material: 'Skin' } },
  'a swatch that is not a color': c => { c.materials.skin.swatches = ['red'] },
  'a color for a slot it does not have': c => { c.materials.skin.slot = 'tail' },
  'a preset with an unknown morph': c => { c.presets.wide.morphs.nose = 1 },
  'a preset out of range': c => { c.presets.wide.morphs.faceWidth = 1.5 },
}
for (const [name, change] of Object.entries(bad)) {
  test(`a customization with ${name} is rejected`, () => rejects(() => parseCustomization(changed(change), 'doll'), 'INVALID_PACKAGE'))
}

test('a part manifest is read, and its files stay in its directory', () => {
  const url = new URL(`${base}parts/hair-tall/part.json`)
  const part = parsePartManifest(json('parts/hair-tall/part.json'), url)
  assert.equal(part.revision, 3)
  assert.equal(part.model, `${base}parts/hair-tall/model.glb`)
  assert.deepEqual(part.under, [{ place: 'scalp', hide: ['Hair'], show: ['HairUnderHat'] }])
  assert.deepEqual(parsePartManifest({ ...json('parts/hair-tall/part.json'), raise: { head: 0.5 } }, url).raise, [['head', 0.5]])
  for (const change of [{ model: '../x.glb' }, { revision: 1.5 }, { revision: 0 }, { slot: undefined }, { under: { scalp: { fold: [] } } }, { raise: { head: 'high' } },
    { expressions: { 'a smile!': [] } }, { kind: 'accessory' }]) {
    rejects(() => parsePartManifest({ ...json('parts/hair-tall/part.json'), ...change }, url), 'INVALID_PACKAGE')
  }
})

test('the expressions of a part get the numbers of the character', () => {
  const wink = [{ node: 'Eye.L', target: 'Blink' }]
  const part = parsePartManifest({ ...json('parts/eyes-round/part.json'), expressions: { shout: wink, wonder: wink, blinkRight: wink } },
    new URL(`${base}parts/eyes-round/part.json`))
  assert.deepEqual(part.bindings.map(b => b.face), [1, 4, 5])
  const { bindings, unknown } = renumber(part, ['wonder', 'pout'])
  assert.deepEqual([bindings.map(b => b.face), unknown], [[1, 4], ['shout']])
})

test('a catalog cannot point outside its directory', () => {
  const url = new URL(`${base}models/catalog.json`)
  assert.equal(parseCatalog({ catalogVersion: 1, parts: { a: 'parts/a/part.json' } }, url).get('a').href, `${base}models/parts/a/part.json`)
  for (const path of ['../a.json', 'https://evil.example.com/part.json', 3]) {
    rejects(() => parseCatalog({ catalogVersion: 1, parts: { a: path } }, url), 'INVALID_PACKAGE')
  }
})

const preset = extra => ({ version: 2, characterId: 'doll', accessories: {}, ...extra })

test('a preset is checked before anything is loaded', () => {
  assert.deepEqual(checkPreset(custom, preset({ morphs: { faceWidth: -1 } })).morphs, { faceWidth: -1 })
  assert.deepEqual(checkPreset(custom, { version: 1, accessories: {} }).morphs, { faceWidth: 0 })
  for (const extra of [{ version: 3 }, { characterId: 'cat' }, { parts: { tail: null } }, { morphs: { nose: 1 } }, { morphs: { faceWidth: 1.01 } },
    { morphs: { faceWidth: NaN } }, { materials: { horn: {} } }, { materials: { skin: { color: 'red' } } }, { morphs: { toString: 1 } }]) {
    rejects(() => checkPreset(custom, preset(extra)), 'INVALID_APPEARANCE')
  }
  rejects(() => checkPreset(null, preset()), 'INVALID_APPEARANCE', /no customization/)
})

test('a look has the default parts where the preset says nothing, and the catalog is read once', async () => {
  requests = []
  const library = new PartLibrary('catalog.json')
  const { parts } = await library.prepare(custom, preset({ parts: { hair: 'hair-tall@2' } }))
  assert.equal(parts.get('hair').part.id, 'hair-tall')
  assert.equal(parts.get('hair').wanted, 2)
  assert.equal(parts.get('eyes').part.id, 'eyes-round')
  assert.equal(requests.filter(r => r === 'catalog.json').length, 1)
  requests = []
  await library.load(custom, 'hair', 'hair-tall')
  assert.deepEqual(requests, [])
})

test('a part that does not fit is refused', async () => {
  const library = new PartLibrary('catalog.json')
  await assert.rejects(library.load(custom, 'hair', 'eyes-flat'), { code: 'INCOMPATIBLE_PART' })
  await assert.rejects(library.load(custom, 'hair', 'hair-other'), { code: 'INCOMPATIBLE_PART' })
  await assert.rejects(library.load(custom, 'hair', 'hair-none'), { code: 'UNKNOWN_PART' })
  await assert.rejects(library.load(custom, 'eyes', null), { code: 'INVALID_APPEARANCE' })
  await assert.rejects(library.load(custom, 'hair', 'https://evil.example.com/part.json'), { code: 'INVALID_APPEARANCE' })
  assert.equal(await library.load(custom, 'hair', null), null)
  await assert.rejects(new PartLibrary(undefined).load(custom, 'hair', 'hair-cap'), { code: 'UNKNOWN_PART', message: /no catalog/ })
})

test('the parts of a catalog are listed for an editor', async () => {
  const parts = await listParts('catalog.json')
  assert.deepEqual(parts.find(p => p.id === 'hair-cap'),
    { id: 'hair-cap', revision: 1, name: 'Cap', family: 'doll-v1', slot: 'hair', url: `${base}parts/hair-cap/part.json` })
})
