import type { Customization, CustomizationMaterial, CustomizationMorph, PartInfo } from 'ambit-character'
import { Ban, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Accessory, Data } from './data'
import { idOf, type Look } from './look'
import { Thumbnail, type useStudio } from './thumbnails'

export const FACE = 'face'
export const EXTRAS = 'extras'
const ACCESSORY_SLOTS: Record<string, string> = { headwear: '頭', eyewear: 'メガネ', neckwear: '首' }

export type Change = (key: string, change: (look: Look) => Look) => void
interface Props {
  tab: string
  custom: Customization
  data: Data
  look: Look
  change: Change
  studio: ReturnType<typeof useStudio>
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _, ...rest } = record
  return rest
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  )
}

function Choice({ selected, choose, name, children }: { selected: boolean; choose: () => void; name: string; children?: ReactNode }) {
  return (
    <button className="choice" aria-pressed={selected} onClick={choose}>
      {children}
      <span>{name}</span>
    </button>
  )
}

const none = (
  <span className="thumbnail">
    <Ban size={26} strokeWidth={1.6} />
  </span>
)

function Color({ id, material, look, change }: { id: string; material: CustomizationMaterial; look: Look; change: Change }) {
  const name = material.name ?? id
  const value = look.materials[id]?.color
  const set = (color: string) =>
    change(`color.${id}`, (l) => ({ ...l, materials: { ...l.materials, [id]: { ...l.materials[id], color } } }))
  return (
    <Section title={`${name}の色`}>
      <div className="swatches">
        {material.swatches.map((c) => (
          <button key={c} style={{ backgroundColor: c }} title={c} aria-label={`${name}の色 ${c}`} aria-pressed={c === value} onClick={() => set(c)} />
        ))}
        <label className="custom" title="好きな色">
          <input type="color" aria-label={`${name}の好きな色`} value={value ?? material.swatches[0] ?? '#888888'} onChange={(e) => set(e.target.value)} />
        </label>
        <button
          className="reset"
          aria-label={`${name}の色をもとに戻す`}
          title="もとの色"
          disabled={!look.materials[id]}
          onClick={() => change(`color.${id}.reset`, (l) => ({ ...l, materials: without(l.materials, id) }))}
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </Section>
  )
}

function Slider({ id, morph, look, change }: { id: string; morph: CustomizationMorph; look: Look; change: Change }) {
  const value = look.morphs[id] ?? morph.default
  const name = morph.name ?? id
  return (
    <div className="slider">
      <label htmlFor={`morph-${id}`}>{name}</label>
      <input
        id={`morph-${id}`}
        type="range"
        min={morph.min}
        max={morph.max}
        step={0.01}
        value={value}
        onChange={(e) => {
          const next = e.target.valueAsNumber
          change(`morph.${id}`, (l) => ({ ...l, morphs: next === morph.default ? without(l.morphs, id) : { ...l.morphs, [id]: next } }))
        }}
      />
      <output htmlFor={`morph-${id}`}>{Math.round(value * 100)}</output>
      <button
        className="reset"
        aria-label={`${name}をもとに戻す`}
        disabled={value === morph.default}
        onClick={() => change(`morph.${id}.reset`, (l) => ({ ...l, morphs: without(l.morphs, id) }))}
      >
        <RotateCcw size={16} />
      </button>
    </div>
  )
}

/** The colors and morphs that belong to a slot, or those that belong to none. */
function Adjust({ slot, custom, look, change }: Pick<Props, 'custom' | 'look' | 'change'> & { slot: string | undefined }) {
  const morphs = Object.entries(custom.morphs).filter(([, m]) => m.slot === slot)
  return (
    <>
      {Object.entries(custom.materials)
        .filter(([, m]) => m.slot === slot)
        .map(([id, material]) => (
          <Color key={id} {...{ id, material, look, change }} />
        ))}
      {morphs.length > 0 && (
        <Section title="形の調整">
          {morphs.map(([id, morph]) => (
            <Slider key={id} {...{ id, morph, look, change }} />
          ))}
        </Section>
      )}
    </>
  )
}

function Parts({ slot, custom, data, look, change, studio }: Props & { slot: string }) {
  const { name = slot, required } = custom.slots[slot]
  const current = idOf(look.parts[slot] ?? null)
  const set = (part: string | null) => change(`part.${slot}.${part}`, (l) => ({ ...l, parts: { ...l.parts, [slot]: part } }))
  const parts: PartInfo[] = data.parts.filter((p) => p.slot === slot && p.family === custom.family)
  return (
    <Section title={name}>
      <div className="choices">
        {!required && (
          <Choice name="なし" selected={current === null} choose={() => set(null)}>
            {none}
          </Choice>
        )}
        {parts.map((part) => (
          <Choice key={part.id} name={part.name ?? part.id} selected={current === part.id} choose={() => set(part.id)}>
            <Thumbnail studio={studio} part={part} />
          </Choice>
        ))}
      </div>
    </Section>
  )
}

function sameMorphs(custom: Customization, a: Record<string, number>, b: Record<string, number>) {
  return Object.entries(custom.morphs).every(([k, m]) => m.slot !== undefined || (a[k] ?? m.default) === (b[k] ?? m.default))
}

function Faces({ custom, look, change }: Props) {
  const presets = Object.entries(custom.presets)
  if (!presets.length) return null
  return (
    <Section title="顔の形">
      <div className="chips">
        {presets.map(([id, { name = id, morphs }]) => (
          <button key={id} aria-pressed={sameMorphs(custom, morphs, look.morphs)} onClick={() => change(`preset.${id}`, (l) => ({ ...l, morphs }))}>
            {name}
          </button>
        ))}
      </div>
    </Section>
  )
}

function Extras({ data, look, change }: Props) {
  const slots = [...new Set(data.accessories.map((a) => a.slot))]
  const set = (slot: string, a: Accessory | null) =>
    change(`accessory.${slot}.${a?.id}`, (l) => ({
      ...l,
      accessories: a ? { ...l.accessories, [slot]: { asset: a.id } } : without(l.accessories, slot),
    }))
  return slots.map((slot) => (
    <Section key={slot} title={ACCESSORY_SLOTS[slot] ?? slot}>
      <div className="chips">
        <button aria-pressed={!look.accessories[slot]} onClick={() => set(slot, null)}>
          なし
        </button>
        {data.accessories
          .filter((a) => a.slot === slot)
          .map((a) => (
            <button key={a.id} aria-pressed={look.accessories[slot]?.asset === a.id} onClick={() => set(slot, a)}>
              {a.name}
            </button>
          ))}
      </div>
    </Section>
  ))
}

export function Panel(props: Props) {
  const { tab } = props
  if (tab === EXTRAS) return <Extras {...props} />
  if (tab === FACE) {
    return (
      <>
        <Faces {...props} />
        <Adjust {...props} slot={undefined} />
      </>
    )
  }
  return (
    <>
      <Adjust {...props} slot={tab} />
      <Parts {...props} slot={tab} />
    </>
  )
}
