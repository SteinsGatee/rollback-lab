import { Rollback, Link, integer } from './rollback.mjs'
import { HZ, Q, ROUND, step, initialState, firstDifference, bot } from './arena.mjs'

export const DEFAULT = Object.freeze({ seed: 2048, delay: 115, jitter: 38, loss: 6, reorder: 12, prediction: 'hold' })
const format = 'rollback-lab/v1'

function settings(config) {
  const { seed, delay, jitter, loss, reorder, prediction } = config
  integer(seed, 1, 0xffffffff, 'seed')
  integer(delay, 0, 500, 'delay')
  integer(jitter, 0, 250, 'jitter')
  integer(loss, 0, 50, 'loss')
  integer(reorder, 0, 80, 'reorder')
  if (!['hold', 'idle'].includes(prediction)) throw new TypeError('prediction must be hold or idle')
  return Object.freeze({ seed, delay, jitter, loss, reorder, prediction })
}

export function parseTape(text) {
  if (typeof text !== 'string' || text.length > 256000) throw new RangeError('录像文件太大')
  const tape = JSON.parse(text)
  if (tape?.format !== format || !Array.isArray(tape.inputs)) throw new Error('需要 rollback-lab/v1 格式的录像')
  const config = settings(tape.config)
  integer(tape.inputs.length, 1, ROUND, 'frames')
  for (const pair of tape.inputs) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('每帧需要双方输入')
    for (const keys of pair) integer(keys, 0, 31, 'input')
  }
  return { config, inputs: tape.inputs }
}

export function verify(engine, reference) {
  if (reference.length !== engine.head + 1) throw new RangeError('reference length mismatch')
  let matches = 0, first = null
  for (let f = 1; f <= engine.head; f++) {
    const field = firstDifference(reference[f], engine.states[f])
    if (field === null) matches++
    else if (!first) first = { frame: f, field }
  }
  return { matches, first, ok: engine.confirmed === engine.head && matches === engine.head }
}

export function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y) / Q
}

export class Lab {
  constructor(config = DEFAULT) {
    this.config = settings(config)
    this.link = new Link({ ...this.config, hz: HZ })
    const initial = initialState(config.seed)
    this.engine = new Rollback({ initial, step, predict: config.prediction === 'hold' ? last => last : () => 0 })
    this.reference = [initialState(config.seed)]
    this.packets = [null]
    this.events = []
    this.errors = [0]
    this.revisions = [0]
    this.verified = null
  }

  get head() { return this.engine.head }

  receive(due, clock, batch = due.length) {
    const correction = this.engine.receive(due)
    if (!correction) return
    const { from, to, depth, before, after, predicted, actual } = correction
    this.events.push({ clock, from, to, depth, predicted, actual, batch, jump: distance(before.b, after.b) })
    for (let f = from; f <= to; f++) this.revisions[f]++
  }

  tick(local, remote) {
    if (this.verified || this.head >= ROUND) throw new Error('round ended')
    const f = this.head + 1
    const previous = this.reference[f - 1]
    const a = local === undefined ? bot(previous, 0, f, this.config.seed) : integer(local, 0, 31, 'local')
    const b = remote === undefined ? bot(previous, 1, f, this.config.seed) : integer(remote, 0, 31, 'remote')
    this.reference.push(step(previous, a, b))
    const packet = this.link.schedule(f, b)
    this.packets.push(packet)
    const due = this.link.take(f)
    const batch = due.length
    // A packet for this very frame can bypass prediction, but earlier
    // packets must correct the previous head before presenting the new state.
    if (packet.at === f) due.pop()
    if (due.length) this.receive(due, f, batch)
    const displayed = this.engine.advance(a, packet.at === f ? b : undefined)
    this.errors.push(distance(displayed.b, this.reference[f].b))
    this.revisions.push(0)
    return displayed
  }

  finish() {
    if (!this.head) throw new Error('empty recording')
    if (this.verified) return this.verified
    // Drain only existing traffic. Do not extend the game or copy reference states.
    for (const clock of [...this.link.pending.keys()].sort((a,b) => a-b)) {
      this.receive(this.link.take(clock), clock)
    }
    this.verified = verify(this.engine, this.reference)
    return this.verified
  }

  tape() {
    const inputs = this.engine.local.slice(1).map((keys, i) => [keys, this.packets[i + 1].input])
    return { format, config: this.config, inputs }
  }

  summary() {
    const sorted = this.errors.slice(1).sort((a,b) => a - b)
    const packets = this.packets.slice(1)
    return {
      frames: this.head,
      rollbacks: this.engine.rollbacks,
      replayed: this.engine.replayed,
      maxDepth: this.engine.maxDepth,
      dropped: this.link.dropped,
      reordered: this.link.outOfOrder,
      delayed: packets.filter(p => p.at !== p.frame).length,
      wrong: packets.filter(p => this.engine.guesses[p.frame] !== p.input).length,
      p95: sorted[Math.max(0, Math.ceil(this.head * .95) - 1)] ?? 0,
      worst: sorted.at(-1) ?? 0
    }
  }
}

export function run(config = DEFAULT, inputs) {
  const lab = new Lab(config)
  if (inputs !== undefined) {
    if (!Array.isArray(inputs)) throw new TypeError('inputs must be an array')
    integer(inputs.length, 1, ROUND, 'frames')
    for (const pair of inputs) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('input pair required')
      lab.tick(integer(pair[0], 0, 31, 'local'), integer(pair[1], 0, 31, 'remote'))
    }
  } else {
    for (let i = 0; i < ROUND; i++) lab.tick()
  }
  lab.finish()
  return lab
}
