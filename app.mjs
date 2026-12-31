import { DEFAULT, Lab, run, parseTape } from './lab.mjs'
import { Q, HZ, ROUND, LEFT, RIGHT, UP, DOWN, STRIKE, bot } from './arena.mjs'
import { renderer } from './scene.mjs'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const group = id => all('#' + id + ' button')
const el = (tag, text, cls) => {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
const text = (id, content) => { $(id).textContent = content }
/** Break a headline between clauses, not inside them. */
const clauses = (id, content) => { $(id).replaceChildren(...content.split(/(?<=[，：])|(?<=[,:] )/).map(part => el('span', part))) }
const memory = {
  get(key) { try { return localStorage.getItem(key) } catch { return null } },
  set(key, value) { try { localStorage.setItem(key, value) } catch {} }
}
const asked = new URLSearchParams(location.search)
let lang = asked.get('lang') ?? memory.get('akuya-lang') ?? (navigator.language.startsWith('zh') ? 'zh' : 'en')
lang = lang === 'en' ? 'en' : 'zh'
const L = (zh, en) => lang === 'en' ? en : zh

const calm = matchMedia('(prefers-reduced-motion: reduce)')
const draw = renderer($('arena'))
const fields = ['delay', 'jitter', 'loss', 'reorder']
const presets = {
  ideal: { delay: 0, jitter: 0, loss: 0, reorder: 0 },
  normal: DEFAULT,
  chaos: { delay: 270, jitter: 150, loss: 30, reorder: 45 }
}
const SAMPLE_FRAME = 955, SHOWN = 24
const names = {
  sample: () => L('示例录像', 'Example recording'),
  import: () => L('导入的录像', 'Imported recording'),
  mine: () => L('我的对战', 'Your match'),
  live: () => L('对战中', 'Playing')
}
const count = value => value.toLocaleString('en-US')
const plural = (n, one, many = one + 's') => count(n) + ' ' + (n === 1 ? one : many)
const seconds = frames => (frames / HZ).toFixed(2)

const parts = [[LEFT, '左', 'left'], [RIGHT, '右', 'right'], [UP, '上', 'up'], [DOWN, '下', 'down'], [STRIKE, '强击', 'strike']]
const keysName = mask => parts.filter(([flag]) => mask & flag).map(p => L(p[1], p[2])).join(L('＋', ' + ')) || L('不按', 'nothing')
const arrows = ['↖', '↑', '↗', '←', '·', '→', '↙', '↓', '↘']
const arrow = mask => {
  const x = Boolean(mask & RIGHT) - Boolean(mask & LEFT), y = Boolean(mask & DOWN) - Boolean(mask & UP)
  return arrows[(y + 1) * 3 + x + 1] + '\uFE0E'
}

let current, recording, config = DEFAULT
let source = 'sample', frame = SAMPLE_FRAME, mode = 'overlay'
let playing = false, live = false, frozen = false
let last = 0, accrued = 0, animation = 0, rebuild = 0
let keys = new Set(), cursor = null, strikePointer = false, pulse = false
let stats, alternate, peak = 1, ended = false, notice = null

const columns = Array.from({ length: SHOWN }, () => {
  const item = el('li'), guess = el('span'), actual = el('span')
  item.append(guess, actual)
  $('tape').append(item)
  return { guess, actual }
})
const facts = Array.from({ length: 4 }, () => {
  const box = el('div'), term = el('dt'), value = el('dd')
  box.append(term, value)
  $('facts').append(box)
  return { term, value }
})

function message(zh, en) {
  notice = zh ? [zh, en] : null
  text('notice', notice ? L(...notice) : '')
}

/** Everything on the page that depends only on the language. */
function speak() {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
  document.title = L('Rollback Lab · 对战回滚实验室', 'Rollback Lab · How online versus games hide lag')
  for (const node of all('[data-en]')) {
    node.dataset.zh ??= node.textContent
    node.textContent = L(node.dataset.zh, node.dataset.en)
  }
  text('lang', L('English', '中文'))
  $('lang').lang = L('en', 'zh-CN')
  document.body.dataset.drop = L('松开以打开录像', 'Drop to open the recording')
  const labels = {
    arena: ['两架机甲隔着港口对打。左边蓝色是本地玩家，右边橙色是经过网络的对手，半透明的影子是当时画错的位置。', 'Two ships duel across a harbour. Blue on the left is the local player, orange on the right plays over the network. A faint copy marks where the opponent was wrongly drawn.'],
    views: ['看哪种画面', 'Which picture to show'], presets: ['网络状况', 'Network conditions'], speed: ['播放速度', 'Playback speed'],
    chart: ['时间轴。上方橙色条是对方画偏了多少，下方蓝色条是倒回了几帧。', 'Timeline. Orange bars: how far off the opponent was drawn. Blue bars: how many frames were rewound.'],
    timeline: ['跳到哪一帧', 'Go to frame'], prev: ['上一帧', 'Previous frame'], next: ['下一帧', 'Next frame'],
    earlier: ['上一次倒回', 'Previous rollback'], later: ['下一次倒回', 'Next rollback']
  }
  for (const [id, label] of Object.entries(labels)) $(id).setAttribute('aria-label', L(...label))
  for (const id of ['prev', 'next', 'earlier', 'later']) $(id).title = $(id).getAttribute('aria-label')
  text('notice', notice ? L(...notice) : '')
  text('controls', L('WASD、方向键或拖动画面移动，空格强击，守住左边', 'Move with WASD, arrow keys or by dragging. Space strikes. Guard the left side.'))
}

function paintSlider(key) {
  const input = $(key)
  input.style.setProperty('--fill', 100 * input.valueAsNumber / input.max + '%')
  text(key + '-out', (key === 'jitter' ? '±' : '') + input.value + (key === 'jitter' || key === 'delay' ? ' ms' : '%'))
}

const isSample = () => source === 'sample'
function syncControls() {
  for (const key of fields) {
    $(key).value = config[key]
    paintSlider(key)
  }
  $('seed').value = config.seed
  for (const b of group('presets')) b.setAttribute('aria-pressed', fields.every(key => config[key] === presets[b.dataset.net][key]))
  for (const b of group('views')) b.setAttribute('aria-pressed', b.dataset.mode === mode)
  text('source', names[source]())
  const changed = !isSample() || Object.keys(DEFAULT).some(key => config[key] !== DEFAULT[key])
  $('demo').hidden = live || !changed
  $('share').disabled = live || !isSample()
  $('share').title = isSample() ? '' : L('链接只能还原示例，自己的录像请用「导出录像」', 'A link can only restore the example. Use Export for your own recording.')
  $('worst').disabled = live || !stats?.worst
}

function headline() {
  const engine = current.engine, check = current.verified
  const wrong = stats ? stats.wrong : current.packets.reduce((n, p, f) => n + (p !== null && p.at <= current.head && engine.guesses[f] !== p.input), 0)
  if (live) return L(`对战中：猜错 ${count(wrong)} 帧，倒回 ${count(engine.rollbacks)} 次`, `Playing: ${plural(wrong, 'wrong guess', 'wrong guesses')}, ${plural(engine.rollbacks, 'rollback')}`)
  if (!check.ok) return L(`第 ${check.first?.frame ?? '?'} 帧对不上：${check.first?.field ?? '缺少按键'}`, `Frame ${check.first?.frame ?? '?'} does not match: ${check.first?.field ?? 'keys missing'}`)
  if (!stats.delayed) return L(`按键都准时到，${count(check.matches)} 帧一次也没倒回`, `Every key arrived in time: ${plural(check.matches, 'frame')}, no rollbacks`)
  if (!wrong) return L(`按键晚到了，但每一帧都猜对了`, `Keys arrived late, but every guess was right`)
  return L(`先猜错 ${count(wrong)} 帧，倒回重算 ${count(engine.rollbacks)} 次，最后 ${count(check.matches)} 帧全部一致`,
    `${plural(wrong, 'wrong guess', 'wrong guesses')}, ${plural(engine.rollbacks, 'rollback')}, and all ${count(check.matches)} frames end up right`)
}

function compare() {
  const picked = config.prediction
  const order = ['hold', 'idle'], labs = order.map(k => k === picked ? current : alternate), sums = labs.map(lab => lab.summary())
  const head = el('tr')
  head.append(el('td'))
  order.forEach((key, i) => {
    const th = el('th'), b = el('button', [L('沿用上一个', 'Last key'), L('当作松手', 'No key')][i])
    b.dataset.policy = key
    b.setAttribute('aria-pressed', key === picked)
    b.onclick = () => {
      simulate({ ...config, prediction: key })
      group('policy')[i].focus()
    }
    th.append(b)
    head.append(th)
  })
  $('policy').replaceChildren(head)
  const rows = [
    [L('猜错的帧', 'Wrong guesses'), s => count(s.wrong)],
    [L('倒回次数', 'Rollbacks'), s => count(s.rollbacks)],
    [L('重算的帧', 'Frames recomputed'), s => count(s.replayed)],
    [L('最深一次倒回', 'Deepest rollback'), s => plural(s.maxDepth, L('帧', 'frame'), L('帧', 'frames'))],
    [L('95% 的帧偏差不超过', '95% off by at most'), s => s.p95.toFixed(1) + ' px'],
    [L('最后一致的帧', 'Right in the end'), (s, lab) => count(lab.verified.matches)]
  ]
  $('compare').replaceChildren(...rows.map(([name, value]) => {
    const tr = el('tr'), th = el('th', name)
    th.scope = 'row'
    tr.append(th, ...sums.map((s, i) => el('td', value(s, labs[i]), order[i] === picked ? 'on' : '')))
    return tr
  }))
  text('packets', L(`共 ${count(current.head)} 帧，发送 ${count(current.link.sent)} 次，丢了 ${count(current.link.dropped)} 次，${count(current.link.outOfOrder)} 个包乱序到达。`,
    `${plural(current.head, 'frame')}, ${plural(current.link.sent, 'packet')} sent, ${count(current.link.dropped)} lost, ${count(current.link.outOfOrder)} arrived out of order.`))
}

function displayEvent(index) {
  const events = current.events
  $('changes').hidden = live || !events.length
  if ($('changes').hidden) return
  const i = Math.max(0, Math.min(index, events.length - 1)), event = events[i], drops = current.packets[event.from].drops
  $('changes').dataset.at = i
  text('event-num', L(`第 ${count(i + 1)} 次倒回，共 ${count(events.length)} 次`, `Rollback ${count(i + 1)} of ${count(events.length)}`))
  $('earlier').disabled = i === 0
  $('later').disabled = i === events.length - 1
  text('event-info', L(
    `第 ${event.clock} 帧收到 ${event.batch} 个按键包。第 ${event.from} 帧原以为是「${keysName(event.predicted)}」，实际是「${keysName(event.actual)}」${drops ? `（这个包丢了 ${drops} 次才送到）` : ''}，于是从第 ${event.from} 帧重算到第 ${event.to} 帧，共 ${event.depth} 帧。算完以后，对方机甲在第 ${event.to} 帧挪了 ${event.jump.toFixed(1)} px。`,
    `${plural(event.batch, 'packet')} arrived at frame ${event.clock}. Frame ${event.from} had assumed “${keysName(event.predicted)}” but the key was “${keysName(event.actual)}”${drops ? ` (this packet was lost ${drops === 1 ? 'once' : drops + ' times'} first)` : ''}, so ${event.depth === 1 ? `frame ${event.to} was recomputed` : `frames ${event.from} to ${event.to} were recomputed, ${event.depth} in all`}. That moved the opponent by ${event.jump.toFixed(1)} px on frame ${event.to}.`))
}
const stepEvent = by => {
  const i = Number($('changes').dataset.at) + by
  setFrame(current.events[i].clock)
  displayEvent(i)
}
$('earlier').onclick = () => stepEvent(-1)
$('later').onclick = () => stepEvent(1)

function nearestEvent() {
  const own = current.events.findIndex(event => event.from === frame)
  const at = own < 0 ? current.events.findIndex(event => event.clock >= frame) : own
  displayEvent(at < 0 ? current.events.length - 1 : at)
}

function chart() {
  const canvas = $('chart'), { width, height } = canvas.getBoundingClientRect()
  if (!width) return
  const ratio = Math.min(devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const g = canvas.getContext('2d')
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  const split = Math.floor(height * .59), length = live ? ROUND : current.head
  g.fillStyle = '#c9d8d4'
  g.fillRect(0, split, width, 1)
  g.fillStyle = '#dbe6e3'
  for (let s = 5; s * HZ < length; s += 5) g.fillRect(Math.floor(s * HZ * width / length), 0, 1, height)
  const bins = Math.max(2, Math.floor(width / 3))
  const column = f => Math.min(bins - 1, Math.floor((f - 1) * bins / Math.max(1, length - 1)))
  const errors = new Float64Array(bins), depths = new Uint16Array(bins)
  let most = 1
  for (let f = 1; f <= current.head; f++) {
    const i = column(f)
    errors[i] = Math.max(errors[i], current.errors[f])
    most = Math.max(most, errors[i])
  }
  for (const event of current.events) {
    const i = column(event.clock)
    depths[i] = Math.max(depths[i], event.depth)
  }
  for (let i = 0; i < bins; i++) {
    const x = Math.floor(i * width / bins)
    if (errors[i] > 0) {
      g.fillStyle = '#e58248'
      g.fillRect(x, split - 1, 2, -Math.ceil((split - 5) * errors[i] / most))
    }
    if (depths[i] > 0) {
      g.fillStyle = '#2f86ab'
      g.fillRect(x, split + 2, 2, Math.ceil((height - split - 5) * depths[i] / current.engine.maxDepth))
    }
  }
}

function present() {
  const n = live ? ROUND : current.head, engine = current.engine, packet = current.packets[frame]
  draw(current, frame, mode, calm.matches, live)
  text('frame', L(`第 ${frame} 帧`, `Frame ${frame}`) + ' / ' + n)
  text('time', seconds(frame) + ' / ' + seconds(n) + ' s')
  $('timeline').max = n
  $('timeline').value = frame
  $('needle').style.left = 'calc(' + 100 * (frame - 1) / Math.max(1, n - 1) + '% - 1px)'
  $('prev').disabled = live || frame <= 1
  $('next').disabled = live || frame >= n

  const here = !live || packet.at <= frame, wrong = here && engine.guesses[frame] !== packet.input
  const late = packet.at - frame, off = current.errors[frame], redone = current.revisions[frame]
  const values = [
    [L('先猜 → 实际', 'Guessed → actual'), keysName(engine.guesses[frame]) + ' → ' + (here ? keysName(packet.input) : '?'), wrong],
    [L('按键到达', 'Key arrived'), !here ? L('还在路上', 'on its way') : late ? L(`晚 ${late} 帧`, `${plural(late, 'frame')} late`) : L('准时', 'in time')],
    [L('对方画偏了', 'Opponent drawn off by'), off.toFixed(1) + ' px', off >= .05],
    [L('这一帧重算了', 'Recomputed'), L(`${redone} 次`, plural(redone, 'time'))]
  ]
  values.forEach(([term, value, bad], i) => {
    facts[i].term.textContent = term
    facts[i].value.textContent = value
    facts[i].value.className = bad ? 'wrong' : ''
  })

  // The strip shows only what the client knew at this frame.
  let missed = 0, waiting = 0
  columns.forEach((cell, i) => {
    const f = frame - SHOWN + 1 + i
    if (f < 1) {
      cell.guess.className = cell.actual.className = 'none'
      return
    }
    const p = current.packets[f], arrived = p.at <= frame, guess = engine.guesses[f], bad = arrived && guess !== p.input
    missed += bad
    waiting += !arrived
    cell.guess.textContent = arrow(guess)
    cell.guess.className = (bad ? 'wrong ' : '') + (guess & STRIKE ? 'strike' : '')
    cell.actual.textContent = arrived ? arrow(p.input) : '?'
    cell.actual.className = !arrived ? 'wait' : p.input & STRIKE ? 'strike' : ''
  })
  $('tape').setAttribute('aria-label', L(`最近 ${SHOWN} 帧的按键：已知猜错 ${missed} 帧，还有 ${waiting} 帧没传到`, `Keys of the last ${SHOWN} frames: ${missed} known wrong guesses, ${waiting} not arrived yet`))

  if (!live && frame === n && ended) {
    const { a, b } = engine.states[n]
    text('status-title', (a.score === b.score ? L('平局', 'Draw') : a.score > b.score ? L('你赢了', 'You win') : L('对手赢了', 'You lose')) + '　' + a.score + ' : ' + b.score)
    text('status-note', L('拖动时间轴复盘，想保留请导出', 'Drag the timeline to review it. Export it to keep it.'))
    $('status').hidden = false
  } else if (!frozen) $('status').hidden = true
}

function paint() {
  syncControls()
  clauses('finding', headline())
  if (!live) compare()
  chart()
  nearestEvent()
  playLabel()
  text('live-pause', frozen ? L('继续', 'Resume') : L('暂停', 'Pause'))
  if (frozen) pauseCard()
  present()
}

function prepare() {
  stats = current.summary()
  peak = current.errors.indexOf(stats.worst) || 1
  alternate = run({ ...config, prediction: config.prediction === 'hold' ? 'idle' : 'hold' }, recording)
  frame = Math.min(frame, current.head)
  paint()
}

function simulate(next, inputs = recording) {
  if (live) return
  pause()
  cancelAnimationFrame(rebuild)
  message()
  ended = false
  config = next
  current = run(config, inputs ?? undefined)
  recording = current.tape().inputs
  prepare()
}

function setFrame(f) {
  if (live) return
  pause()
  frame = Math.max(1, Math.min(current.head, f))
  ended = false
  nearestEvent()
  present()
}

function playLabel() {
  document.body.classList.toggle('playing', playing)
  $('play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play')
  $('play').setAttribute('aria-label', playing ? L('暂停', 'Pause') : L('播放', 'Play'))
}
function pause() {
  if (playing) nearestEvent()
  playing = false
  cancelAnimationFrame(animation)
  playLabel()
}

function animate(now) {
  if (!playing && (!live || frozen)) return
  accrued += Math.min(200, now - last) * HZ / 1000 * (live ? 1 : Number($('speed').value))
  last = now
  if (accrued >= 1) {
    const steps = Math.floor(accrued)
    accrued -= steps
    if (live) {
      for (let i = 0; i < steps && current.head < ROUND; i++) tickLive()
      if (current.head >= ROUND) { endGame(); return }
      if (frame % 6 < steps) {
        chart()
        clauses('finding', headline())
      }
    } else {
      frame = Math.min(current.head, frame + steps)
      if (frame === current.head) pause()
      else nearestEvent()
    }
    present()
  }
  if (playing || (live && !frozen)) animation = requestAnimationFrame(animate)
}
function resume() {
  cancelAnimationFrame(animation)
  accrued = 0
  last = performance.now()
  animation = requestAnimationFrame(animate)
}
function togglePlayback() {
  if (live) return
  if (playing) { pause(); return }
  ended = false
  if (frame === current.head) frame = 1
  playing = true
  playLabel()
  resume()
}

for (const key of fields) $(key).oninput = () => {
  paintSlider(key)
  cancelAnimationFrame(rebuild)
  rebuild = requestAnimationFrame(() => simulate({ ...config, ...Object.fromEntries(fields.map(k => [k, $(k).valueAsNumber])) }))
}
for (const b of group('presets')) b.onclick = () => {
  const p = presets[b.dataset.net]
  simulate({ ...config, ...Object.fromEntries(fields.map(k => [k, p[k]])) })
}
for (const b of group('views')) b.onclick = () => {
  mode = b.dataset.mode
  syncControls()
  present()
}
$('seed-form').onsubmit = e => {
  e.preventDefault()
  const seed = Number($('seed').value)
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) {
    message('种子要在 1 到 4294967295 之间。', 'The seed must be between 1 and 4294967295.')
    return
  }
  simulate({ ...config, seed }, isSample() ? null : recording)
}
$('shuffle').onclick = () => {
  $('seed').value = 1 + Math.floor(Math.random() * 999999)
  $('seed-form').requestSubmit()
}
$('demo').onclick = () => {
  frame = SAMPLE_FRAME
  source = 'sample'
  mode = 'overlay'
  simulate(DEFAULT, null)
  $('play').focus()
}
$('timeline').oninput = e => setFrame(e.target.valueAsNumber)
$('play').onclick = togglePlayback
$('prev').onclick = () => setFrame(frame - 1)
$('next').onclick = () => setFrame(frame + 1)
$('worst').onclick = () => setFrame(peak)

$('export').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(current.tape())], { type: 'application/json' }))
  const a = el('a')
  a.href = url
  a.download = 'rollback-' + config.seed + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
