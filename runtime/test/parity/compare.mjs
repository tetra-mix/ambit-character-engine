// Runs the same minute natively and in Wasm. Pictures may differ by 1e-4, because the C libraries round differently.
// What happens, and when, may not differ.
//
//   node compare.mjs                       the native build against the Wasm build
//   node compare.mjs a.txt b.txt [c.txt…]  traces saved on several systems, each against the first
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const TOLERANCE = 1e-4
const at = path => fileURLToPath(new URL(path, import.meta.url))
const lines = text => text.trim().split(/\r?\n/)

function difference(a, b) {
  let worst = 0
  let frames = 0
  if (a.length !== b.length) return { problem: `${a.length} lines against ${b.length}` }
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== 'v' || b[i][0] !== 'v') {
      if (a[i] !== b[i]) return { problem: `frame ${frames}: "${a[i].slice(0, 80)}" against "${b[i].slice(0, 80)}"` }
      continue
    }
    frames++
    const x = a[i].split(' ').slice(1).map(Number)
    const y = b[i].split(' ').slice(1).map(Number)
    if (x.length !== y.length) return { problem: `frame ${frames}: ${x.length} values against ${y.length}` }
    for (let k = 0; k < x.length; k++) {
      // The translation of an attachment is in the units of its GLB, so large numbers are compared by their size.
      const error = Math.abs(x[k] - y[k]) / Math.max(1, Math.abs(x[k]))
      if (!(error <= TOLERANCE)) return { problem: `frame ${frames}, value ${k}: ${x[k]} against ${y[k]}` }
      worst = Math.max(worst, error)
    }
  }
  return frames === 3600 ? { worst } : { problem: `${frames} frames` }
}

function report(name, { problem, worst }) {
  if (problem) process.exitCode = 1
  console.log(problem ? `FAIL ${name}: ${problem}` : `ok   ${name}: 3600 frames, ${worst.toExponential(1)} apart at most`)
}

const files = process.argv.slice(2)
if (files.length > 0) {
  const [first, ...others] = files.map(file => lines(readFileSync(file, 'utf8')))
  if (others.length === 0) throw new Error('give at least two traces')
  others.forEach((trace, i) => report(files[i + 1], difference(first, trace)))
} else {
  const run = (command, ...args) => lines(execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
  const root = at('../../..')
  for (const seed of ['1', '7', '20261224']) {
    report(`seed ${seed}`, difference(run(at('../../build/native/parity_trace'), root, seed),
      run(process.execPath, at('../../build/parity/parity_trace.cjs'), root, seed)))
  }
}
