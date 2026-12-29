import test from 'node:test'
import assert from 'node:assert/strict'
import { Rollback, Link, randomBits } from './rollback.mjs'
import { step, initialState, firstDifference, ROUND, Q, TOP, BOTTOM, STRIKE, ACTIVE, COOLDOWN } from './arena.mjs'
import { DEFAULT, Lab, run, verify, parseTape } from './lab.mjs'

const plus = (state, a, b) => state + a - 2*b
const make = () => new Rollback({ initial: 0, step: plus })

test('zero is an actual remote input, missing packets inherit the last known input', () => {
  const e = make()
  e.advance(1, 2)
  e.advance(1)
  e.advance(1, 0)
  e.advance(1)
  assert.deepEqual(e.used, [0, 2, 2, 0, 0])
  assert.equal(e.confirmed, 1)
  const event = e.receive([{ frame: 2, input: 0 }])
  assert.deepEqual(event, { from: 2, to: 4, depth: 3, predicted: 2, actual: 0, before: -4, after: 0 })
  assert.equal(e.confirmed, 3)
  assert.deepEqual(e.shown, [0,-3,-6,-5,-4])
  assert.deepEqual(e.states, [0,-3,-2,-1,0])
  assert.equal(e.receive([{ frame: 4, input: 0 }]), null)
  assert.equal(e.confirmed, 4)
})

test('batch rewinds once, accepts reordering and duplicates, rejects conflicts atomically', () => {
  const e = make()
  for (let i = 0; i < 4; i++) e.advance(0)
  assert.throws(() => e.receive([{ frame: 1, input: 2 }, { frame: 1, input: 8 }]), /conflicting/)
  assert.equal(e.known[1], undefined)
  assert.throws(() => e.receive([{ frame: 5, input: 1 }]), RangeError)
  const late = { frame: 4, input: 1 }
  const event = e.receive([late, { frame: 2, input: 3 }, late])
  assert.equal(event.from, 2)
  assert.equal(e.rollbacks, 1)
  assert.deepEqual(e.used, [0, 0, 3, 3, 1])
  assert.equal(e.receive([late]), null)
  assert.throws(() => e.receive([{ frame: 1, input: 0 }, { ...late, input: 2 }]), /conflicting/)
  assert.equal(e.known[1], undefined)
  assert.equal(e.confirmed, 0)
})

test('clock jumps drain in timestamp order and flag actual inversions', () => {
  const l = new Link({ seed: 4, delay: 0, jitter: 75, loss: 24, reorder: 33 })
  for (let i = 1; i <= 80; i++) l.schedule(i, i)
  const all = l.take(1000)
  assert.equal(all.length, 80)
  assert.ok(all.slice(1).every((p, i) => p.at >= all[i].at))
  assert.equal(l.outOfOrder, all.filter(p => p.reordered).length)
  assert.ok(l.dropped > 0 && l.outOfOrder > 0)
  assert.equal(l.sent - l.dropped, all.length)
  assert.equal(l.pending.size, 0)
  assert.throws(() => l.take(999), RangeError)
})

test('arena is pure and the timed shield cannot be held permanently', () => {
  const s = initialState(9)
  for (const object of [s.a, s.b, s.orb, s]) Object.freeze(object)
  let next = step(s, STRIKE, 0)
  assert.deepEqual(next, step(s, STRIKE, 0))
  assert.equal(next.a.cd, COOLDOWN)
  for (let f = 0; f < ACTIVE; f++) next = step(next, STRIKE, 0)
  assert.equal(next.a.cd, COOLDOWN - ACTIVE)
})

test('a fast disc crosses the swept hit plane, a miss scores once', () => {
  const base = initialState(8)
  base.serve = 0
  base.orb.x = base.a.x + Q * 31
  base.orb.y = base.a.y + Q * 68
  base.orb.vx = -24 * Q
  base.orb.vy = 0
  const boosted = step(base, STRIKE, 0)
  assert.ok(boosted.orb.vx > 0)
  assert.equal(boosted.rally, 1)
  let missed = step(base, 0, 0)
  for (let i = 0; i < 30; i++) missed = step(missed, 0, 0)
  assert.equal(missed.b.score, 1)
  assert.equal(missed.point, 2)
  assert.ok(missed.serve > 0)
})

