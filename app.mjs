import { DEFAULT, Lab, run, parseTape } from './lab.mjs'
import { Q, HZ, ROUND, LEFT, RIGHT, UP, DOWN, STRIKE, bot } from './arena.mjs'
import { renderer } from './scene.mjs'

const $ = id => document.getElementById(id)
const text = (id, content) => { $(id).textContent = content }
const group = id => [...$(id).querySelectorAll('button')]
const media = matchMedia('(prefers-reduced-motion: reduce)')
const draw = renderer($('arena'))
const fields = ['delay', 'jitter', 'loss', 'reorder']
const presets = {
  ideal: { delay:0, jitter:0, loss:0, reorder:0 },
  normal: DEFAULT,
  chaos: { delay:270, jitter:150, loss:30, reorder:45 }
}
const symbols = [[LEFT,'左'],[RIGHT,'右'],[UP,'上'],[DOWN,'下'],[STRIKE,'击']]
const inputLabel = mask => symbols.filter(([flag]) => mask & flag).map(([,s]) => s).join('') || '停'
const seconds = frames => (frames/HZ).toFixed(2)
const formatted = v => v.toLocaleString('en-US')
const initialInstructions = $('controls').innerHTML

let current = run(), config = DEFAULT, recording = current.tape().inputs
let source = '示例录像', frame = 955, mode = 'overlay'
let playing = false, live = false, frozen = false
let last = 0, accrued = 0, animation = 0, rebuild = 0
let keys = new Set(), cursor = null, strikePointer = false, pulse = false
let stats, peak = 1, alternate
let resultVisible = false
const pad = n => String(n).padStart(4,'0')

function message(value='') {
  $('message').hidden = !value
  text('message', value)
}

function syncConfig() {
  for (const key of fields) {
    $(key).value = config[key]
    paintSlider(key)
  }
  $('seed').value = config.seed
  for (const button of group('presets')) {
    const p = presets[button.dataset.net]
    button.setAttribute('aria-pressed', fields.every(key => config[key] === p[key]))
  }
  for (const b of group('policy')) b.setAttribute('aria-pressed',b.dataset.policy === config.prediction)
  for (const b of group('views')) b.setAttribute('aria-pressed',b.dataset.mode === mode)
}

function paintSlider(key) {
  const el = $(key)
  el.style.setProperty('--fill', (100 * el.valueAsNumber / el.max)+'%')
  text(key+'-out',(key==='jitter'?'±':'')+el.value+(['jitter','delay'].includes(key)?' ms':'%'))
}

function metric(id,n,suffix='') {
  text(id,n)
  if (suffix) {
    const unit = document.createElement('small')
    unit.textContent = suffix
    $(id).append(unit)
  }
}

function report() {
  const engine = current.engine
  metric('rollbacks',formatted(engine.rollbacks))
  metric('depth',engine.maxDepth,'帧')
  metric('cost',formatted(engine.replayed),'帧')
  metric('p95',stats ? stats.p95.toFixed(1) : '—','px')
  const result = current.verified
  $('verified').dataset.ok = !result || result.ok
  $('verified').querySelector('span').textContent = !result
    ? '已确认至第 '+engine.confirmed+' 帧'
    : result.ok ? result.matches+' / '+current.head+' 帧全部一致'
    : '首次偏离 F'+(result.first?.frame ?? '?')+' · '+(result.first?.field ?? '缺少输入')
  text('packet-count','丢失 '+formatted(current.link.dropped)+' 包 · 乱序抵达 '+formatted(current.link.outOfOrder)+' 包')
}

function compare() {
  const tbody = $('compare')
  tbody.replaceChildren()
  for (const strategy of ['hold','idle']) {
    const selected = config.prediction === strategy
    const info = selected ? stats : alternate.summary()
    const check = selected ? current.verified : alternate.verified
    const tr = document.createElement('tr')
    if (selected) tr.className = 'selected'
    for (const field of [strategy==='hold'?'沿用':'归零',formatted(info.wrong),formatted(info.rollbacks),formatted(info.replayed),
      info.p95.toFixed(1)+' px',check.matches+' / '+info.frames]) {
      const td = document.createElement('td')
      td.textContent = field
      tr.append(td)
    }
    tbody.append(tr)
  }
}

