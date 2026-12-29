import { Q, TOP, BOTTOM, boosted, COOLDOWN, ROUND, HZ } from './arena.mjs'
import { randomBits } from './rollback.mjs'

// Vector scenery is baked once per backing-store size. No rendering values feed
// back into the simulation. The same state and frame always draw the same pose.
const cyan = '#65f8e9', ember = '#ffa365', ink = '#111729', snow = '#fffaf1'
const TAU = Math.PI * 2

function poly(g, color, pts) {
  g.beginPath()
  g.moveTo(pts[0], pts[1])
  for (let i=2; i<pts.length; i+=2) g.lineTo(pts[i],pts[i+1])
  g.closePath()
  g.fillStyle=color
  g.fill()
}
function line(g, color, width, ...points) {
  g.strokeStyle=color
  g.lineWidth=width
  g.beginPath()
  g.moveTo(points[0], points[1])
  for (let i=2;i<points.length;i+=2) g.lineTo(points[i], points[i+1])
  g.stroke()
}
function rect(g,c,x,y,w,h) {
  g.fillStyle=c
  g.fillRect(x,y,w,h)
}
function orb(g,c,x,y,r) {
  g.beginPath()
  g.arc(x,y,r,0,TAU)
  g.fillStyle=c
  g.fill()
}
function ring(g,c,x,y,r,w,start=0,end=TAU) {
  g.beginPath()
  g.arc(x,y,r,start,end)
  g.strokeStyle=c
  g.lineWidth=w
  g.stroke()
}
function halo(g,c,x,y,r) {
  const gradient = g.createRadialGradient(x,y,1,x,y,r)
  gradient.addColorStop(0,c)
  gradient.addColorStop(1,c.slice(0,7)+'00')
  rect(g,gradient,x-r,y-r,r*2,r*2)
}
function tint(g,top,bottom,colors) {
  const gradient=g.createLinearGradient(0,top,0,bottom)
  for (const [pos,c] of colors) gradient.addColorStop(pos,c)
  return gradient
}
function type(g,c,value,x,y,size,align='left',weight=700) {
  g.font=weight+' '+size+'px ui-monospace, Menlo, Consolas, monospace'
  g.fillStyle=c
  g.textAlign=align
  g.fillText(value,x,y)
}

function shrine(g, x, y, scale, seed) {
  const rand = () => (seed() % 100) / 100
  g.save()
  g.translate(x,y)
  g.scale(scale,scale)
  rect(g,'#352c50',-21,-145,42,145)
  for(let k=0;k<5;k++) {
    const w=68-k*7
    const h=-30-k*27
    const body='#352c50', edge='#b46866'
    rect(g,body,-w*.55,h-3,w*1.1,33)
    rect(g,'#68415a',-w*.48,h+8,w*.96,12)
    for(let i=-w*.46;i<w*.4;i+=6) rect(g,rand()>.28?'#ffb176':'#b16360',i,h+10,2.3,8)
    poly(g,'#282643',[-w-5,h-8,-w*.64,h-6,-w*.3,h-18,0,h-26,w*.3,h-18,w*.64,h-6,w+5,h-8,w-6,h+2,w*.4,h+6,-w*.4,h+6,-w+6,h+2])
    line(g,edge,1.9,-w-4,h-8,-w*.55,h-4,0,h-26,w*.56,h-5,w+5,h-8)
    for(const j of [-1,1]){
      rect(g,'#2b2949',w*.8*j,h+1,1.5,9)
      orb(g,'#ff966d',w*.8*j,h+10,2)
    }
  }
  line(g,'#2c2a46',2,0,-152,0,-210)
  for(let i=0;i<6;i++)orb(g,'#2c2a46',0,-168-i*5,4-i*.44)
  g.restore()
}