$('share').onclick = async () => {
  const query = new URLSearchParams({ ...config, frame })
  const link = location.origin + location.pathname + '?' + query
  try {
    await navigator.clipboard.writeText(link)
    text('share', L('已复制', 'Copied'))
    setTimeout(() => text('share', L('复制链接', 'Copy link')), 1600)
  } catch { prompt(L('复制这个链接', 'Copy this link'), link) }
}
async function open(file) {
  if (!file || live) return
  try {
    if (file.size > 256000) throw new Error('too large')
    const tape = parseTape(await file.text())
    if (live) return
    source = 'import'
    frame = 1
    simulate(tape.config, tape.inputs)
    if (stats.worst) setFrame(peak)
  } catch {
    message('打不开这份录像。请用本页导出的 JSON 文件，最大 256 KB。', 'This recording could not be opened. Use a JSON file exported from this page, up to 256 KB.')
  }
}
$('import').onclick = () => { pause(); $('file').click() }
$('file').onchange = async e => {
  const input = e.target
  await open(input.files[0])
  input.value = ''
}
addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.toggle('drop', !live) } })
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop') })
addEventListener('drop', e => {
  if (!e.dataTransfer?.files.length) return
  e.preventDefault()
  document.body.classList.remove('drop')
  open(e.dataTransfer.files[0])
})

