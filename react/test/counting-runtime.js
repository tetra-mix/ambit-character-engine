import { Character } from '/runtime/dist/index.js'

window.lifecycle = { created: 0, destroyed: 0, loads: 0 }

// The session calls Character.create itself, so the counters go on the class it uses.
const create = Character.create
Character.create = async options => {
  const c = await create.call(Character, options)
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

export * from '/runtime/dist/index.js'
