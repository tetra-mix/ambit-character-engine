type Choice = { label: string; title?: string; disabled?: boolean; color?: string; run(): unknown }

/** Makes the controls of a live example, and shows the code that the last one ran. */
export class Panel {
  constructor(private readonly root: HTMLElement, private readonly code: HTMLElement, private readonly fail: (error: unknown) => void) {}

  show(code: string) {
    this.code.hidden = false
    this.code.querySelector('code')!.textContent = code
  }

  /** With `pick`, the button that was pressed last stays marked. The number is the one marked at the start. */
  buttons(title: string, choices: Choice[], { pick, compact = false }: { pick?: number; compact?: boolean } = {}) {
    const group = this.#group(title)
    const row = group.appendChild(document.createElement('div'))
    row.className = compact ? 'choices compact' : 'choices'
    const buttons = choices.map((choice, i) => {
      const button = document.createElement('button')
      button.type = 'button'
      if (choice.color) {
        button.className = 'swatch'
        button.style.setProperty('--swatch', choice.color)
        button.ariaLabel = choice.label
      } else {
        button.textContent = choice.label
      }
      if (choice.title) button.title = choice.title
      button.disabled = choice.disabled ?? false
      if (pick !== undefined) button.ariaPressed = String(i === pick)
      button.onclick = () => {
        if (pick !== undefined) for (const other of buttons) other.ariaPressed = String(other === button)
        this.#run(choice.run)
      }
      return row.appendChild(button)
    })
    return {
      mark: (at: number) => buttons.forEach((b, i) => { b.ariaPressed = String(i === at) }),
    }
  }

  toggle(label: string, on: boolean, run: (on: boolean) => unknown) {
    const line = this.root.appendChild(document.createElement('label'))
    line.className = 'toggle'
    const box = line.appendChild(document.createElement('input'))
    box.type = 'checkbox'
    box.checked = on
    line.append(label)
    box.onchange = () => this.#run(() => run(box.checked))
  }

  slider(label: string, [min, max, value]: [number, number, number], run: (value: number) => unknown) {
    const line = this.root.appendChild(document.createElement('label'))
    line.className = 'slider'
    const name = line.appendChild(document.createElement('span'))
    name.textContent = label
    const input = line.appendChild(document.createElement('input'))
    Object.assign(input, { type: 'range', min, max, step: 0.05 })
    input.value = String(value)
    const output = line.appendChild(document.createElement('output'))
    output.textContent = String(value)
    input.oninput = () => {
      output.textContent = input.value
      this.#run(() => run(Number(input.value)))
    }
    return (next: number) => {
      input.value = String(next)
      output.textContent = input.value
    }
  }

  log(title: string) {
    const list = this.#group(title).appendChild(document.createElement('ol'))
    list.className = 'log'
    return (text: string) => {
      const line = document.createElement('li')
      line.textContent = text
      list.prepend(line)
      while (list.children.length > 6) list.lastChild!.remove()
    }
  }

  async #run(run: () => unknown) {
    try {
      await run()
    } catch (error) {
      // A newer choice replaced this one.
      if ((error as Error).name !== 'AbortError') this.fail(error)
    }
  }

  #group(title: string) {
    const group = this.root.appendChild(document.createElement('fieldset'))
    group.appendChild(document.createElement('legend')).textContent = title
    return group
  }
}