function clearInput() {
  keys.clear()
  strikePointer = false
  cursor = null
  pulse = false
}
function tickLive() {
  let input = 0
  for (const key of keys) input |= mapping[key] || 0
  if (cursor) {
    const p = current.engine.states[current.head].a
    if (Math.abs(cursor.x - p.x / Q) > 12) input |= cursor.x < p.x / Q ? LEFT : RIGHT
    if (Math.abs(cursor.y - p.y / Q) > 14) input |= cursor.y < p.y / Q ? UP : DOWN
  }
  if (strikePointer || pulse) input |= STRIKE
  pulse = false
  // The sparring partner reacts to a five-tick-old game state. Only the
  // resulting key mask is sent over the simulated link, never that state.
  const past = current.reference[Math.max(0, current.head - 5)]
  current.tick(input, bot(past, 1, current.head + 1, config.seed))
  frame = current.head
}

function switchSession(enabled) {
  live = enabled
  frozen = false
  document.body.classList.toggle('live', live)
  clearInput()
  $('live-bar').hidden = !live
  $('replay-bar').hidden = live
  $('status').hidden = true
  for (const control of all('#start, #import, #export, #views button, #network input, #network button, #timeline')) control.disabled = live
}
function startGame() {
  pause()
  message()
  cancelAnimationFrame(rebuild)
  switchSession(true)
  current = new Lab(config)
  stats = null
  source = 'live'
  mode = 'overlay'
  tickLive()
  paint()
  const top = $('screen').getBoundingClientRect().top
  if (top < 0 || top + $('screen').offsetHeight + 80 > innerHeight) $('screen').scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' })
  $('live-pause').focus({ preventScroll: true })
  resume()
}
function endGame() {
  cancelAnimationFrame(animation)
  switchSession(false)
  current.finish()
  recording = current.tape().inputs
  source = 'mine'
  ended = true
  prepare()
  $('play').focus({ preventScroll: true })
}
function pauseCard() {
  text('status-title', L('已暂停', 'Paused'))
  text('status-note', L('按 Esc 或点「继续」', 'Press Esc or choose Resume'))
  $('status').hidden = false
}
function toggleFreeze() {
  if (!live) return
  frozen = !frozen
  clearInput()
  text('live-pause', frozen ? L('继续', 'Resume') : L('暂停', 'Pause'))
  if (frozen) {
    cancelAnimationFrame(animation)
    pauseCard()
  } else {
    $('status').hidden = true
    resume()
  }
}
$('start').onclick = startGame
$('live-pause').onclick = toggleFreeze
$('stop').onclick = endGame
$('strike').onpointerdown = e => {
  if (!live || frozen) return
  $('strike').setPointerCapture(e.pointerId)
  strikePointer = true
  pulse = true
}
$('strike').onlostpointercapture = () => { strikePointer = false }
$('strike').onclick = e => { if (!e.detail && live && !frozen) pulse = true }
function target(e) {
  const box = $('arena').getBoundingClientRect()
  cursor = { x: Math.min(405, (e.clientX - box.left) * 1000 / box.width), y: (e.clientY - box.top) * 480 / box.height }
}
$('arena').onpointerdown = e => {
  if (!live || frozen || !e.isPrimary) return
  $('arena').setPointerCapture(e.pointerId)
  target(e)
}
$('arena').onpointermove = e => { if (cursor && e.isPrimary && $('arena').hasPointerCapture(e.pointerId)) target(e) }
$('arena').onlostpointercapture = () => { cursor = null }

