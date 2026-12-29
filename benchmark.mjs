// node benchmark.mjs [recording.json]
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { DEFAULT, run, parseTape } from './lab.mjs'

const tape = process.argv[2] ? parseTape(readFileSync(process.argv[2], 'utf8')) : run(DEFAULT).tape()
const cases = [
  ['ideal', { delay: 0, jitter: 0, loss: 0, reorder: 0 }],
  ['recorded', {}],
  ['alternate', { prediction: tape.config.prediction === 'hold' ? 'idle' : 'hold' }],
  ['stress', { delay: 270, jitter: 150, loss: 30, reorder: 45 }]
]

function trial(label, config) {
  const c = { ...tape.config, ...config }
  for (let i = 0; i < 5; i++) run(c, tape.inputs)
  const times = []
  let lab
  for (let i = 0; i < 30; i++) {
    const start = performance.now()
    lab = run(c, tape.inputs)
    times.push(performance.now() - start)
    if (!lab.verified.ok) throw Error('divergence: ' + JSON.stringify(lab.verified.first))
  }
  times.sort((a,b) => a - b)
  const m = lab.summary()
  const p50 = times[14]
  return {
    experiment: label, policy: c.prediction, 'p50 ms': +p50.toFixed(3), 'p95 ms': +times[28].toFixed(3),
    'frames/s': Math.round(m.frames * 1000 / p50), rewinds: m.rollbacks,
    replayed: m.replayed, deepest: m.maxDepth, 'work ×': +((m.frames + m.replayed) / m.frames).toFixed(2),
    'P95 px': +m.p95.toFixed(2), matched: lab.verified.matches
  }
}

console.log(process.version, process.platform, process.arch, tape.inputs.length + ' frames', tape.config)
console.table(cases.map(([label, cfg]) => trial(label, cfg)))
