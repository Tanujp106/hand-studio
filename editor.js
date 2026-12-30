'use strict'
const $ = id => document.getElementById(id)
const keys = Object.keys(D)
const initial = validate(window.studio?.initial || defaults,D)
const storage = window.studio?.initial ? 'handStudio.tanmark.2' : 'handStudio.local.2'
let project = structuredClone(initial)
let ch='a', local=false, scan=false, guides=false, mode='', drag, reference, projectFile
let stroke=0, point=0, zoom=1
const smallScreen=matchMedia('(max-width: 800px)')
smallScreen.onchange=showProof
const past=[], future=[]
const styleFor = c => ({...project.S.global,...project.S.letters[c]})
const sample = () => project.S.alts[ch] || 0
const variant = () => ch+sample()
const source = () => D[ch][sample()]
const geo = () => geometry(ch,source()[0],styleFor(ch))
const lines = () => project.S.points[variant()] || source()[1]
const editable = () => project.S.points[variant()] ??= structuredClone(source()[1])
const message = text => $('message').textContent=text
const pressed = (id,v) => $(id).setAttribute('aria-pressed',!!v)
const svg = (body,box,ink=project.ink) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+
  box.join(' ')+'" color="'+ink+'" fill="currentColor">'+body+'</svg>'

try {
  const saved=localStorage.getItem(storage)
  const legacy=!window.studio?.initial && localStorage.getItem('handStudio1')
  if (saved || legacy) {
    project=validate(saved ? JSON.parse(saved) : {...defaults,S:JSON.parse(legacy)},D)
    $('status').textContent='Draft restored'
  }
} catch { message('Could not restore the local draft. Open a saved JSON file.') }

function remember() {
  past.push(JSON.stringify(project))
  if (past.length>60) past.shift()
  future.length=0
  scan=false
  message('')
}
function saveDraft() {
  try {
    localStorage.setItem(storage,JSON.stringify(project))
    $('status').textContent='Saved locally'
  } catch { $('status').textContent='Autosave unavailable · save JSON' }
}
function historyStep(from,to) {
  if (!from.length) return
  to.push(JSON.stringify(project))
  project=JSON.parse(from.pop())
  drag=null
  scan=false
  message('')
  refresh()
}
function clearReference() {
  if (reference) URL.revokeObjectURL(reference.url)
  reference=null
}
function changeGlyph(c) {
  clearReference()
  ch=c
  local=true
  mode=''
  scan=false
  stroke=point=0
  message('')
  refresh(false)
}

function showProof() {
  const {body,box,missing}=specimen(project,D,scan,guides,smallScreen.matches?6200:11000)
  $('proof').innerHTML=svg(body,box)
  $('warning').textContent=missing.length ? 'Skipped in proof and SVG · '+missing.join(' ') : ''
  $('proofSVG').disabled=!body.includes('<g ')
}
function showGrid() {
  const group=$('group').selectedIndex
  const buttons=keys.filter(c=>(/[a-z]/.test(c)?0:/\d/.test(c)?1:2)===group)
  if ($('grid').dataset.group!==String(group)) {
    $('grid').dataset.group=group
    $('grid').replaceChildren(...buttons.map(c=>{
      const b=document.createElement('button')
      b.title=c
      b.setAttribute('aria-label','Edit '+c)
      b.onclick=()=>changeGlyph(c)
      return b
    }))
  }
  buttons.forEach((c,i)=>{
    const b=$('grid').children[i]
    const [w,body]=glyph(project,D,c,scan)
    const s=project.S
    const modified=s.letters[c] || s.alts[c] || Object.keys(s.points).some(k=>k[0]===c)
    b.setAttribute('aria-pressed',c===ch)
    b.innerHTML=svg(body,[w/2-620,-895,1240,1380],c===ch?'white':'#171717')+(modified?'<i></i>':'')
  })
}

