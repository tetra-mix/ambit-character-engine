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

test('size sets the CSS width and height, and style wins', () => {
  assert.equal(renderToString(createElement(AmbitCharacter, { src: '/a/character.json', size: 64, 'aria-label': 'Haru' })),
    '<canvas style="width:64px;height:64px" aria-label="Haru"></canvas>')
  assert.equal(renderToString(createElement(AmbitCharacter, { src: '/a/character.json', size: '4rem', style: { height: 10 } })),
    '<canvas style="width:4rem;height:10px"></canvas>')
})