const mapping = { ArrowLeft: LEFT, KeyA: LEFT, ArrowRight: RIGHT, KeyD: RIGHT, ArrowUp: UP, KeyW: UP, ArrowDown: DOWN, KeyS: DOWN, Space: STRIKE }
addEventListener('keydown', e => {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  if (live) {
    if (e.code === 'Escape' && !e.repeat) { e.preventDefault(); toggleFreeze(); return }
    if (frozen || !mapping[e.code]) return
    e.preventDefault()
    keys.add(e.code)
    if (e.code === 'Space' && !e.repeat) pulse = true
  } else if (!e.target.closest?.('input,select,button,a,summary')) {
    if (e.code === 'ArrowLeft') { e.preventDefault(); setFrame(frame - 1) }
    if (e.code === 'ArrowRight') { e.preventDefault(); setFrame(frame + 1) }
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) togglePlayback() }
  }
})
addEventListener('keyup', e => {
  // A focused button must not be pressed by the same Space that strikes.
  if (live && !frozen && e.code === 'Space') e.preventDefault()
  keys.delete(e.code)
})
function interrupt() {
  clearInput()
  if (live && !frozen) toggleFreeze()
  else pause()
}
addEventListener('blur', interrupt)
document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt() })
$('lang').onclick = () => {
  lang = L('en', 'zh')
  memory.set('akuya-lang', lang)
  speak()
  paint()
  const url = new URL(location)
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', lang)
    history.replaceState(history.state, '', url)
  }
}

/** ?seed=…&delay=…&jitter=…&loss=…&reorder=…&prediction=…&frame=… restores a shared experiment. */
function fromAddress() {
  const next = { ...DEFAULT }
  for (const key of ['seed', ...fields]) if (asked.has(key)) next[key] = Number(asked.get(key))
  if (asked.has('prediction')) next.prediction = asked.get('prediction')
  try {
    new Lab(next)
    config = next
    const f = Number(asked.get('frame'))
    if (Number.isInteger(f) && f >= 1 && f <= ROUND) frame = f
  } catch { message('链接里的参数不对，已换成示例。', 'The link has invalid settings, so this is the example.') }
}
fromAddress()
speak()
current = run(config)
recording = current.tape().inputs
prepare()
new ResizeObserver(() => { chart(); present() }).observe($('screen'))
