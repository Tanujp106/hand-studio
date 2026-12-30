// Parse inert XML. Only numeric geometry is copied into newly constructed shapes.
// No imported markup or URL ever enters the document.
function svgStrokes(source, width) {
  const root = new DOMParser().parseFromString(source,'image/svg+xml').documentElement
  if (root.localName !== 'svg' || root.querySelector('parsererror')) throw Error('Invalid SVG file.')
  const ns='http://www.w3.org/2000/svg'
  const shapes = {path:['d'], polyline:['points'], polygon:['points'], line:['x1','y1','x2','y2'],
    rect:['x','y','width','height','rx','ry'], circle:['cx','cy','r'], ellipse:['cx','cy','rx','ry']}
  const lines=[]
  let count=0
  function sample(el, matrix, start=0) {
    const length=el.getTotalLength()
    if (!length || length<=start) return
    const steps=Math.min(160,Math.max(16,Math.ceil((length-start)/3)))
    if ((count+=steps)>12000) throw Error('Too complex. Import one simplified glyph at a time.')
    const points=Array.from({length:steps+1},(_,i)=>{
      const pt=matrix.transformPoint(el.getPointAtLength(start+(length-start)*i/steps))
      return [pt.x,pt.y]
    })
    lines.push(points)
  }
  function visit(node, parent) {
    const tag=node.localName
    if (['metadata','title','desc','defs','style'].includes(tag)) return
    if (tag!=='g' && node!==root && !Object.hasOwn(shapes,tag))
      throw Error('Unsupported SVG element <'+tag+'>. Expand text and instances into paths first.')
    if (node.hasAttribute('clip-path') || node.hasAttribute('mask'))
      throw Error('Flatten masks and clipping paths before importing.')
    const el=document.createElementNS(ns,tag)
    el.setAttribute('transform',node.getAttribute('transform')||'')
    const transform=el.transform.baseVal.consolidate()
    const matrix=transform ? parent.multiply(transform.matrix) : parent
    if (node===root || tag==='g') {
      for (const child of node.children) visit(child,matrix)
      return
    }
    for (const attr of shapes[tag]) if (node.hasAttribute(attr)) el.setAttribute(attr,node.getAttribute(attr))
    if (tag!=='path') return sample(el,matrix)
    // Each moveto starts a separate pen lift. A relative one starts at the
    // previous subpath's endpoint, including an explicit closepath.
    let prev={x:0,y:0}
    for (const part of el.getAttribute('d')?.trim().split(/(?=[Mm])/) || []) {
      if (!/^[Mm]/.test(part)) throw Error('Invalid SVG path.')
      const prefix=part.startsWith('m') ? 'M'+prev.x+' '+prev.y+' ' : ''
      el.setAttribute('d',prefix+part)
      sample(el,matrix)
      prev=el.getPointAtLength(el.getTotalLength())
    }
  }
  visit(root,new DOMMatrix())
  if (!lines.length) throw Error('No drawable strokes. Choose an SVG containing paths or basic shapes.')
  const points=lines.flat(), xs=points.map(p=>p[0]), ys=points.map(p=>p[1])
  const x=Math.min(...xs), y=Math.max(...ys), w=Math.max(...xs)-x, h=y-Math.min(...ys)
  const scale=Math.min((width*.88)/(w||.001),640/(h||.001))
  return lines.map(line=>line.map(([a,b])=>[(a-x-w/2)*scale+width/2,(b-y)*scale]))
}

async function readReference(file, post) {
  if (file.size>10000000) throw Error('Choose a reference under 10 MB.')
  const pdf=/\.pdf$/i.test(file.name)
  if (pdf && !window.studio) throw Error('Open the local Python studio for PDF, or drop a PNG of page one.')
  const blob=pdf ? await (await post('/pdf',file)).blob() : file
  const image=new Image()
  const url=URL.createObjectURL(blob)
  try {
    image.src=url
    await image.decode()
    return url
  } catch {
    URL.revokeObjectURL(url)
    throw Error('Cannot read this image. Choose PNG, JPEG or WebP.')
  }
}
