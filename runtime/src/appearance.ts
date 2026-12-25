import type { Accessories } from './accessories.js'
import { encodeMaterial } from './materials.js'
import { checkPreset, checkStyle, own, renumber, type LoadedPart, type Outfit, type PartLibrary } from './parts.js'
import {
  CharacterError,
  type AppearanceController, type AppearancePreset, type AppearancePresetV2, type AppearanceStyle, type Customization, type MaterialOverride,
  type WarningCode,
} from './types.js'
import type { Runtime, Warning } from './wasm.js'

export type { Outfit } from './parts.js'

interface Worn {
  /** The ID with the revision. */
  reference: string
  handle: number
}
type Style = Pick<Outfit, 'morphs' | 'materials'>
type WornParts = Map<string, Worn | null>
export interface Ready { worn: WornParts; warnings: Warning[] }

export interface Host {
  alive(): void
  changed(): void
  warn(code: WarningCode, message: string): void
}

const abortError = (message: string) => new DOMException(message, 'AbortError')

/** Parts, morphs and colors. What is worn on top belongs to the accessory controller. */
export class Appearance implements AppearanceController {
  #custom: Customization | null = null
  #measurements: [string, number][] = []
  #worn: WornParts = new Map()
  #style: Style = { morphs: {}, materials: {} }
  /** The latest request for each slot. A later one replaces it. */
  readonly #pending = new Map<string, AbortController>()

  constructor(
    private readonly runtime: Runtime,
    private readonly accessories: Accessories,
    private library: PartLibrary,
    private readonly host: Host,
  ) {}

