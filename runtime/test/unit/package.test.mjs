import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkFinalUrl, insidePackage, parseAccessoryManifest, parseCharacterManifest } from '../../dist/package.js'

const manifest = new URL('https://cdn.example.com/characters/boy/character.json')
const character = extra => ({ packageVersion: 1, kind: 'character', id: 'boy', model: './model.glb', ...extra })

test('references resolve against the manifest and stay in its directory', () => {
  assert.deepEqual(parseCharacterManifest(character({ config: './config.json' }), manifest), {
    id: 'boy',
    model: 'https://cdn.example.com/characters/boy/model.glb',
    config: 'https://cdn.example.com/characters/boy/config.json',
  })
  assert.equal(parseCharacterManifest(character({ model: 'parts/body.glb?v=2' }), manifest).model,
    'https://cdn.example.com/characters/boy/parts/body.glb?v=2')
  assert.equal(insidePackage('https://cdn.example.com/characters/boy-evil/model.glb', manifest), false)
  assert.equal(insidePackage('https://cdn.example.com/characters/boy/x/../model.glb', manifest), true)
})

const rejected = {
  'a parent directory': character({ model: '../dog/model.glb' }),
  'an encoded parent directory': character({ model: '%2e%2e/dog/model.glb' }),
  'another origin': character({ model: 'https://evil.example.com/model.glb' }),
  'a protocol-relative URL': character({ model: '//evil.example.com/model.glb' }),
  'a data URL': character({ model: 'data:model/gltf-binary;base64,AAAA' }),
  'a sibling directory with the same prefix': character({ model: '../boy-evil/model.glb' }),
  'a license file outside': character({ licenseFile: '../../LICENSE' }),
  'a missing model': character({ model: undefined }),
  'an unknown key': character({ scripts: [] }),
  'a wrong kind': { ...character(), kind: 'accessory' },
  'a newer packageVersion': { ...character(), packageVersion: 3 },
  'a customization at packageVersion 1': character({ customization: {} }),
  'a customization outside': { ...character({ customization: '../c.json' }), packageVersion: 2 },
  'an id with a slash': { ...character(), id: 'a/b' },
  'a config that is neither object nor path': character({ config: 3 }),
}

for (const [name, value] of Object.entries(rejected)) {
  test(`rejects ${name} as INVALID_PACKAGE`, () => {
    assert.throws(() => parseCharacterManifest(value, manifest), { name: 'CharacterError', code: 'INVALID_PACKAGE' })
  })
}

test('an accessory manifest becomes v0.2 asset options', () => {
  const url = new URL('https://cdn.example.com/acc/glasses/accessory.json')
  assert.deepEqual(parseAccessoryManifest({
    packageVersion: 1, kind: 'accessory', id: 'glasses', name: 'Glasses', model: './model.glb', anchor: 'face',
    slot: 'eyewear', followMode: 'rigid', license: 'CC-BY-4.0', licenseFile: './LICENSE',
  }, url), {
    id: 'glasses', model: 'https://cdn.example.com/acc/glasses/model.glb', anchor: 'face', slot: 'eyewear', followMode: 'rigid',
  })
})

test('a redirect out of the package directory is rejected', () => {
  checkFinalUrl('https://cdn.example.com/characters/boy/model.glb', manifest)
  checkFinalUrl('', manifest)
  assert.throws(() => checkFinalUrl('https://other.example.com/model.glb', manifest), { code: 'INVALID_PACKAGE' })
})

test('an accessory manifest at packageVersion 2 carries its fit and dynamics', () => {
  const pkg = new URL('https://cdn.example.com/accessories/glasses/accessory.json')
  const fit = { measurement: 'eyeDistance', reference: 342, referenceHeight: 969 }
  const base = { kind: 'accessory', id: 'glasses', model: './model.glb', anchor: 'face' }
  const dynamics = { maxAngle: 12 }
  assert.deepEqual(parseAccessoryManifest({ packageVersion: 2, ...base, fit, dynamics }, pkg), {
    id: 'glasses', model: 'https://cdn.example.com/accessories/glasses/model.glb', anchor: 'face', fit, dynamics,
  })
  assert.throws(() => parseAccessoryManifest({ packageVersion: 1, ...base, fit }, pkg), { code: 'INVALID_PACKAGE' })
  assert.throws(() => parseAccessoryManifest({ packageVersion: 1, ...base, dynamics }, pkg), { code: 'INVALID_PACKAGE' })
  assert.throws(() => parseAccessoryManifest({ packageVersion: 3, ...base }, pkg), { code: 'INVALID_PACKAGE' })
})
