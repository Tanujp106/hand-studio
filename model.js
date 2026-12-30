// Project values use the same units, keys and coordinate system as Tanmark/build.py.
const brushes = ['Round', 'Square', 'Chisel', 'Scan']
const ranges = [
  ['weight', 'Thickness', 20, 150, ''],
  ['smooth', 'Smoothing', 0, 100, '%'],
  ['width', 'Width', 55, 155, '%'],
  ['height', 'Height', 65, 135, '%'],
  ['uniform', 'Equalize widths', 0, 100, '%'],
  ['up', 'Ascenders', 40, 160, '%'],
  ['down', 'Tail length', 30, 170, '%'],
  ['slant', 'Slant', -20, 25, '°'],
  ['base', 'Baseline', -130, 130, ''],
  ['gap', 'Spacing', -45, 160, '']
]
const defaults = {
  studio: 1,
  S: {
    global: {pen:'Round', weight:70, smooth:100, uniform:40, width:81,
      height:96, up:107, down:51, slant:2, base:-11, gap:-19},
    letters:{}, points:{}, alts:{}
  },
  text:'little things, made by hand.', ink:'#161616'
}

function validate(project, data) {
  const invalid = () => { throw Error('Invalid Hand Studio project. Check settings, samples and stroke coordinates.') }
  const object = o => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) invalid()
    return Object.entries(o)
  }
  function checkSettings(settings) {
    for (const [key, value] of object(settings)) {
      if (key === 'pen' && brushes.includes(value)) continue
      const range = ranges.find(([k]) => k === key)
      if (!range || !Number.isFinite(value) || value < range[2] || value > range[3]) invalid()
    }
  }
  if (project?.studio !== 1 || typeof project.text !== 'string' || project.text.length > 500 ||
      typeof project.ink !== 'string' || !/^#[0-9a-f]{6}$/i.test(project.ink)) invalid()
  const s = project.S
  object(s)
  checkSettings(s.global)
  if (Object.keys(defaults.S.global).some(k => !Object.hasOwn(s.global,k))) invalid()
  for (const [c, settings] of object(s.letters)) {
    if (!Object.hasOwn(data,c)) invalid()
    checkSettings(settings)
  }
  for (const [c, n] of object(s.alts)) {
    if (!Object.hasOwn(data,c) || !Number.isInteger(n) || !data[c][n]) invalid()
  }
  const variant = key => key.length === 2 && data[key[0]]?.[key[1]]
  for (const [key, lines] of object(s.points)) {
    if (!variant(key) || !Array.isArray(lines) || !lines.length) invalid()
    for (const line of lines) {
      if (!Array.isArray(line) || !line.length) invalid()
      for (const p of line) {
        if (!Array.isArray(p) || p.length !== 2 ||
            !p.every(v => Number.isFinite(v) && Math.abs(v) <= 4000)) invalid()
      }
    }
  }
  for (const [key, source] of object(project.originals ?? {})) {
    if (!variant(key) || typeof source !== 'string') invalid()
  }
  return project
}

function geometry(c, w, s) {
  const scale = s.width/100 * (1 + (/[a-z]/.test(c) ? s.uniform/100*(490/w-1) : 0))
  const skew = Math.tan(s.slant*Math.PI/180)
  function map([a,b]) {
    const h = s.height/100 * (b > 0 ? b*s.down/100 : b < -400 ? -400+(b+400)*s.up/100 : b)
    return [a*scale-h*skew, h-s.base]
  }
  function inverse([x,y]) {
    const h = y+s.base, b = h*100/s.height
    return [(x+h*skew)/scale, b > 0 ? b*100/s.down : b < -400 ? -400+(b+400)*100/s.up : b]
  }
  return {map, inverse, advance:Math.max(1,w*scale+s.gap), scale, skew}
}

function strokePath(line, geo, s) {
  let p = line.map(geo.map)
  const f = s.smooth*.0036
  for (let r=0; r<4; r++) {
    p = p.map((v,j) => j && j<p.length-1
      ? v.map((a,l) => a*(1-2*f)+f*(p[j-1][l]+p[j+1][l])) : v)
  }
  const aspect = s.pen === 'Chisel' ? .53 : 1
  p = p.map(([x,y]) => [Math.round(x), Math.round(y/aspect)])
  return 'M'+p.join(' L')+(p.length === 1 ? 'l1 0' : '')
}

function glyph(project, data, c, scan=false) {
  const s = project.S
  if (c === ' ') return [320+s.global.gap, '']
  if (!Object.hasOwn(data,c)) return [0, '']
  const n = s.alts[c] || 0
  const [w, lines, outline] = data[c][n]
  if (scan) return [w, '<path transform="translate(0 -850)" fill-rule="evenodd" d="'+outline+'"/>']
  const style = {...s.global,...s.letters[c]}
  const geo = geometry(c,w,style)
  if (style.pen === 'Scan') {
    const y = style.height/100
    const matrix = [geo.scale,0,-geo.skew*y,y,0,-850*y-style.base]
    return [geo.advance, '<path transform="matrix('+matrix.join(' ')+')" fill-rule="evenodd" d="'+outline+'"/>']
  }
  const cap = style.pen === 'Square' ? 'square' : 'round'
  const d = (s.points[c+n] || lines).map(l => strokePath(l,geo,style)).join('')
  const aspect = style.pen === 'Chisel' ? .53 : 1
  return [geo.advance, '<path transform="scale(1 '+aspect+')" stroke="currentColor" fill="none" stroke-width="'+
    style.weight+'" stroke-linecap="'+cap+'" stroke-linejoin="round" d="'+d+'"/>']
}

function specimen(project, data, scan, guides, width=11000) {
  const missing = new Set()
  const cache = new Map()
  const get = c => {
    if (!cache.has(c)) cache.set(c,glyph(project,data,c,scan))
    return cache.get(c)
  }
  let x=200, y=950, body=''
  const limit=width-300
  function newline() { x=200; y+=1440 }
  for (const word of project.text.replace(/[A-Z]/g,c=>c.toLowerCase()).split(/( |\n)/)) {
    if (word === '\n') { newline(); continue }
    if (word === ' ') { x+=get(' ')[0]; continue }
    const chars = Array.from(word,c=>{
      if (!Object.hasOwn(data,c)) missing.add(c)
      return get(c)
    })
    if (x>200 && x+chars.reduce((n,g)=>n+g[0],0)>limit) newline()
    for (const [w,b] of chars) {
      if (!b) continue
      if (x>200 && x+w>limit) newline()
      body+='<g transform="translate('+x+' '+y+')">'+b+'</g>'
      x+=w
    }
  }
  let rules=''
  if (guides) for (let j=950;j<=y;j+=1440) for (const b of [0,-400,-650]) {
    rules+='<path stroke="#ccc" stroke-width="5" d="M0 '+(j+b)+'h'+width+'"/>'
  }
  return {body:rules+body, box:[0,0,width,y+510], missing:[...missing]}
}
