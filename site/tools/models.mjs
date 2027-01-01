import { cp, rm } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const MODELS = new URL('../../3Dmodels/', import.meta.url)
const PUBLIC = new URL('../public/', import.meta.url)

/** Puts the packages that the live examples load where the site serves them from. */
export function models() {
  const wanted = path => basename(path) !== 'generator' && ['', '.json', '.glb'].includes(extname(path))
  return {
    name: 'ambit-models',
    hooks: {
      async 'astro:config:setup'() {
        const to = new URL('3Dmodels/', PUBLIC)
        await rm(to, { recursive: true, force: true })
        for (const name of ['boy', 'human', 'parts', 'accessories', 'catalog.json']) {
          await cp(fileURLToPath(new URL(name, MODELS)), fileURLToPath(new URL(name, to)), { recursive: true, filter: wanted })
        }
        await cp(fileURLToPath(new URL('human/Preview.png', MODELS)), fileURLToPath(new URL('og.png', PUBLIC)))
      },
    },
  }
}
