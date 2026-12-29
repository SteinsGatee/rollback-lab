// Rollback core. State snapshots must be immutable. Frame zero is the initial state.
// Inputs are non-negative integer masks. There are no clocks or game rules in this module.
export function integer(value, min, max, field) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(field + ' must be an integer in [' + min + ', ' + max + ']')
  }
  return value
}

const mask = value => integer(value, 0, 0xffffffff, 'input')

export class Rollback {
  constructor({ initial, step, predict = last => last }) {
    if (typeof step !== 'function' || typeof predict !== 'function') {
      throw new TypeError('step and predict must be functions')
    }
    this.step = step
    this.predict = predict
    this.states = [initial]  // rewritten on correction
    this.shown = [initial]   // immutable first presentation of each frame
    this.local = [0]
    this.known = [0]         // undefined denotes a missing packet, zero is a real input
    this.used = [0]
    this.guesses = [0]
    this.confirmed = 0
    this.rollbacks = 0
    this.replayed = 0
    this.maxDepth = 0
  }

  get head() { return this.states.length - 1 }

  resolve(frame) {
    return this.known[frame] ?? mask(this.predict(this.used[frame - 1], frame))
  }

  advance(local, remote) {
    const f = this.head + 1
    mask(local)
    if (remote !== undefined) mask(remote)
    const input = remote ?? mask(this.predict(this.used[f - 1], f))
    const state = this.step(this.states[f - 1], local, input, f)
    this.local[f] = local
    this.known[f] = remote
    this.guesses[f] = this.used[f] = input
    this.shown[f] = this.states[f] = state
    if (remote !== undefined && this.confirmed === f - 1) this.confirmed = f
    return state
  }

  // Packets arriving in one batch cause at most one rewind. Validate first, so
  // conflicting duplicate packets cannot leave a half-applied history behind.
  receive(packets) {
    const updates = new Map()
    let from = this.head + 1
    for (const { frame, input } of packets) {
      integer(frame, 1, this.head, 'frame')
      mask(input)
      const current = this.known[frame] ?? updates.get(frame)
      if (current !== undefined && current !== input) {
        throw new Error('conflicting remote input at frame ' + frame)
      }
      if (current === undefined) updates.set(frame, input)
      if (this.used[frame] !== input) from = Math.min(from, frame)
    }
    for (const [f, input] of updates) this.known[f] = input
    while (this.known[this.confirmed + 1] !== undefined) this.confirmed++
    if (from > this.head) return null

    const to = this.head
    const before = this.states[to]
    const predicted = this.used[from]
    for (let f = from; f <= to; f++) {
      const input = this.resolve(f)
      this.used[f] = input
      this.states[f] = this.step(this.states[f - 1], this.local[f], input, f)
    }
    const depth = to - from + 1
    this.rollbacks++
    this.replayed += depth
    this.maxDepth = Math.max(this.maxDepth, depth)
    return { from, to, depth, predicted, actual: this.known[from], before, after: this.states[to] }
  }
}

// Seed-local simulation PRNG. Only used for reproducible play and transport.
export function randomBits(seed) {
  let x = integer(seed, 1, 0xffffffff, 'seed')
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return x >>> 0
  }
}

export class Link {
  constructor({ seed, delay, jitter, loss, reorder, hz = 60 }) {
    this.random = randomBits(seed)
    this.hz = integer(hz, 1, 1000, 'hz')
    this.delay = integer(delay, 0, 1000, 'delay')
    this.jitter = integer(jitter, 0, 1000, 'jitter')
    this.loss = integer(loss, 0, 80, 'loss')
    this.reorder = integer(reorder, 0, 100, 'reorder')
    this.rto = Math.max(2, Math.ceil(2 * (delay + jitter) * hz / 1000))
    this.pending = new Map()
    this.sent = this.dropped = this.outOfOrder = this.latest = 0
    this.clock = 0
  }

  // Each lost transmission costs one timeout. Retransmissions can be lost too.
  // Sample the eventual schedule now; never expose it to the predictor.
  schedule(frame, input) {
    integer(frame, this.clock + 1, Number.MAX_SAFE_INTEGER, 'frame')
    mask(input)
    let drops = 0
    while (this.random() % 100 < this.loss) drops++
    const noise = this.random() % (2 * this.jitter + 1) - this.jitter
    const hold = this.random() % 100 < this.reorder ? 3 + this.random() % 7 : 0
    const duration = Math.max(0, this.delay + noise)
    const at = frame + Math.ceil(duration * this.hz / 1000) + drops * this.rto + hold
    const packet = { frame, input, at, drops, hold, reordered: false }
    this.sent += 1 + drops
    this.dropped += drops
    const queue = this.pending.get(at) ?? []
    queue.push(packet)
    this.pending.set(at, queue)
    return packet
  }

  take(clock) {
    integer(clock, this.clock + 1, Number.MAX_SAFE_INTEGER, 'clock')
    const due = []
    // A drain can skip empty ticks, but never skip scheduled packets.
    if (clock === this.clock + 1) {
      const batch = this.pending.get(clock)
      if (batch) due.push(...batch)
      this.pending.delete(clock)
    } else {
      for (const t of [...this.pending.keys()].sort((a, b) => a - b)) {
        if (t > clock) break
        due.push(...this.pending.get(t))
        this.pending.delete(t)
      }
    }
    this.clock = clock
    for (const p of due) {
      p.reordered = p.frame < this.latest
      if (p.reordered) this.outOfOrder++
      this.latest = Math.max(this.latest, p.frame)
    }
    return due
  }
}
