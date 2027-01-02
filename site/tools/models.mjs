import { cp, mkdir, rm } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { CAST } from '../src/demos/cast.ts'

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
        const faces = new URL('faces/', PUBLIC)
        await mkdir(faces, { recursive: true })
        // Four in a row, each from the front and from the side.
        await Promise.all(CAST.map(([id], i) => sharp(fileURLToPath(new URL('human/Preview.png', MODELS)))
          .extract({ left: 40 + Math.round(439.4 * (i % 4)), top: 103 + 248 * Math.floor(i / 4), width: 184, height: 184 })
          .webp({ quality: 88 }).toFile(fileURLToPath(new URL(`${id}.webp`, faces)))))
        await cp(fileURLToPath(new URL('human/Preview.png', MODELS)), fileURLToPath(new URL('og.png', PUBLIC)))
      },
    },
  }
}
