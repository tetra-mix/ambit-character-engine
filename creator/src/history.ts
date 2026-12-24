import { useCallback, useReducer } from 'react'

const MAX_STEPS = 100
/** Changes of the same thing within this time are one step, so that a drag of a slider is undone at once. */
const JOIN_MS = 800

export interface History<T> {
  past: T[]
  present: T
  future: T[]
  last?: { key: string; at: number }
}

export type Action<T> =
  | { type: 'change'; key: string; at: number; change: (value: T) => T }
  | { type: 'start'; value: T }
  | { type: 'undo' }
  | { type: 'redo' }

export function step<T>(h: History<T>, action: Action<T>): History<T> {
  if (action.type === 'start') return { past: [], present: action.value, future: [] }
  if (action.type === 'undo') {
    if (!h.past.length) return h
    return { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future] }
  }
  if (action.type === 'redo') {
    if (!h.future.length) return h
    return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
  }
  const { key, at, change } = action
  const present = change(h.present)
  if (JSON.stringify(present) === JSON.stringify(h.present)) return h
  const joined = h.last?.key === key && at - h.last.at < JOIN_MS
  return { past: joined ? h.past : [...h.past, h.present].slice(-MAX_STEPS), present, future: [], last: { key, at } }
}

export function useHistory<T>(initial: T) {
  const [state, dispatch] = useReducer(step<T>, { past: [], present: initial, future: [] })
  return {
    value: state.present,
    change: useCallback((key: string, change: (value: T) => T) => dispatch({ type: 'change', key, at: Date.now(), change }), []),
    /** Forgets all steps. */
    start: useCallback((value: T) => dispatch({ type: 'start', value }), []),
    undo: useCallback(() => dispatch({ type: 'undo' }), []),
    redo: useCallback(() => dispatch({ type: 'redo' }), []),
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  }
}