// A straight chord between the start and the reflected end of a tick cuts
// inside the actual path. Pin the original pre-contact snapshots: seed 114
// already takes a different trajectory at F407 after fixing the bounce.
for (const [seed, frame, reach, wall, numerator, denominator, pilot, disc, keys] of [
  [77, 517, 51, BOTTOM - 11, 163, 220,
    { x:11493, y:5753, vx:0, vy:120, cd:0 }, { x:10850, y:6676, vx:220, vy:164 }, [0,8]],
  [114, 976, 89, TOP + 11, 98, 148,
    { x:13052, y:3111, vx:72, vy:-120, cd:35 }, { x:12474, y:1608, vx:220, vy:-192 }, [4,22]]
]) {
  test('wall bounce before shield contact misses: seed ' + seed + ', F' + frame, () => {
    const before = initialState(seed)
    Object.assign(before, { serve:0, rally:2, orb:disc, b:{ ...before.b, ...pilot } })
    const after = step(before, ...keys)
    const orb = before.orb
    assert.equal(before.b.x - orb.x - 30 * Q, numerator)
    assert.equal(orb.vx - after.b.vx, denominator)
    const t = numerator / denominator
    const wallTime = (wall * Q - orb.y) / orb.vy
    assert.ok(wallTime > 0 && wallTime < t)
    const y = wall * Q - (t - wallTime) * orb.vy
    assert.ok(Math.abs(y - (before.b.y + t * after.b.vy)) > reach * Q)
    assert.equal(after.b.hit, 0)
    assert.equal(after.rally, before.rally)
    assert.equal(after.orb.vx, orb.vx)
    assert.equal(after.orb.vy, -orb.vy)
    assert.ok(run({ ...DEFAULT, seed }).verified.ok)
  })
}

test('shield includes exact edge but excludes half a fixed-point unit beyond it', () => {
  const s = initialState(8)
  s.serve = 0
  s.orb = { x:s.a.x + 36*Q, y:s.a.y + 51*Q, vx:-12*Q, vy:0 }
  assert.equal(step(s, 0, 0).rally, 1)
  s.orb.vy = 1
  assert.equal(step(s, 0, 0).rally, 0)
})

test('arrival count includes the immediate packet but only late inputs rewind', () => {
  const lab = run({ ...DEFAULT, delay:0, jitter:75 })
  const due = lab.packets.filter(p => p?.at === 4)
  assert.deepEqual(due.map(p => p.frame), [3,4])
  const event = lab.events.find(e => e.clock === 4)
  assert.equal(event.batch, 2)
  assert.deepEqual([event.from, event.to, event.depth], [3,3,1])
  assert.equal(lab.engine.guesses[4], due[1].input)
  const counts = new Map()
  for (const {at} of lab.packets.slice(1)) counts.set(at, (counts.get(at) ?? 0) + 1)
  for (const e of lab.events) assert.equal(e.batch, counts.get(e.clock))
  assert.ok(lab.verified.ok)
})

test('ideal link produces no predictions or rollbacks', () => {
  const lab = run({ ...DEFAULT, delay: 0, jitter: 0, loss: 0, reorder: 0 })
  assert.equal(lab.summary().delayed, 0)
  assert.equal(lab.events.length, 0)
  assert.equal(lab.engine.confirmed, ROUND)
  assert.deepEqual(lab.engine.shown, lab.reference)
})

test('tail loss: no fabricated game ticks and no premature confirmation', () => {
  const lab = new Lab({ ...DEFAULT, delay: 500, jitter: 0 })
  lab.tick(0, 2)
  assert.equal(lab.engine.confirmed, 0)
  assert.equal(verify(lab.engine, lab.reference).ok, false)
  const result = lab.finish()
  assert.equal(result.ok, true)
  assert.equal(lab.engine.head, 1)
  assert.equal(lab.events[0].from, 1)
  assert.ok(lab.events[0].clock > lab.head)
  assert.equal(lab.link.pending.size, 0)
  assert.equal(lab.finish(), result)
  assert.throws(() => lab.tick(), /ended/)
})

