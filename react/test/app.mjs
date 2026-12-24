import { StrictMode, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { AmbitCharacter } from '../dist/index.js'

let root = null
window.ref = createRef()
window.errors = []
window.events = []
window.readyCount = 0
window.render = props => (root ??= createRoot(document.getElementById('root'))).render(createElement(StrictMode, null, createElement(AmbitCharacter, {
  ref: window.ref,
  style: { width: 256, height: 256, display: 'block' },
  onError: e => window.errors.push(e.code ?? e.name),
  onEvent: e => window.events.push(e),
  onReady: c => {
    window.readyCount++
    window.atReady = { ref: window.ref.current === c, accessories: c.accessories.list().length, profile: c.getProfile() }
  },
  ...props,
})))
window.unmount = () => {
  root?.unmount()
  root = null
}
window.appReady = true