function landscape(g) {
  const seed = randomBits(927613)
  const rnd = () => seed()/4294967296
  rect(g,tint(g,0,356,[[0,'#151c41'],[.24,'#4c477c'],[.47,'#bd637c'],[.65,'#fa966e'],[.79,'#ffbb8a'],[1,'#df7380']]),0,0,1000,480)
  halo(g,'#ffb26aa0',501,213,322)
  for(let i=0;i<120;i++){
    const x=rnd()*1000, y=rnd()*156
    if(rnd()>.6)orb(g,'#dbdae988',x,y,.4+rnd()*.85)
  }
  // The split solar disc and cloud bands.
  g.save()
  g.beginPath()
  g.arc(500,211,96,0,TAU)
  g.clip()
  const sun=tint(g,103,295,[[0,'#fff7bc'],[.47,'#ffd889'],[1,'#ff9163']])
  rect(g,sun,396,109,208,63)
  let row=173
  for(let i=0;i<9;i++){
    rect(g,sun,395,row,210,13-i*.97)
    row += 14
  }
  g.restore()
  ring(g,'#ffecc285',500,211,106,.85)
  ring(g,'#ffecc23a',500,211,111,.85)
  for(let i=0;i<48;i++){
    const x=rnd()*1050-60, y=84+rnd()*139, width=24+rnd()*141
    poly(g,i%4?'#ffb49736':'#483c7060',[x,y,x+width*.63,y-1,x+width*.82,y+1,x+width,y+4,x+width*.2,y+4])
  }
  // Layered irregular ridgelines.
  for(let layer=0;layer<3;layer++){
    let x=-40
    const pts=[x,345]
    while(x<1050){
      const y=251+layer*22-52*Math.abs(x-500)/500 + Math.sin(x/38+layer)*12 - rnd()*25
      pts.push(x,y)
      x+=7+rnd()*32
    }
    pts.push(1080,345)
    poly(g,['#bf6975','#935672','#6e4766'][layer],pts)
  }
  // A forest of rooflines. The skyline recedes toward open water.
  for(let i=0;i<117;i++){
    const x=rnd()*1000
    const y=303-(Math.abs(x-500)/5)*rnd()-rnd()*27
    const width=5+rnd()*18
    rect(g,'#654566',x,y,width,326-y)
    rect(g,'#976074',x+(x>500?0:width-3),y,3,326-y)
    if(rnd()>.6)rect(g,'#563c62',x+width/2,y-rnd()*21,1,24)
    if(rnd()>.6)for(let z=y+5;z<315;z+=6)rect(g,'#f79a7e',x+3,z,width*.32,1)
  }
  shrine(g,704,320,.84,seed)
  shrine(g,333,319,.56,seed)
  // Water and reflected sunset.
  rect(g,tint(g,312,436,[[0,'#935779'],[.35,'#613c68'],[1,'#202441']]),0,312,1000,140)
  halo(g,'#ff886971',500,314,158)
  for(let i=0;i<480;i++){
    const x=rnd()*1000, y=rnd()*113+314
    const col=Math.abs(x-500)<(y-280)*.76+rnd()*45?'#ffb17baa':'#ce789543'
    rect(g,col,x,y,rnd()*29+.3,.5+rnd()*1.4)
  }
  // Far bridge and torii, offset from the playable shields.
  for(const dir of [-1,1]){
    g.save()
    g.translate(500,0);g.scale(dir,1)
    for(let f=0;f<8;f++)rect(g,'#373255',60+f*70,329,7,26-rnd()*8)
    rect(g,'#353050',20,325,480,6)
    rect(g,'#52365a',15,319,485,2)
    for(let i=0;i<45;i++)rect(g,'#442d51',20+i*11,317,2,10)
    for(const x of [156,322,408]){
      rect(g,'#353052',x-1,278,3,45)
      orb(g,'#ffbb87',x,278,3.3)
      halo(g,'#ffad7699',x,278,18)
    }
    g.restore()
  }
  for(const dx of [-1,1])poly(g,'#412d4e',[500+dx*25,253,500+dx*32,253,500+dx*35,344,500+dx*26,344])
  poly(g,'#493150',[445,245,474,250,526,250,555,245,546,256,454,256])
  rect(g,'#493150',457,265,86,4)
  rect(g,'#493150',497,254,6,14)
  // Framing walkways, antennas, utility lines, lit shutters.
  for(const side of [0,1]){
    g.save()
    if(side){g.translate(1000,0);g.scale(-1,1)}
    for(let i=0;i<11;i++){
      const x=i*25-12, y=148+i*19+rnd()*46
      rect(g,'#2b2a4b',x,y,49,432-y)
      rect(g,'#43385c',x+43,y,6,432-y)
      rect(g,'#2b2547',x-5,y-5,58,6)
      for(let pos=y+6;pos<379;pos+=10){
        rect(g,rnd()>.7?'#db7a71':'#423d63',x+5,pos,17,2)
      }
    }
    for(const x of [91,269]){
      const y=x===91?106:235
      rect(g,'#20223d',x,y,4,417-y)
      for(let r=0;r<3;r++){
        rect(g,'#292747',x-13,y+8*r,29,3)
        g.beginPath()
        g.moveTo(x,y+r*8)
        g.quadraticCurveTo(x-122,y+35+r*13,x-219,y-39+r*8)
        g.strokeStyle='#212340'
        g.lineWidth=1.3
        g.stroke()
      }
    }
    for(let i=0;i<19;i++){
      const x=17*i-10,y=303+i*5+rnd()*27
      poly(g,'#151c33',[x-8,434,x+7,y+14,x+15,y,x+58,y+8,x+57,438])
      for(let j=0;j<2;j++)rect(g,'#393559',x+14,y+8+j*8,21,3)
    }
    // Barrier wall with segmented power rails.
    const neon=side?ember:cyan
    poly(g,'#161c31',[0,0,87,0,68,92,38,131,38,347,57,374,91,432,0,434])
    poly(g,'#352f4f',[5,99,58,99,27,146,27,344,6,353])
    line(g,'#5a5771',2,81,83,38,134,38,345,89,427)
    for(let i=0;i<9;i++){
      const y=145+i*21
      rect(g,neon,31,y,3,14)
      rect(g,'#625776',15,y+9,7,2)
    }
    g.restore()
  }
  rect(g,tint(g,15,128,[[0,'#111830dc'],[1,'#18143500']]),0,0,1000,128)
  rect(g,tint(g,320,435,[[0,'#201d4100'],[1,'#101a36b5']]),0,320,1000,118)
  for(let x=60;x<=940;x+=10) {
    rect(g,'#eae8ff44',x,TOP,1,x%50===0?6:3)
    rect(g,'#eae8ff44',x,BOTTOM-3,1,x%50===0?7:3)
  }
  line(g,'#f2f0ff5b',1,79,TOP,921,TOP)
  rect(g,'#111829',0,BOTTOM,1000,48)
  for(let a=0;a<2;a++){
    const x=a*500
    rect(g,a?ember:cyan,x,BOTTOM,500,2)
    rect(g,'#323149',x+14,441,472,5)
    for(let j=0;j<18;j++)poly(g,'#24293d',[x+j*28,450,x+j*28+13,450,x+j*28+6,462,x+j*28-7,462])
  }
  line(g,'#55516a',1,0,470,1000,470)
  for(const [x,dir] of [[0,1],[1000,-1]]){
    for(let j=0;j<14;j++)rect(g,dir===1?cyan:ember,x+dir*(10+j*17),470,dir*12,2)
  }
}

