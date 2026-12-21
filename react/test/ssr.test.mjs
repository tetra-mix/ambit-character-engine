import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { AmbitCharacter } from '../dist/index.js'

test('server rendering returns a canvas without touching the browser', () => {
  assert.equal(typeof globalThis.window, 'undefined')
  const html = renderToString(createElement(AmbitCharacter, {
    package: '/3Dmodels/boy/character.json', activity: 'Working', className: 'character', style: { width: 200 },
  }))
  assert.equal(html, '<canvas class="character" style="width:200px"></canvas>')
})
