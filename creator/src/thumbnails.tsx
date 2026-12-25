import { Character, type Customization, type PartInfo } from 'ambit-character'
import { useEffect, useRef, useState } from 'react'
import { initialLook } from './look'

/** Hair needs the whole head. Everything else sits on the face. */
const zoomOf = (slot: string) => (slot === 'hair' ? 1.15 : 1.7)

const frame = () => new Promise((done) => requestAnimationFrame(done))

/** Draws the parts one after another with a second, hidden character. */
class Studio {
  readonly #done = new Map<string, Promise<string>>()
  readonly #canvas = document.createElement('canvas')
  #character: Promise<Character> | undefined
  #tail: Promise<unknown> = Promise.resolve()
  #closed = false

  constructor(
    private readonly pkg: string,
    private readonly catalog: string,
    private readonly custom: Customization,
  ) {
    this.#canvas.className = 'studio'
    this.#canvas.ariaHidden = 'true'
    document.body.append(this.#canvas)
  }

  picture(part: PartInfo): Promise<string> {
    if (part.thumbnail) return Promise.resolve(part.thumbnail)
    let picture = this.#done.get(part.id)
    if (!picture) {
      picture = this.#tail.then(() => this.#draw(part))
      // One that failed is tried again when it is asked for again.
      this.#tail = picture.catch(() => this.#done.delete(part.id))
      this.#done.set(part.id, picture)
    }
    return picture
  }

  close() {
    this.#closed = true
    this.#character?.then((c) => c.destroy(), () => {})
    this.#canvas.remove()
  }

  async #draw({ slot, id }: PartInfo): Promise<string> {
    if (this.#closed) throw new DOMException('closed', 'AbortError')
    this.#character ??= Character.create({ canvas: this.#canvas, package: this.pkg, catalog: this.catalog, autoPlay: false })
      .catch((error) => {
        this.#character = undefined
        throw error
      })
    const character = await this.#character
    const look = initialLook(this.custom)
    for (const [other, s] of Object.entries(this.custom.slots)) {
      if (other !== slot && slot !== 'hair' && !s.required) look.parts[other] = null
    }
    look.parts[slot] = id
    await character.appearance.apply(look)
    character.setView({ zoom: zoomOf(slot) })
    // The character draws in its own animation frame, which comes before this one. The picture is gone after it.
    await frame()
    await frame()
    character.setView({ zoom: zoomOf(slot) })
    await frame()
    return this.#canvas.toDataURL()
  }
}

export function useStudio(pkg: string, catalog: string, custom: Customization | null): Studio | null {
  const [studio, setStudio] = useState<Studio | null>(null)
  useEffect(() => {
    if (!custom) return
    const next = new Studio(pkg, catalog, custom)
    setStudio(next)
    return () => {
      next.close()
      setStudio(null)
    }
  }, [pkg, catalog, custom])
  return studio
}

export function Thumbnail({ studio, part }: { studio: Studio | null; part: PartInfo }) {
  const [src, setSrc] = useState<string>()
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!studio) return
    let current = true
    // Only what can be seen is loaded.
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      seen.disconnect()
      studio.picture(part).then((url) => current && setSrc(url), () => {})
    })
    seen.observe(box.current!)
    return () => {
      current = false
      seen.disconnect()
    }
  }, [studio, part])
  return (
    <span ref={box} className="thumbnail">
      {src && <img src={src} alt="" />}
    </span>
  )
}
