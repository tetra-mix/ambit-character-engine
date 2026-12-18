import { Character as Real, CharacterError } from '/runtime/dist/index.js'

window.lifecycle = { created: 0, destroyed: 0, loads: 0 }

export class Character {
  static async create(options) {
    const c = await Real.create(options)
    window.lifecycle.created++
    const destroy = c.destroy.bind(c)
    let done = false
    c.destroy = () => {
      if (!done) window.lifecycle.destroyed++
      done = true
      destroy()
    }
    for (const name of ['loadModel', 'loadPackage']) {
      const original = c[name].bind(c)
      c[name] = (...args) => {
        window.lifecycle.loads++
        return original(...args)
      }
    }
    return c
  }
}

export { CharacterError }