function pilot(g,p,side,f,ghost=false,reduced=false) {
  const tint = side ? ember : cyan
  const light=side?'#ffe4b7':'#cdfaff'
  const dark=side?'#822f45':'#146083'
  const trim=side?'#ff643f':'#188ec6'
  const dir=side?-1:1
  const px=p.x/Q,py=p.y/Q
  const wobble=reduced?0:Math.cos(f/3)*2
  g.save()
  g.translate(px,py)
  g.scale(dir,1)
  if(ghost){
    g.globalAlpha=.48
    g.filter='brightness(1.4)'
  }
  g.save()
  g.rotate(p.vy*.0018)
  // Reactor plume, fin stack and chamfered carbon hull.
  halo(g,tint+'52',-20,2,60)
  poly(g,tint+'44',[-18,-15,-99+wobble,0,-21,12])
  poly(g,tint,[-25,-8,-63-wobble*3,0,-25,7])
  poly(g,snow,[-23,-4,-47+wobble,0,-23,4])
  for(const s of [-1,1]){
    g.save();g.scale(1,s)
    poly(g,ink,[-12,0,-32,9,-53,54,-21,40,-2,20,7,7])
    poly(g,dark,[-18,4,-32,13,-48,48,-24,37,-6,12])
    poly(g,light,[-30,15,-42,43,-33,35,-19,8])
    poly(g,trim,[-29,17,-45,46,-22,32,-6,11])
    poly(g,tint,[-19,18,-30,35,-14,26,-9,19])
    poly(g,ink,[-35,3,-46,13,-34,21,-12,15,-4,8])
    poly(g,'#41435d',[-26,6,-39,13,-32,16,-13,14,-8,9])
    poly(g,light,[-27,7,-37,12,-21,10,-15,7])
    line(g,tint,1.7,-35,17,-24,14)
    g.restore()
  }
  poly(g,ink,[-23,-19,-5,-23,9,-18,21,-7,16,10,3,20,-19,16,-28,4])
  poly(g,dark,[-20,-13,2,-18,16,-7,9,8,-9,15,-23,4])
  poly(g,trim,[-10,-21,5,-17,17,-9,-6,-9,-21,-2])
  poly(g,light,[-11,-20,6,-17,15,-10,-5,-13,-19,-9])
  poly(g,ink,[-7,-8,19,-6,24,1,10,9,-4,7,-11,0])
  poly(g,tint,[-4,-4,17,-3,8,2,0,2])
  poly(g,snow,[2,-4,16,-3,7,-1,2,-1])
  poly(g,light,[4,8,18,5,9,14,-2,16])
  poly(g,trim,[-26,-12,-43,-33,-16,-18,-8,-13])
  orb(g,ink,-17,2,9)
  ring(g,tint,-17,2,6.4,2)
  orb(g,snow,-17,2,2.7)
  g.restore()
  // Shield plane is aligned with the real physics plane at x=30.
  const reach=boosted(p)?81:43
  const power=boosted(p)
  g.save()
  g.shadowColor=tint
  g.shadowBlur=power&&!reduced?18:8
  line(g,tint,power?7:4,21,-reach,30,-reach+11,30,reach-11,21,reach)
  line(g,snow,1.5,21,-reach,30,-reach+11,30,reach-11,21,reach)
  g.restore()
  for(const j of [-1,1]){
    poly(g,ink,[11,j*(reach+3),22,j*(reach+8),32,j*(reach-6),20,j*(reach-4)])
    poly(g,tint,[16,j*(reach+3),21,j*(reach+4),28,j*(reach-3),21,j*(reach-2)])
  }
  if(power){
    for(let j=-5;j<6;j++) line(g,tint+'a8',1,17,j*12,29,j*12+5)
  }
  if(p.hit&&!ghost){
    halo(g,tint+'ac',29,0,35+p.hit*3)
    if(!reduced){
      for(let j=0;j<15;j++){
        const angle= -1.55+j*.22
        const dist=(16-p.hit)*(2+j%5)
        line(g,j%2?tint:snow,1+j%3,30+Math.cos(angle)*dist,Math.sin(angle)*dist,30+Math.cos(angle)*(dist+11),Math.sin(angle)*(dist+11))
      }
    }
  }
  g.restore()
}