function displayEvent(index) {
  const events = current.events
  $('changes').hidden = !events.length
  if (!events.length) return
  const i = Math.max(0, Math.min(index, events.length-1))
  const event = events[i]
  $('event').max = events.length
  $('event').value = i+1
  text('event-num', (i+1)+' / '+events.length)
  $('earlier').disabled = i===0
  $('later').disabled = i===events.length-1
  const packet = current.packets[event.from]
  const reason = 'F'+event.from+' 的按键由「'+inputLabel(event.predicted)+'」更正为「'+inputLabel(event.actual)+'」。'
  const retry = packet.drops ? '此包重传 '+packet.drops+' 次。' : ''
  text('event-info','时钟 '+event.clock+' 收到 '+event.batch+' 包。'+reason+retry+
    '从 F'+event.from+' 重演到 F'+event.to+'，共 '+event.depth+' 帧。重演前后，远端机甲在 F'+event.to+' 的位置相差 '+event.jump.toFixed(1)+' px。')
  text('trigger','查看触发帧 F'+event.from)
  $('trigger').onclick=()=>setFrame(event.from)
}
$('earlier').onclick=()=>displayEvent($('event').valueAsNumber-2)
$('later').onclick=()=>displayEvent($('event').valueAsNumber)
$('event').oninput=e=>displayEvent(e.target.valueAsNumber-1)

function chart() {
  const canvas = $('chart')
  const { width, height } = canvas.getBoundingClientRect()
  const ratio = Math.min(devicePixelRatio||1,2)
  canvas.width = Math.round(width*ratio)
  canvas.height = Math.round(height*ratio)
  const g = canvas.getContext('2d')
  g.setTransform(ratio,0,0,ratio,0,0)
  const split = Math.floor(height*.59)
  g.fillStyle = '#253143'
  g.fillRect(0,split,width,1)
  for(let i=1;i<12;i++) g.fillRect(Math.floor(i*width/12),0,1,height)
  const length = live ? ROUND : current.head
  const bins = Math.max(2,Math.floor(width/3))
  const column = f => Math.min(bins-1,Math.floor((f-1)*bins/Math.max(1,length-1)))
  const errors = new Float64Array(bins), depths = new Uint16Array(bins)
  let maxError = 1
  for(let f=1;f<=current.head;f++){
    const i = column(f)
    errors[i] = Math.max(errors[i],current.errors[f])
    maxError = Math.max(maxError,errors[i])
  }
  for(const event of current.events){
    const idx = column(event.clock)
    depths[idx] = Math.max(depths[idx],event.depth)
  }
  for(let x=0;x<bins;x++){
    const px=Math.floor(x*width/bins)
    if(errors[x]>0){
      g.fillStyle='#f3a174'
      g.fillRect(px,split-2,2,-Math.ceil((split-5)*errors[x]/maxError))
    }
    if(depths[x]>0){
      g.fillStyle='#5fc7bb'
      g.fillRect(px,split+3,2,Math.ceil((height-split-6)*depths[x]/current.engine.maxDepth))
    }
  }
}

function present() {
  const n = live ? ROUND : current.head
  const engine = current.engine
  draw(current,frame,mode,media.matches,live)
  const at = current.packets[frame]
  text('frame','F'+pad(frame)+' / '+n)
  text('time',seconds(frame)+' / '+seconds(n)+' s')
  $('timeline').max = n
  $('timeline').value = frame
  $('needle').style.left = 'calc('+100*(frame-1)/Math.max(1,n-1)+'% - 1px)'
  $('prev').disabled = live || frame<=1
  $('next').disabled = live || frame>=n
  const arrived = !live || at.at <= frame
  text('input-detail',inputLabel(engine.guesses[frame])+' → '+(arrived?inputLabel(at.input):'待收包'))
  text('arrival',arrived?'F'+pad(at.at)+' (+'+(at.at-frame)+')':'传输中')
  $('arrival').title = arrived?'丢失 '+at.drops+' 次，额外排队 '+at.hold+' 帧'+(at.reordered?'，乱序抵达':''):''
  text('offset',current.errors[frame].toFixed(1)+' px')
  text('redone',current.revisions[frame]+' 次')
  if (!live && frame===n && resultVisible) {
    const final = engine.states[n]
    const result = final.a.score === final.b.score?'平局':final.a.score>final.b.score?'青队获胜':'橙队获胜'
    text('status-title',result+' · '+final.a.score+' : '+final.b.score)
    text('status-note','拖动时间轴复盘，导出后可保留录像')
    $('status').hidden = false
  } else if (!frozen) $('status').hidden = true
}

function prepare() {
  stats = current.summary()
  peak = current.errors.indexOf(stats.worst) || 1
  const prediction = config.prediction === 'hold' ? 'idle' : 'hold'
  alternate = run({...config, prediction}, recording)
  text('source',source)
  frame = Math.min(frame,current.head)
  $('worst').disabled = stats.worst===0
  syncConfig()
  compare()
  report()
  chart()
  nearestEvent()
  present()
}

