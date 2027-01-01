import type { Character, Options } from 'ambit-character'
import type { Panel } from './panel'

export interface Demo {
  /** Paths are relative to 3Dmodels/. */
  options(models: string): Omit<Options, 'canvas' | 'model' | 'config'> & { package: string }
  setup(character: Character, panel: Panel, models: string): void | Promise<void>
}

const demos = import.meta.glob<{ default: Demo }>('./live/*.ts')

class DemoElement extends HTMLElement {
  #character: Character | undefined
  #watcher: IntersectionObserver | undefined

  connectedCallback() {
    this.#watcher = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      this.#watcher!.disconnect()
      this.#start().catch(error => this.#fail(error))
    }, { rootMargin: '300px' })
    this.#watcher.observe(this)
  }

  disconnectedCallback() {
    this.#watcher?.disconnect()
    this.#character?.destroy()
    this.#character = undefined
  }

  async #start() {
    const [{ default: demo }, { Character }, { Panel }] = await Promise.all([
      demos[`./live/${this.dataset.name}.ts`](), import('ambit-character'), import('./panel'),
    ])
    const models = `${this.dataset.base!.replace(/\/?$/, '/')}3Dmodels/`
    const canvas = this.querySelector('canvas')!
    const character = await Character.create({ ...demo.options(models), canvas } as Options)
    if (!this.isConnected) return character.destroy()
    this.#character = character
    const code = this.querySelector<HTMLElement>('.call')!
    await demo.setup(character, new Panel(this.querySelector('.controls')!, code, error => this.#fail(error)), models)
    this.querySelector<HTMLElement>('.status')!.hidden = true
    this.dataset.state = 'ready'
  }

  #fail(error: unknown) {
    console.error(error)
    const status = this.querySelector<HTMLElement>('.status')!
    const unsupported = (error as { code?: string }).code === 'WEBGL_UNAVAILABLE'
    status.textContent = unsupported
      ? 'このブラウザでは表示できません。WebGPU か WebGL2 が必要です。'
      : 'この例を読み込めませんでした。ページを読み込み直してください。'
    status.hidden = false
    this.dataset.state ??= 'failed'
  }
}

customElements.define('ambit-demo', DemoElement)