test('counterfactual: unreceived remote input cannot affect a client snapshot', () => {
  const config = { ...DEFAULT, delay: 300, jitter: 0, loss: 0, reorder: 0 }
  const a = new Lab(config), b = new Lab(config)
  // At 60 Hz the first remote input arrives on tick 19. The histories are
  // intentionally opposite, with identical local input for every frame.
  for (let f=1; f<=18; f++) {
    const local = f % 4
    assert.deepEqual(a.tick(local, 4), b.tick(local, 8))
    assert.notDeepEqual(a.reference[f], b.reference[f])
    assert.equal(a.engine.known[f], undefined)
    assert.equal(a.engine.confirmed, 0)
  }
  assert.notDeepEqual(a.tick(0, 4), b.tick(0, 8))
  assert.equal(a.engine.confirmed, 1)
  assert.equal(a.finish().ok && b.finish().ok, true)
})

test('replays preserve inputs, network trace and result independently of the renderer', () => {
  const a = run()
  const tape = parseTape(JSON.stringify(a.tape()))
  const b = run(tape.config, tape.inputs)
  assert.deepEqual(b.summary(), a.summary())
  assert.deepEqual(b.packets, a.packets)
  assert.deepEqual(b.engine.shown, a.engine.shown)
  const c = run({ ...tape.config, prediction: 'idle' }, tape.inputs)
  assert.deepEqual(c.engine.states, a.engine.states)
  assert.notEqual(c.summary().wrong, a.summary().wrong)
  assert.deepEqual(a.verified, { matches: ROUND, first: null, ok: true })
})

test('detect a transient divergence even if the last state is identical', () => {
  const lab = run(DEFAULT, [[1,2], [2,1], [3,4]])
  const middle = lab.engine.states[2]
  lab.engine.states[2] = { ...middle, orb: { ...middle.orb, x: middle.orb.x + 1 } }
  assert.deepEqual(verify(lab.engine, lab.reference), {
    matches: 2, first: { frame: 2, field: 'orb.x' }, ok: false
  })
})

test('invalid tapes and parameters rejected before execution', () => {
  const tape = run(DEFAULT, [[0,0]]).tape()
  for (const inputs of [[], [[2]], [[8,32]], [[1,-1]], [[null,0]], Array(ROUND+1).fill([0,0])]) {
    assert.throws(() => parseTape(JSON.stringify({ ...tape, inputs })))
  }
  for (const config of [{ seed: 0 }, { prediction: 'none' }, { jitter: 251 }, { loss: 100 }, { delay: 0.5 }]) {
    assert.throws(() => new Lab({ ...DEFAULT, ...config }))
  }
  assert.throws(() => parseTape(JSON.stringify({ ...tape, format: 'v2' })))
  assert.throws(() => parseTape('x'.repeat(256001)))
})

// Differential property: after every delivery, rebuilding from frame 0 using only
// packets known at that tick must yield the same head as incremental rollback.
test('96 deterministic fuzz cases match an independent full-history replay at every tick', () => {
  for (let seed = 1; seed <= 96; seed++) {
    const rnd = randomBits(seed)
    const config = {
      seed, delay: rnd() % 501, jitter: rnd() % 251, reorder: rnd() % 81,
      loss: rnd() % 51, prediction: seed % 2 ? 'hold' : 'idle'
    }
    const lab = new Lab(config)
    const pairs = [[0,0]]
    const frames = 75 + rnd() % 76
    for (let f = 1; f <= frames; f++) {
      pairs[f] = [rnd() % 32, rnd() % 32]
      const live = lab.tick(...pairs[f])
      let state = initialState(seed), last = 0
      for (let j = 1; j <= f; j++) {
        if (lab.packets[j].at <= f) last = pairs[j][1]
        else if (config.prediction === 'idle') last = 0
        state = step(state, pairs[j][0], last)
      }
      assert.equal(firstDifference(live, state), null, 'seed=' + seed + ' f=' + f)
      for (const actor of [live.a,live.b,live.orb]) {
        assert.ok(Object.values(actor).every(Number.isSafeInteger))
        assert.ok(actor.y >= TOP*Q && actor.y <= BOTTOM*Q)
      }
    }
    assert.equal(lab.finish().ok, true, 'seed=' + seed)
    assert.deepEqual(lab.engine.states, lab.reference)
    assert.equal(lab.link.pending.size, 0)
  }
})
