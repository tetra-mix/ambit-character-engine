// Runs the same minute natively and in Wasm. Pictures may differ by 1e-4, because the two C libraries round differently.
// What happens, and when, may not differ.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const TOLERANCE = 1e-4
const at = path => fileURLToPath(new URL(path, import.meta.url))
const root = at('../../..')
const [native = at('../../build/native/parity_trace'), wasm = at('../../build/parity/parity_trace.cjs')] = process.argv.slice(2)

function trace(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim().split('\n')
}

let failed = false
for (const seed of ['1', '7', '20261224']) {
  const a = trace(native, [root, seed])
  const b = trace(process.execPath, [wasm, root, seed])
  let worst = 0
  let frames = 0
  let problem = a.length === b.length ? '' : `${a.length} lines against ${b.length}`
  for (let i = 0; i < a.length && !problem; i++) {
    if (a[i][0] !== 'v' || b[i][0] !== 'v') {
      if (a[i] !== b[i]) problem = `frame ${frames}: "${a[i].slice(0, 80)}" against "${b[i].slice(0, 80)}"`
      continue
    }
    frames++
    const x = a[i].split(' ').slice(1).map(Number)
    const y = b[i].split(' ').slice(1).map(Number)
    if (x.length !== y.length) problem = `frame ${frames}: ${x.length} values against ${y.length}`
    for (let k = 0; k < x.length && !problem; k++) {
      // The translation of an attachment is in the units of its GLB, so large numbers are compared by their size.
      const error = Math.abs(x[k] - y[k]) / Math.max(1, Math.abs(x[k]))
      if (!(error <= TOLERANCE)) problem = `frame ${frames}, value ${k}: ${x[k]} against ${y[k]}`
      worst = Math.max(worst, error)
    }
  }
  if (frames !== 3600 && !problem) problem = `${frames} frames`
  if (problem) failed = true
  console.log(problem ? `FAIL seed ${seed}: ${problem}` : `ok   seed ${seed}: ${frames} frames, ${worst.toExponential(1)} apart at most`)
}
process.exitCode = failed ? 1 : 0