function showCanvas() {
  const [w,body]=glyph(project,D,ch,scan)
  const g=geo()
  const strokes=lines()
  stroke=Math.min(stroke,strokes.length-1)
  point=Math.min(point,strokes[stroke].length-1)
  let dots=''
  if (mode==='nodes') {
    strokes.forEach((line,i)=>line.forEach((p,j)=>{
      if (j%4 && j!==line.length-1 && !(i===stroke && j===point)) return
      const [x,y]=g.map(p)
      const active=i===stroke && j===point
      dots+='<circle data-i="'+i+'" data-j="'+j+'" cx="'+x+'" cy="'+y+'" r="'+(active?30:19)+
        '" fill="'+(active?'#111':'white')+'" stroke="'+(active?'white':'#111')+'" stroke-width="7"/>'
    }))
  }
  const underlay=reference?.key===variant()
  const ref=underlay ? '<image href="'+reference.url+'" opacity=".28" x="'+(w/2-500)+'" y="-800" width="1000" height="910"/>' : ''
  // Center zoom on the actual ink, including unusually tall or slanted samples.
  const box=drag?.box || [w/2-600/zoom,-300-600/zoom,1200/zoom,1200/zoom]
  const rules='<path stroke="#c3c3bf" stroke-width="4" d="M-2000 0H3000 M-2000 -400H3000"/>'
  $('big').innerHTML=svg(ref+rules+body+dots,box)
  if (!drag && mode!=='draw' && mode!=='trace') {
    const canvas=$('big').firstChild
    const ink=canvas.querySelector('path:nth-of-type(2)')
    const bounds=ink.getBBox()
    const matrix=DOMMatrix.fromMatrix(ink.transform.baseVal.consolidate().matrix)
    const center=matrix.transformPoint(new DOMPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2))
    const half=Math.max(600,(bounds.height*matrix.d+200)/2,(bounds.width*matrix.a+200)/2)/zoom
    const cx=underlay?w/2:center.x, cy=underlay?-300:center.y
    canvas.setAttribute('viewBox',[cx-half,cy-half,2*half,2*half].join(' '))
  }
  $('big').classList.toggle('active',!!mode)
  $('strokeTools').hidden=mode!=='nodes'
  $('remove').disabled=strokes.length===1
  if ($('stroke').length!==strokes.length) {
    $('stroke').replaceChildren(...strokes.map((_,i)=>new Option('Stroke '+(i+1),i)))
  }
  $('stroke').value=stroke
  $('clearRef').hidden=!underlay
  $('trace').hidden=!underlay
  $('original').hidden=!project.originals?.[variant()]
  $('tip').textContent=scan ? 'Viewing the original outline. Turn off Original scan to edit.' :
    mode==='nodes' ? 'Drag a point or Shift-drag a stroke. Use [ and ] to select a point, then arrows to move it. Hold Shift for the stroke. Point '+(point+1)+' of '+strokes[stroke].length+'.' :
    mode==='draw' ? 'Draw to add a stroke. Undo removes the last mark.' :
    mode==='trace' ? 'Your first mark replaces this sample’s strokes. Undo restores them. The reference stays out of exports.' :
    'Drop an SVG to replace this sample. Filled shapes import as contour strokes.'
}
function paint(save=true) {
  showProof()
  showCanvas()
  showGrid()
  for (const [id,v] of Object.entries({all:!local,local,compare:scan,guide:guides,nodes:mode==='nodes',draw:mode==='draw',trace:mode==='trace'})) pressed(id,v)
  $('undo').disabled=!past.length
  $('redo').disabled=!future.length
  const other=keys.filter(c=>styleFor(c).pen!=='Round')
  const hint=!window.studio?.initial ? 'Start studio.py with a Tanmark clone for font export.' :
    scan ? 'Turn off Original scan for Round export.' :
    other.length ? 'Use Round for all glyphs. Check '+other.slice(0,8).join(' ')+(other.length>8?'…':'') : 'Builds locally from the current edits.'
  $('fontHint').textContent=hint
  $('ttf').disabled=$('woff2').disabled=$('publish').disabled=!window.studio?.initial || scan || !!other.length
  if (save) saveDraft()
}
function setStyle(k,v) {
  const target=local ? (project.S.letters[ch]??={}) : project.S.global
  target[k]=v
  if (styleFor(ch).pen==='Scan') mode=''
}
function controls() {
  const s=local ? styleFor(ch) : project.S.global
  $('controls').innerHTML='<h2>Pen</h2><label>Brush<select id="pen"></select></label>'
  $('pen').replaceChildren(...brushes.map(p=>new Option(p,p,false,p===s.pen)))
  $('pen').onchange=e=>{ remember(); setStyle('pen',e.target.value); refresh(); $('pen').focus() }
  for (const [k,name,min,max,unit] of ranges) {
    const el=document.createElement('div')
    el.innerHTML=(k==='width'?'<h2>Proportions</h2>':'')+
      '<label for="'+k+'">'+name+'<output>'+s[k]+unit+'</output></label>'+
      '<input type="range" id="'+k+'" min="'+min+'" max="'+max+'" value="'+s[k]+'">'
    $('controls').append(el)
    const a=$(k)
    a.disabled=s.pen==='Scan' && ['weight','smooth','up','down'].includes(k)
    let changing=false
    a.oninput=()=>{
      if (!changing) remember()
      changing=true
      el.querySelector('output').textContent=a.value+unit
      setStyle(k,+a.value)
      paint()
    }
    a.onchange=()=>changing=false
  }
}
function refresh(save=true) {
  $('sample').value=project.text
  $('ink').value=project.ink
  $('title').textContent='Glyph  /  '+ch
  $('local').textContent='Only '+ch
  $('alts').hidden=D[ch].length===1
  $('alts').replaceChildren(...D[ch].map((_,i)=>new Option('Sample '+(i+1),i,false,sample()===i)))
  $('inherit').hidden=!local
  $('scopeHint').textContent=local ? 'Use global clears this glyph’s pen and proportion overrides. Reset scope restores its starting samples and strokes.' :
    'Individual settings override global values. Reset scope restores the starting global settings.'
  if (styleFor(ch).pen==='Scan') mode=''
  controls()
  paint(save)
}