  export(): AppearancePreset
  export(options: { version: 1 }): AppearancePreset
  export(options: { version: 2 }): AppearancePresetV2
  export({ version }: { version: 1 | 2 } = { version: 1 }): AppearancePreset | AppearancePresetV2 {
    const { accessories } = this.accessories.exportAppearance()
    if (version === 1) return { version, accessories }
    if (version !== 2) throw new TypeError('version must be 1 or 2')
    return {
      version,
      characterId: this.#need().characterId,
      parts: Object.fromEntries([...this.#worn].map(([slot, worn]) => [slot, worn && worn.reference])),
      ...structuredClone(this.#style),
      accessories,
    }
  }

  async apply(preset: AppearancePreset | AppearancePresetV2): Promise<void> {
    this.host.alive()
    if (preset?.version !== 2) return this.accessories.applyAppearance(preset)
    const custom = this.#custom
    checkPreset(custom, preset)
    this.#plan(preset)
    const slots = Object.keys(custom!.slots)
    const abort = new AbortController()
    for (const slot of slots) this.#supersede(slot, abort)
    try {
      const outfit = await this.library.prepare(custom!, preset, abort.signal)
      abort.signal.throwIfAborted()
      this.host.alive()
      // The assets may have changed while the parts were loading.
      const plans = this.#plan(preset)
      const { worn, warnings } = this.load(outfit)
      this.#dress(worn, outfit)
      this.accessories.wear(plans)
      this.#report(warnings)
    } finally {
      this.#finish(abort)
    }
  }

  describe(): Customization | null {
    this.host.alive()
    return structuredClone(this.#custom)
  }

  async setPart(slot: string, part: string | null): Promise<void> {
    this.host.alive()
    const custom = this.#need()
    own(custom.slots, slot, 'slot')
    const abort = new AbortController()
    this.#supersede(slot, abort)
    try {
      const loaded = await this.library.load(custom, slot, part, abort.signal)
      abort.signal.throwIfAborted()
      this.host.alive()
      const { worn, warnings } = this.load({ parts: new Map([[slot, loaded]]) })
      this.#dress(new Map([...this.#worn, ...worn]), this.#style)
      this.#report(warnings)
    } finally {
      this.#finish(abort)
    }
  }

  setMorph(key: string, value: number): void {
    this.host.alive()
    this.setStyle({ morphs: { ...this.#style.morphs, [key]: value }, materials: this.#style.materials })
  }

  setMaterial(key: string, override: MaterialOverride | null): void {
    this.host.alive()
    own(this.#need().materials, key, 'material')
    const { [key]: _, ...others } = this.#style.materials
    this.setStyle({ morphs: this.#style.morphs, materials: override === null ? others : { ...others, [key]: override } })
  }

  setStyle(style: AppearanceStyle): void {
    this.host.alive()
    this.#dress(this.#worn, checkStyle(this.#need(), style))
  }

  /** Hands the parts to the runtime. They are not shown yet, and those that never are go away with the next call. */
  load({ parts }: { parts: ReadonlyMap<string, LoadedPart | null> }, expressions = this.runtime.ownExpressions): Ready {
    this.runtime.dropParts()
    const warnings: Warning[] = []
    const worn: WornParts = new Map()
    for (const [slot, loaded] of parts) {
      if (!loaded) {
        worn.set(slot, null)
        continue
      }
      const { part, bytes, wanted } = loaded
      const { bindings, unknown } = renumber(part, expressions)
      const out = this.runtime.loadPart(bytes, { bindings, under: part.under, raise: part.raise })
      if (!out.ok) throw new CharacterError(out.code, `the part ${part.id}: ${out.message}`)
      warnings.push(...out.warnings)
      for (const name of unknown) {
        warnings.push({ code: 'BINDING_MISSING', message: `the part ${part.id} moves with ${name}, an expression this character does not declare` })
      }
      if (wanted !== undefined) {
        warnings.push({ code: 'PART_REVISION', message: `the part ${part.id} is at revision ${part.revision}, not ${wanted}` })
      }
      worn.set(slot, { reference: `${part.id}@${part.revision}`, handle: out.handle })
    }
    return { worn, warnings }
  }

  /** For a new model. */
  reset(custom: Customization | null, measurements: [string, number][], library: PartLibrary, outfit: Outfit, ready: Ready) {
    this.library = library
    for (const abort of this.#pending.values()) abort.abort(abortError('The model was replaced.'))
    this.#pending.clear()
    this.#custom = custom
    this.#measurements = measurements
    this.#worn = new Map()
    this.#style = { morphs: {}, materials: {} }
    if (custom) this.#dress(ready.worn, outfit)
  }

  /** Puts on the accessories of a preset whose parts are already shown. */
  wear(preset: AppearancePreset | AppearancePresetV2) {
    this.accessories.wear(this.#plan(preset))
  }

  destroy() {
    for (const abort of this.#pending.values()) abort.abort(abortError('The character was destroyed.'))
  }

  #need(): Customization {
    if (!this.#custom) throw new CharacterError('INVALID_APPEARANCE', 'this character has no customization')
    return this.#custom
  }

  #plan(preset: AppearancePreset | AppearancePresetV2) {
    try {
      return this.accessories.planAppearance(preset.accessories)
    } catch (error) {
      if (!(error instanceof CharacterError)) throw error
      throw new CharacterError('INVALID_APPEARANCE', `the preset was rejected: ${error.message}`, { cause: error })
    }
  }

  #dress(worn: WornParts, { morphs, materials }: Style) {
    const custom = this.#need()
    const measurements = this.#measurements.map(([name, base]): [string, number] => {
      let value = base
      for (const [key, def] of Object.entries(custom.morphs)) {
        if (Object.hasOwn(def.measurements, name)) value += def.measurements[name] * morphs[key]
      }
      return [name, Math.max(value, 1e-3)]
    })
    const out = this.runtime.dress({
      parts: [...worn.values()].filter(part => part !== null).map(part => part.handle),
      shape: Object.entries(custom.morphs).map(([key, def]) => [def.target, morphs[key]]),
      colors: Object.entries(materials).map(([key, o]) => [custom.materials[key].material, encodeMaterial(o)]),
      measurements,
    })
    if (!out.ok) throw new CharacterError(out.code, out.message)
    this.#worn = worn
    this.#style = { morphs, materials }
    this.host.changed()
  }

  #report(warnings: Warning[]) {
    for (const { code, message } of warnings) this.host.warn(code, message)
  }

  #supersede(slot: string, abort: AbortController) {
    this.#pending.get(slot)?.abort(abortError(`A newer request for the part in ${slot} replaced this one.`))
    this.#pending.set(slot, abort)
  }

  #finish(abort: AbortController) {
    for (const [slot, other] of [...this.#pending]) {
      if (other === abort) this.#pending.delete(slot)
    }
  }
}