function nearestEvent(){
  const exact = current.events.findIndex(event=>event.from===frame)
  const after = current.events.findIndex(event=>event.clock>=frame)
  displayEvent(exact>=0 ? exact : after>=0 ? after : current.events.length-1)
}

function simulate(next, inputs=recording) {
  if(live)return
  pause()
  cancelAnimationFrame(rebuild)
  message()
  resultVisible=false
  config = next
  current = run(config, inputs ?? undefined)
  recording = current.tape().inputs
  prepare()
}

function setFrame(f) {
  if (live)return
  pause()
  frame=Math.max(1,Math.min(current.head,f))
  resultVisible=false
  nearestEvent()
  present()
}

function pause() {
  playing=false
  cancelAnimationFrame(animation)
  $('play').querySelector('use').setAttribute('href','#i-play')
  $('play').setAttribute('aria-label','播放录像')
}

function animate(now) {
  if(!playing && (!live || frozen))return
  accrued += Math.min(200,now-last)*HZ/1000*(live?1:Number($('speed').value))
  last = now
  if (accrued>=1){
    const count = Math.floor(accrued)
    accrued -= count
    if(live) {
      for(let i=0;i<count && current.head<ROUND;i++) tickLive()
      if(current.head>=ROUND){endGame();return}
      if(frame%5<count){chart();report()}
    } else {
      frame=Math.min(current.head,frame+count)
      if(frame===current.head)pause()
    }
    present()
  }
  if(playing || (live && !frozen))animation = requestAnimationFrame(animate)
}

function resume() {
  cancelAnimationFrame(animation)
  accrued=0
  last=performance.now()
  animation=requestAnimationFrame(animate)
}

function togglePlayback(){
  if(live)return
  if(playing){pause();return}
  resultVisible=false
  if(frame===current.head) frame=1
  playing=true
  $('play').querySelector('use').setAttribute('href','#i-pause')
  $('play').setAttribute('aria-label','暂停录像')
  resume()
}

for(const key of fields) $(key).oninput=()=>{
  paintSlider(key)
  cancelAnimationFrame(rebuild)
  rebuild=requestAnimationFrame(()=>{
    const values=Object.fromEntries(fields.map(k=>[k,$(k).valueAsNumber]))
    simulate({...config,...values})
  })
}

for(const b of group('presets')) b.onclick=()=>{
  const p=presets[b.dataset.net]
  simulate({...config,...Object.fromEntries(fields.map(k=>[k,p[k]]))})
}
for(const b of group('policy')) b.onclick=()=>simulate({...config,prediction:b.dataset.policy})
for(const b of group('views')) b.onclick=()=>{
  mode=b.dataset.mode
  for (const item of group('views')) item.setAttribute('aria-pressed',item===b)
  present()
}

$('seed-form').onsubmit=e=>{
  e.preventDefault()
  const seed=Number($('seed').value)
  if(!Number.isInteger(seed)||seed<1||seed>0xffffffff){message('请输入 1 到 4294967295 之间的整数种子。');return}
  simulate({...config,seed},source==='示例录像'?null:recording)
}
$('shuffle').onclick=()=>{
  $('seed').value=1+Math.floor(Math.random()*999999)
  $('seed-form').requestSubmit()
}
$('reset').onclick=()=>simulate({...DEFAULT,seed:config.seed})
$('demo').onclick=()=>{
  frame=955
  source='示例录像'
  recording=undefined
  mode='overlay'
  simulate(DEFAULT)
}
$('timeline').oninput=e=>setFrame(e.target.valueAsNumber)
$('play').onclick=togglePlayback
$('prev').onclick=()=>setFrame(frame-1)
$('next').onclick=()=>setFrame(frame+1)
$('worst').onclick=()=>setFrame(peak)
$('export').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(current.tape())],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=url
  a.download='rollback-'+config.seed+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
$('import').onclick=()=>{pause();$('file').click()}
$('file').onchange=async e=>{
  const file=e.target.files[0]
  if(!file)return
  try {
    if(file.size>256000)throw new Error('文件超过 256 KB')
    const tape=parseTape(await file.text())
    if(live)return
    source='导入录像'
    frame=1
    simulate(tape.config,tape.inputs)
    if(stats.worst>0)setFrame(peak)
  } catch {
    message('无法读取录像。请使用本工具导出的 JSON 文件，最大 256 KB。')
  } finally {e.target.value=''}
}

function clearInput(){
  keys.clear()
  strikePointer=false
  cursor=null
  pulse=false
}