$('zoom').onchange=e=>{ zoom=Number(e.target.value); showCanvas() }
$('group').onchange=()=>changeGlyph(['a','0','.'][$('group').selectedIndex])
$('alts').onchange=e=>{
  remember()
  clearReference()
  project.S.alts[ch]=Number(e.target.value)
  stroke=point=0
  refresh()
}
$('all').onclick=()=>{ local=false; refresh(false) }
$('local').onclick=()=>{ local=true; refresh(false) }
$('guide').onclick=()=>{ guides=!guides; paint(false) }
$('compare').onclick=()=>{ scan=!scan; mode=''; paint(false) }
$('undo').onclick=()=>historyStep(past,future)
$('redo').onclick=()=>historyStep(future,past)
$('inherit').onclick=()=>{ remember(); delete project.S.letters[ch]; refresh() }
$('reset').onclick=()=>{
  remember()
  if (!local) project.S.global=structuredClone(initial.S.global)
  else {
    for (const k of ['letters','points','alts']) {
      for (const id in project.S[k]) if (id[0]===ch) delete project.S[k][id]
      for (const id in initial.S[k]) if (id[0]===ch) project.S[k][id]=structuredClone(initial.S[k][id])
    }
    for (const id in project.originals) if (id[0]===ch) delete project.originals[id]
  }
  refresh()
}
$('restore').onclick=()=>{
  remember()
  project=structuredClone(initial)
  projectFile=null
  clearReference()
  mode=''
  refresh()
}
for (const [id,key] of [['sample','text'],['ink','ink']]) {
  let changing=false
  $(id).oninput=e=>{
    if (!changing) remember()
    changing=true
    project[key]=e.target.value
    paint()
  }
  $(id).onblur=$(id).onchange=()=>changing=false
}

function enableStrokes() {
  if (styleFor(ch).pen==='Scan') {
    local=true
    setStyle('pen','Round')
  }
}
for (const id of ['nodes','draw','trace']) $(id).onclick=()=>{
  if (styleFor(ch).pen==='Scan') { remember(); enableStrokes() }
  scan=false
  mode=mode===id?'':id
  refresh()
  if (mode) $('big').focus({preventScroll:true})
}
$('stroke').onchange=e=>{ stroke=Number(e.target.value); point=0; showCanvas(); $('big').focus() }
$('remove').onclick=()=>{
  if (lines().length<=1) return
  remember()
  editable().splice(stroke,1)
  point=0
  paint()
}
const bounded = p => p.map(n=>Math.max(-4000,Math.min(4000,n)))
$('big').onkeydown=e=>{
  if (mode!=='nodes') return
  if (['[',']'].includes(e.key)) {
    point=(point+(e.key==='['?-1:1)+lines()[stroke].length)%lines()[stroke].length
    return showCanvas()
  }
  const dir={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowDown:[0,5],ArrowUp:[0,-5]}[e.key]
  if (!dir) return
  e.preventDefault()
  remember()
  const line=editable()[stroke]
  line.forEach((p,j)=>{
    if (j===point || e.shiftKey) line[j]=bounded(p.map((v,i)=>v+dir[i]))
  })
  paint()
}