function paintOrb(g, history, f, ghost, reduced) {
  const current=history[f]
  const o=current.orb, x=o.x/Q,y=o.y/Q
  const color=o.vx>0?cyan:ember
  g.save()
  if(ghost)g.globalAlpha=.4
  for(let i=reduced?4:11;i>=1;i--){
    const a=history[f-i], b=history[f-i+1]
    if(!a||!b||a.serve||b.serve||a.orb.vx*b.orb.vx<0)continue
    g.globalAlpha=(ghost?.16:.72)*(1-i/12)
    line(g,color,17-i*1.2,a.orb.x/Q,a.orb.y/Q,b.orb.x/Q,b.orb.y/Q)
  }
  g.globalAlpha=ghost?.35:1
  halo(g,color+'b0',x,y,40)
  orb(g,ink,x,y,14)
  ring(g,color,x,y,13,2.5)
  orb(g,'#fffbe5',x,y,8)
  const theta=reduced?0:f*.15
  for(let j=0;j<3;j++)ring(g,snow,x,y,17,1.7,theta+j*TAU/3,theta+j*TAU/3+1.25)
  g.restore()
}

function score(g,s,f,frames) {
  for (let side=0;side<2;side++) {
    const p=side?s.b:s.a, dir=side?-1:1, anchor=side?1000:0, tint=side?ember:cyan
    g.save()
    g.translate(anchor,0);g.scale(dir,1)
    poly(g,'#0e1629d6',[0,0,411,0,393,61,0,61])
    poly(g,tint,[0,0,11,0,11,61,0,61])
    for(let i=0;i<12;i++){
      const x=28+i*24
      poly(g,i<Math.floor((1-p.cd/COOLDOWN)*12)?tint:'#464258',[x+4,40,x+25,40,x+21,47,x,47])
    }
    g.restore()
    type(g,snow,side?'02  /  EMBER':'01  /  TIDE',anchor+dir*28,30,18,side?'right':'left')
    type(g,tint,String(p.score).padStart(2,'0'),anchor+dir*357,43,35,'center',900)
  }
  const remain=Math.max(0,Math.ceil((frames-f)/HZ))
  type(g,snow,'00:'+String(remain).padStart(2,'0'),500,37,26,'center')
  type(g,'#ffe5d0','RALLY  '+String(s.rally).padStart(2,'0'),500,57,12,'center')
  if(s.serve && f<frames){
    const msg = s.point ? (s.point===1?'TIDE  +1':'EMBER  +1'):'READY'
    rect(g,'#0c142bcf',422,193,156,38)
    type(g,snow,msg,500,219,22,'center')
  }
}

