// All game state is integer-valued. Coordinates use sixteenths of a logical pixel.
export const HZ = 60
export const ROUND = 30 * HZ
export const Q = 16
export const TOP = 84, BOTTOM = 432, WIDTH = 1000
export const LEFT = 1, RIGHT = 2, UP = 4, DOWN = 8, STRIKE = 16
export const COOLDOWN = 42, ACTIVE = 9
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const center = (TOP + BOTTOM) * Q / 2
const low = (TOP + 11) * Q, high = (BOTTOM - 11) * Q

function pilot(side) {
  return { x: (side ? 818 : 182) * Q, y: center, vx: 0, vy: 0, cd: 0, hit: 0, score: 0 }
}

export function initialState(seed) {
  return {
    a: pilot(0), b: pilot(1),
    orb: { x: 500 * Q, y: center, vx: seed % 2 ? -144 : 144, vy: (seed % 9 - 4) * 16 || 56 },
    serve: 28, rally: 0, point: 0
  }
}

function move(old, input, side) {
  const dx = Number(Boolean(input & RIGHT)) - Number(Boolean(input & LEFT))
  const dy = Number(Boolean(input & DOWN)) - Number(Boolean(input & UP))
  // Axis acceleration, drag and boundary clamping are integer operations.
  const vx = clamp(Math.trunc(old.vx * 3 / 4) + dx * 20, -72, 72)
  const vy = clamp(Math.trunc(old.vy * 3 / 4) + dy * 35, -120, 120)
  const x = clamp(old.x + vx, (side ? 595 : 85) * Q, (side ? 915 : 405) * Q)
  const y = clamp(old.y + vy, (TOP + 37) * Q, (BOTTOM - 37) * Q)
  const cd = old.cd === 0 && (input & STRIKE) ? COOLDOWN : Math.max(0, old.cd - 1)
  return { x, y, vx: x - old.x, vy: y - old.y, cd, hit: Math.max(0, old.hit - 1), score: old.score }
}

export const boosted = p => p.cd > COOLDOWN - ACTIVE

// Sweep the disc through the moving contact plane so a fast volley cannot skip
// the shield. Interpolate both bodies at the crossing before testing Y.
function intercept(before, after, prev, next, direction) {
  const start = (prev.x - before.x) * direction - 30 * Q
  const end = (next.x - after.x) * direction - 30 * Q
  if (start < 0 || end > 0 || start === end) return false
  // Contact time is start/span. Fold the unreflected path at that instant,
  // not at the end of the tick. Keep the denominator until after the hit test.
  const span = start - end
  const rawY = prev.y * span + prev.vy * start
  const wall = rawY < low * span ? low : rawY > high * span ? high : null
  const contactY = wall === null ? rawY : 2 * wall * span - rawY
  const offset = contactY - (before.y * span + after.vy * start)
  const power = boosted(after)
  if (Math.abs(offset) > (power ? 89 : 51) * Q * span) return false
  next.x = after.x + (30 * Q - end) * direction
  next.vx = direction * Math.min(24 * Q, Math.abs(prev.vx) + (power ? 64 : 12))
  const spin = Math.trunc(offset / (7 * span)) + Math.trunc(after.vy * 3 / 5)
  const incoming = wall === null ? prev.vy : -prev.vy
  next.vy = clamp(spin + Math.trunc(incoming / 3), -12 * Q, 12 * Q)
  after.hit = power ? 14 : 9
  return true
}

export function step(state, local, remote) {
  const a = move(state.a, local, 0)
  const b = move(state.b, remote, 1)
  const orb = { ...state.orb }
  const next = { a, b, orb, rally: state.rally, point: 0, serve: 0 }
  if (state.serve) {
    next.serve = state.serve - 1
    next.point = state.point
    return next
  }
  orb.x += orb.vx
  orb.y += orb.vy
  if (orb.y < low || orb.y > high) {
    orb.y = 2 * (orb.y < low ? low : high) - orb.y
    orb.vy = -orb.vy
  }
  const hit = orb.vx < 0
    ? intercept(state.a, a, state.orb, orb, 1)
    : intercept(state.b, b, state.orb, orb, -1)
  if (hit) next.rally++
  if (orb.x < 0 || orb.x > WIDTH * Q) {
    const scorer = orb.x < 0 ? b : a
    scorer.score++
    next.point = scorer === a ? 1 : 2
    next.serve = 36
    next.rally = 0
    // Serve toward the conceding team. The trajectory is encoded in the snapshot.
    next.orb = { x: 500 * Q, y: center, vx: scorer === a ? 144 : -144,
      vy: ((a.score * 3 + b.score * 5) % 9 - 4) * 16 || -52 }
  }
  return next
}

export function firstDifference(left, right) {
  for (const key of ['serve', 'rally', 'point']) {
    if (left[key] !== right[key]) return key
  }
  for (const key of ['a', 'b', 'orb']) {
    for (const field of Object.keys(left[key])) {
      if (left[key][field] !== right[key][field]) return key + '.' + field
    }
  }
  return null
}

// A deliberately fallible sparring partner. Target changes every beat. The
// generated masks are recorded once and never recomputed during rollback.
export function bot(state, side, f, seed) {
  const p = side ? state.b : state.a
  const dir = side ? -1 : 1
  const ball = state.orb
  const approaching = ball.vx * dir < 0 && !state.serve
  const phase = (seed + side * 49 + Math.floor(f / 22) * 37) % 107
  const stance = 138 + (Math.floor(f / 68 + side) % 3) * 70
  const targetX = (side ? WIDTH - stance : stance) * Q
  const targetY = approaching
    ? ball.y + ball.vy * 3 + (phase - 53) * Q
    : center + (phase - 53) * 2 * Q
  let keys = 0
  if (Math.abs(targetX - p.x) > 11 * Q) keys |= targetX < p.x ? LEFT : RIGHT
  if (Math.abs(targetY - p.y) > 17 * Q) keys |= targetY < p.y ? UP : DOWN
  const distance = (ball.x - p.x) * dir
  if (approaching && phase > 43 && distance > 0 && distance < 33 * Q + Math.abs(ball.vx) * 6) keys |= STRIKE
  return keys
}
