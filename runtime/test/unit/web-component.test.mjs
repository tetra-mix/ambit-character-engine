import assert from 'node:assert/strict'
import { test } from 'node:test'

test('the web component module loads on a server and registering does nothing there', async () => {
  assert.equal(typeof globalThis.HTMLElement, 'undefined')
  const { AmbitCharacterElement, defineAmbitCharacter } = await import('../../dist/web-component.js')
  defineAmbitCharacter()
  assert.deepEqual(AmbitCharacterElement.observedAttributes, ['src', 'catalog', 'activity', 'paused', 'fps', 'size'])
})