function pointer(e) {
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(drag.inverse)
  return bounded(drag.geo.inverse([p.x,p.y]))
}
$('big').onpointerdown=e=>{
  if (drag || e.button!==0 || !mode) return
  const canvas=$('big').querySelector('svg')
  if (mode==='nodes' && e.target.tagName!=='circle') return
  $('big').setPointerCapture(e.pointerId)
  $('big').focus({preventScroll:true})
  drag={id:e.pointerId, inverse:canvas.getScreenCTM().inverse(),geo:geo(),
    box:canvas.getAttribute('viewBox').split(' ').map(Number)}
  if (mode==='nodes') {
    stroke=Number(e.target.dataset.i)
    point=Number(e.target.dataset.j)
    drag.start=pointer(e)
    drag.before=lines()[stroke].slice()
    drag.whole=e.shiftKey
  } else {
    remember()
    if (mode==='trace') project.S.points[variant()]=[]
    mode='draw'
    stroke=editable().push([pointer(e)])-1
    point=0
  }
  showCanvas()
}
$('big').onpointermove=e=>{
  if (drag?.id!==e.pointerId) return
  const p=pointer(e)
  if (mode==='nodes') {
    if (!drag.moved) remember()
    drag.moved=true
    // Taper displacement to zero at adjacent handles, keeping the curve continuous.
    editable()[stroke]=drag.before.map((v,j)=>{
      const influence=drag.whole ? 1 : Math.max(0,1-Math.abs(j-point)/4)
      return bounded(v.map((a,i)=>a+(p[i]-drag.start[i])*influence))
    })
  } else {
    const line=editable()[stroke], last=line.at(-1)
    if (Math.hypot(last[0]-p[0],last[1]-p[1])<9) return
    line.push(p)
  }
  showCanvas()
  showProof()
}
$('big').onlostpointercapture=$('big').onpointerup=$('big').onpointercancel=e=>{
  if (drag?.id!==e.pointerId) return
  drag=null
  paint()
}

async function post(path,body) {
  const res=await fetch(path,{method:'POST',headers:{'X-Studio':window.studio.token},body})
  if (!res.ok) throw Error(await res.text())
  return res
}
async function openFile(file) {
  if (!file) return
  const target=variant()
  try {
    if (/\.json$/i.test(file.name)) {
      if (file.size>8000000) throw Error('Choose a project under 8 MB.')
      const next=validate(JSON.parse(await file.text()),D)
      remember()
      projectFile=null
      project=next
      clearReference()
      mode=''
      refresh()
      message('Project opened. Undo returns to your previous draft.')
    } else if (/\.svg$/i.test(file.name)) {
      if (file.size>750000) throw Error('Choose a single glyph SVG below 750 KB.')
      const raw=await file.text()
      if (variant()!==target) throw Error('Selection changed. Drop the file again.')
      const strokes=svgStrokes(raw,source()[0])
      remember()
      clearReference()
      local=true
      enableStrokes()
      project.S.points[target]=strokes
      project.originals??={}
      project.originals[target]=raw
      mode='nodes'
      point=stroke=0
      refresh()
      message('Imported as strokes for '+ch+'. Fills become contours. Source SVG keeps the original paths.')
    } else if (/\.(png|jpe?g|webp|pdf)$/i.test(file.name)) {
      const url=await readReference(file,post)
      if (target!==variant()) {
        URL.revokeObjectURL(url)
        throw Error('Selection changed. Drop the file again.')
      }
      clearReference()
      reference={url,key:target}
      mode=''
      scan=false
      paint(false)
      message((/\.pdf$/i.test(file.name)?'PDF page one':'Image')+' loaded for tracing. Only drawn strokes are saved.')
    } else throw Error('Choose a project JSON, SVG, PNG, JPEG, WebP or PDF.')
  } catch (err) {
    message(err instanceof SyntaxError ? 'Cannot read this project. Choose a valid Hand Studio JSON file.' : err.message)
  }
}
$('clearRef').onclick=()=>{ clearReference(); mode=''; message(''); paint(false) }
$('loadfile').onclick=$('import').onclick=()=>$('file').click()
$('file').onchange=e=>{ openFile(e.target.files[0]); e.target.value='' }
document.ondragover=e=>{ e.preventDefault(); $('big').classList.add('over') }
document.ondragleave=e=>{ if (!e.relatedTarget) $('big').classList.remove('over') }
document.ondrop=e=>{
  e.preventDefault()
  $('big').classList.remove('over')
  if (e.dataTransfer.files.length!==1) return message('Drop one file at a time.')
  openFile(e.dataTransfer.files[0])
}