export function renderer(canvas) {
  const g = canvas.getContext('2d')
  const cache = document.createElement('canvas')
  let scale = 0
  function resize(){
    const width = Math.round(canvas.getBoundingClientRect().width)
    const ratio = Math.min(2, Math.max(1,width*(window.devicePixelRatio||1)/1000))
    if(scale===ratio)return
    scale = ratio
    canvas.width=cache.width=Math.round(1000*ratio)
    canvas.height=cache.height=Math.round(480*ratio)
    const bg=cache.getContext('2d')
    bg.setTransform(ratio,0,0,ratio,0,0)
    landscape(bg)
  }
  return function draw(lab,f,mode,reduced,live=false) {
    resize()
    g.setTransform(1,0,0,1,0,0)
    g.drawImage(cache,0,0)
    g.setTransform(scale,0,0,scale,0,0)
    const e=lab.engine, history=mode==='first'?e.shown:e.states
    const s=history[f], previous=e.shown[f]
    if(mode==='overlay'&&!live){
      const a=previous.b, b=s.b
      if(Math.hypot(a.x-b.x,a.y-b.y)>Q*2) {
        pilot(g,a,1,f,true,reduced)
        g.save()
        g.setLineDash([4,5])
        line(g,'#fff8c9',1.8,a.x/Q,a.y/Q,b.x/Q,b.y/Q)
        g.restore()
        ring(g,'#fff6dd',a.x/Q,a.y/Q,4,1.5)
      }
      if(Math.hypot(previous.orb.x-s.orb.x,previous.orb.y-s.orb.y)>Q*6){
        paintOrb(g,e.shown,f,true,reduced)
      }
    }
    pilot(g,s.a,0,f,false,reduced)
    pilot(g,s.b,1,f,false,reduced)
    paintOrb(g,history,f,false,reduced)
    score(g,s,f,live?ROUND:lab.head)
  }
}