function tickLive(){
  let input=0
  for(const key of keys) input|=mapping[key]||0
  if(cursor){
    const p=current.engine.states[current.head].a
    if(Math.abs(cursor.x-p.x/Q)>12)input|=cursor.x<p.x/Q?LEFT:RIGHT
    if(Math.abs(cursor.y-p.y/Q)>14)input|=cursor.y<p.y/Q?UP:DOWN
  }
  if(strikePointer||pulse)input|=STRIKE
  pulse=false
  // The sparring partner reacts to a five-tick-old game state. Only the
  // resulting key mask is sent over the simulated link, never that state.
  const past=current.reference[Math.max(0,current.head-5)]
  current.tick(input,bot(past,1,current.head+1,config.seed))
  frame=current.head
}

function switchSession(enabled) {
  live=enabled
  frozen=false
  document.body.classList.toggle('live',live)
  clearInput()
  $('start').hidden=live
  $('demo').disabled=live
  $('live-buttons').hidden=!live
  $('status').hidden=true
  for(const el of document.querySelectorAll('nav button, .track button, .track select, .track input, .network input, .network button, #views button')) el.disabled=live
  if(live){
    $('changes').hidden=true
    text('controls','方向键或拖动画面移动 · 空格强击 · 守住左侧')
    text('live-pause','暂停')
  } else {
    $('controls').innerHTML=initialInstructions
  }
}

function startGame(){
  pause()
  message()
  cancelAnimationFrame(rebuild)
  switchSession(true)
  $('screen').parentElement.scrollIntoView({block:'nearest'})
  current=new Lab(config)
  stats=null
  text('source','对战中')
  tickLive()
  report()
  chart()
  present()
  resume()
}
function endGame(){
  cancelAnimationFrame(animation)
  switchSession(false)
  current.finish()
  recording=current.tape().inputs
  source='我的对战'
  resultVisible=true
  mode='overlay'
  prepare()
}
function toggleFreeze(){
  if(!live)return
  frozen=!frozen
  clearInput()
  if(frozen){
    cancelAnimationFrame(animation)
    text('live-pause','继续')
    text('status-title','比赛暂停')
    text('status-note','按 Esc 或点继续')
    $('status').hidden=false
  } else {
    text('live-pause','暂停')
    $('status').hidden=true
    resume()
  }
}
$('start').onclick=startGame
$('live-pause').onclick=toggleFreeze
$('stop').onclick=endGame
$('strike').onpointerdown=e=>{
  if(!live||frozen)return
  $('strike').setPointerCapture(e.pointerId)
  strikePointer=true
  pulse=true
}
$('strike').onlostpointercapture=()=>strikePointer=false
$('strike').onclick=e=>{if(!e.detail && live && !frozen)pulse=true}
function target(e) {
  const box=$('arena').getBoundingClientRect()
  cursor={
    x:Math.min(405,(e.clientX-box.left)*1000/box.width),
    y:(e.clientY-box.top)*480/box.height
  }
}
$('arena').onpointerdown=e=>{
  if(!live||frozen||!e.isPrimary)return
  $('arena').setPointerCapture(e.pointerId)
  target(e)
}
$('arena').onpointermove=e=>{
  if(cursor&&e.isPrimary&&$('arena').hasPointerCapture(e.pointerId))target(e)
}
$('arena').onlostpointercapture=()=>cursor=null

const mapping={ArrowLeft:LEFT, KeyA:LEFT, ArrowRight:RIGHT, KeyD:RIGHT, ArrowUp:UP, KeyW:UP, ArrowDown:DOWN, KeyS:DOWN, Space:STRIKE}
window.addEventListener('keydown',e=>{
  if(e.altKey||e.metaKey||e.ctrlKey)return
  if(live){
    if(e.code==='Escape'&&!e.repeat){e.preventDefault();toggleFreeze();return}
    if(frozen || !mapping[e.code])return
    e.preventDefault()
    keys.add(e.code)
    if(e.code==='Space'&&!e.repeat)pulse=true
  } else if(!e.target.closest('input,select,button,a,summary')){
    if(e.code==='ArrowLeft'){e.preventDefault();setFrame(frame-1)}
    if(e.code==='ArrowRight'){e.preventDefault();setFrame(frame+1)}
    if(e.code==='Space'){e.preventDefault();if(!e.repeat)togglePlayback()}
  }
})
window.addEventListener('keyup',e=>keys.delete(e.code))
function interrupt(){
  clearInput()
  if(live&&!frozen)toggleFreeze()
  else pause()
}
window.addEventListener('blur',interrupt)
document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupt()})
new ResizeObserver(()=>{present();chart()}).observe($('screen'))
prepare()
