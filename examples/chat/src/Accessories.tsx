import { useState } from 'react'
import { Ban, Check, RotateCcw } from 'lucide-react'
import { Haru } from './Haru'
import { colors, extras, frames, original, type Color, type Outfit } from './outfit'

function Item({ id }: { id: Outfit['frame'] | Outfit['extra'] }) {
  if (id === 'none') return <Ban size={26} strokeWidth={1.6} color="#9a99aa" />
  const dark = '#282733'
  return (
    <svg viewBox="0 0 72 48" aria-hidden="true" className="item-icon">
      {id === 'hat' ? (
        <>
          <path d="M17 7 Q36 2 55 7 L53 37H19Z" fill="currentColor" />
          <path d="M19 27H53V35H19Z" fill="#FFCF70" />
          <rect x="7" y="35" width="58" height="5" rx="2.5" fill="currentColor" />
        </>
      ) : id === 'headphones' ? (
        <>
          <path d="M12 34V28a24 24 0 0 1 48 0v6" stroke={dark} strokeWidth="5" fill="none" />
          {[7, 52].map((x) => (
            <g key={x}>
              <rect x={x} y="22" width="13" height="22" rx="6" fill="currentColor" />
              <rect x={x === 7 ? 16 : 51} y="22" width="5" height="22" rx="2" fill={dark} />
            </g>
          ))}
        </>
      ) : id === 'bow' ? (
        <>
          <path
            d="M36 21 14 11Q8 9 8 16V34Q8 39 14 37L36 27 58 37Q64 39 64 34V16Q64 9 58 11Z"
            fill="currentColor"
          />
          <rect
            x="30"
            y="17"
            width="12"
            height="14"
            rx="5"
            fill="currentColor"
            stroke="#0002"
            strokeWidth="2"
          />
        </>
      ) : (
        <g stroke="currentColor" strokeWidth="3.5" fill="none">
          <path d="M30 23Q36 18 42 23M3 21H7M65 21H69" strokeLinecap="round" />
          {[18, 54].map((x) =>
            id === 'square' ? (
              <path
                key={x}
                transform={'translate(' + x + ' 0)'}
                d="M-14 15Q-15 12 -10 12H11Q15 12 14 16L11 31Q10 35 6 35H-6Q-10 35 -11 31Z"
                fill="currentColor"
              />
            ) : (
              <circle key={x} cx={x} cy="24" r="12.5" fill={id === 'glasses' ? 'none' : dark} />
            ),
          )}
        </g>
      )}
    </svg>
  )
}

type GroupProps<T extends string> = {
  title: string
  options: Record<T, string>
  selected: T
  color: Color
  choose: (id: T) => void
  tint: (value: Color) => void
}
function Group<T extends Outfit['frame'] | Outfit['extra']>({
  title,
  options,
  selected,
  color,
  choose,
  tint,
}: GroupProps<T>) {
  return (
    <section aria-label={title}>
      <div className="group-title">
        <h3>{title}</h3>
        <div className="swatches" role="group" aria-label={title + 'の色'}>
          {(Object.keys(colors) as Color[]).map((c) => (
            <button
              key={c}
              type="button"
              title={colors[c]}
              aria-label={title + 'の色を' + colors[c] + 'にする'}
              disabled={selected === 'none'}
              aria-pressed={selected !== 'none' && c === color}
              style={{ backgroundColor: c }}
              onClick={() => tint(c)}
            />
          ))}
        </div>
      </div>
      <div className="items">
        {(Object.keys(options) as T[]).map((id) => (
          <button
            key={id}
            aria-pressed={selected === id}
            aria-label={title + '・' + options[id]}
            onClick={() => choose(id)}
          >
            <span style={{ color }}>
              <Item id={id} />
            </span>
            {options[id]}
            {selected === id && (
              <i>
                <Check size={12} strokeWidth={3} />
              </i>
            )}
          </button>
        ))}
      </div>
    </section>
  )
}

export function Accessories({ current, save }: { current: Outfit; save: (outfit: Outfit) => void }) {
  const [draft, setDraft] = useState(current)
  const [rendered, setRendered] = useState<Outfit | null>(null)
  return (
    <div className="accessories">
      <h2>アクセサリー</h2>
      <div className="try-on">
        <Haru activity="None" outfit={draft} onRendered={setRendered} />
      </div>
      <Group
        title="メガネ"
        options={frames}
        selected={draft.frame}
        color={draft.frameColor}
        choose={(frame) => setDraft({ ...draft, frame })}
        tint={(frameColor) => setDraft({ ...draft, frameColor })}
      />
      <Group
        title="小物"
        options={extras}
        selected={draft.extra}
        color={draft.extraColor}
        choose={(extra) => setDraft({ ...draft, extra })}
        tint={(extraColor) => setDraft({ ...draft, extraColor })}
      />
      <div className="outfit-actions">
        <button onClick={() => setDraft(original)}>
          <RotateCcw size={16} />
          リセット
        </button>
        <button className="save" disabled={draft !== rendered} onClick={() => save(draft)}>
          保存する
        </button>
      </div>
    </div>
  )
}