function download(name,data,type) {
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([data],{type}))
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),3000)
  $('exports').hidePopover()
}
function artwork(body,box) {
  // Include overhangs from extreme slants, tall strokes and hand-drawn points.
  const host=document.createElement('div')
  host.style.cssText='position:fixed;visibility:hidden;width:1px'
  host.innerHTML=svg(body,box)
  document.body.append(host)
  const b=host.firstChild.getBBox()
  host.remove()
  const x=Math.min(box[0],b.x-120), y=Math.min(box[1],b.y-120)
  return svg(body,[x,y,Math.max(box[0]+box[2],b.x+b.width+120)-x,
    Math.max(box[1]+box[3],b.y+b.height+120)-y])
}
$('proofSVG').onclick=()=>{
  const {body,box}=specimen(project,D,scan,false)
  download('Hand-Proof.svg',artwork(body,box),'image/svg+xml')
}
$('single').onclick=()=>{
  const [w,body]=glyph(project,D,ch,scan)
  download('Glyph-'+ch.codePointAt(0)+'.svg',artwork(body,[-100,-900,w+200,1250]),'image/svg+xml')
}
$('original').onclick=()=>download('Source-'+ch.codePointAt(0)+'.svg',project.originals[variant()],'image/svg+xml')
$('save').onclick=()=>download('Hand-Studio.json',JSON.stringify(project),'application/json')
$('linked').onclick=async()=>{
  if (!window.showSaveFilePicker) return $('save').click()
  try {
    projectFile??=await showSaveFilePicker({suggestedName:'Hand-Studio.json',
      types:[{description:'Project',accept:{'application/json':['.json']}}]})
    const out=await projectFile.createWritable()
    await out.write(JSON.stringify(project))
    await out.close()
    $('status').textContent='File saved'
  } catch (err) {
    projectFile=null
    if (err.name!=='AbortError') message('Save failed. Use Save JSON to download a copy.')
  }
}
document.addEventListener('keydown',e=>{
  if (!(e.metaKey||e.ctrlKey)) return
  const k=e.key.toLowerCase()
  if (k==='s') { e.preventDefault(); $('linked').click() }
  if (k==='z' && e.target!==$('sample')) { e.preventDefault(); $(e.shiftKey?'redo':'undo').click() }
})
$('publish').hidden=!window.studio?.publish
for (const kind of ['ttf','woff2','publish']) $(kind).onclick=async()=>{
  if (kind==='publish' && !confirm('Publish settings, edited strokes, sample text and fonts to Tanujp106/tanmark public main?')) return
  const {S,text,ink}=project
  const button=$(kind), label=button.textContent
  button.textContent=kind==='publish'?'Publishing…':'Building…'
  button.disabled=true
  try {
    // Original uploads are local project attachments and never enter releases.
    const res=await post('/'+kind,JSON.stringify({studio:1,S,text,ink}))
    if (kind==='publish') { $('exports').hidePopover(); message(await res.text()) }
    else download('Tanuj-Hand.'+kind,await res.blob(),'font/'+kind)
  } catch (err) {
    $('exports').hidePopover()
    message('Export failed. '+err.message)
  } finally {
    button.textContent=label
    paint(false)
  }
}
$('source').textContent=window.studio?.initial?'Tanmark':'Tanuj Hand'
refresh(false)
