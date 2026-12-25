/**
 * The writing page. A hidden text area holds the text and takes the keyboard;
 * the page draws that text in handwriting with its own caret and selection,
 * because glyph positions match no system font.
 *
 * The ink is painted on a canvas that covers the visible part of the page, so
 * a long text costs no more to redraw than a screenful. The caret and the
 * selection are a small SVG on top.
 */
import * as engine from './engine'

export type Paper = 'plain' | 'lined' | 'guides'

export interface PageView {
  data: engine.GlyphData
  S: engine.FontState
  text: string
  ink: string
  /** Pixels per em. */
  size: number
  paper: Paper
  original: boolean
}

/** Baseline spacing, first baseline and room under the last one, in glyph units. */
export const LEADING = 1360
const TOP = 980, FOOT = 460
/** Reach of the caret above and below a baseline. */
const RISE = 760, DROP = 260
/** Top of a line's selection band, which is one leading tall. */
const BAND = RISE + (LEADING - RISE - DROP) / 2
const RULE = '#c8d5ea'
const PLACEHOLDER = 'write something here'
/** Grey enough to read as not yet written, dark enough to read: 3.4:1 on the white sheet. */
const HINT = '#868c99'
/** Page drawn beyond the visible part, in pixels, so scrolling rarely outruns the ink. */
const OVERSCAN = 500
/** Most canvas pixels to ask for. Some phones refuse more than about 16 million. */
const MAX_PIXELS = 12e6
/** Scanned outlines never change, so their paths are kept. */
const outlines = new Map<string, Path2D>()

const round = (v: number) => Math.round(v * 10) / 10
const isGap = (c: string) => c === ' ' || c === '\n' || c === '\t'

/** Glyph definitions and one `<use>` per placed glyph, for text that is redrawn often. */
export function inkUses(ts: engine.Typeset, prefix: string, top: number, lines = ts.lines.length, mark?: string) {
  const name = (key: string | null) => prefix + (key === null ? 'none' : key.codePointAt(0)!.toString(16))
  let defs = '', uses = '', missing = false
  for (const [key, shape] of ts.shapes) defs += `<g id="${name(key)}">${engine.markup(shape)}</g>`
  ts.lines.slice(0, lines).forEach((line, k) => {
    for (const g of line.glyphs) {
      if (g.key === '') continue
      if (g.key === null) missing = true
      uses += `<use href="#${name(g.key)}" x="${round(g.x)}" y="${top + k * LEADING}"${g.key === mark ? ' class="hit"' : ''}/>`
    }
  })
  if (missing) defs += `<g id="${name(null)}">${engine.markup(engine.MISSING)}</g>`
  return `<defs>${defs}</defs>${uses}`
}

function rules(paper: Paper, rows: number, from: number, to: number, width: number) {
  if (paper === 'plain') return ''
  let base = '', guides = ''
  for (let k = 0; k < rows; k++) {
    const y = TOP + k * LEADING
    base += `M${from} ${y}H${to}`
    if (paper === 'guides') guides += `M${from} ${y - 400}H${to}M${from} ${y - 650}H${to}`
  }
  const line = `fill="none" stroke="${RULE}" stroke-width="${width}" vector-effect="non-scaling-stroke"`
  return `<path ${line} d="${base}"/>` + (guides && `<path ${line} stroke-dasharray="${width * 3} ${width * 4}" d="${guides}"/>`)
}

export function createPage(sheet: HTMLElement, hooks: {
  /**
   * The text changed. `kind` is the input type, such as insertText, and
   * `elsewhere` is true when the edit does not continue the previous one.
   */
  input(text: string, kind: string, elsewhere: boolean): void
  /** A letter was Alt-clicked. */
  pick(key: string): void
}) {
  const layer = sheet.querySelector<HTMLElement>('.ink')!
  const canvas = layer.querySelector('canvas')!
  const marks = layer.querySelector('svg')!
  const ta = sheet.querySelector('textarea')!
  const desk = sheet.parentElement!
  let view: PageView, ts: engine.Typeset, scale = 0.044
  /** The invitation drawn on an empty page. */
  let hint: engine.Typeset | null = null
  let rows = 1
  /** Stroke paths of the glyphs in use, rebuilt when the text or style changes. */
  const paths = new Map<string, Path2D>()
  /** The part of the page the canvas holds, in page pixels, and the pixel ratio it was drawn at. */
  let held = { top: 0, bottom: 0, ratio: 1 }
  let queued = 0
  /** The caret sits at the end of a wrapped line rather than the start of the next. */
  let after = false
  /** Horizontal position kept while moving up and down. */
  let goal: number | null = null
  /** The selection as last drawn, to tell our own changes from the browser's. */
  let seen = ''
  let byPointer = false
  let drag: { anchor: number; anchorEnd: number; words: boolean } | null = null
  let clicks = 0, lastDown = { t: 0, x: 0, y: 0 }, pointerType = 'mouse'
  let drawn = { width: 0, room: 0 }
  /** Where the last edit left the caret, to tell a run of typing from an edit somewhere else. */
  let typedTo = -1, elsewhere = false, composing = false

  const pad = () => parseFloat(getComputedStyle(sheet).paddingLeft)
  /** Height the sheet should at least fill, so an almost empty page still looks like one. */
  const room = () => Math.max(240, Math.min(desk.clientHeight, innerHeight) - 150)

  function render(next: PageView) {
    view = next
    if (ta.value !== view.text) ta.value = view.text
    const width = layer.clientWidth
    if (!width) return
    drawn = { width, room: room() }
    scale = view.size / 1000
    const measure = width / scale, options = { original: view.original }
    ts = engine.typeset(view.data, view.S, view.text, measure, options)
    hint = view.text ? null : engine.typeset(view.data, view.S, PLACEHOLDER, measure, options)
    rows = Math.max(ts.lines.length, Math.floor((drawn.room / scale - TOP - FOOT) / LEADING) + 1)
    const height = TOP + (rows - 1) * LEADING + FOOT
    layer.style.height = height * scale + 'px'
    marks.setAttribute('viewBox', `0 0 ${measure} ${height}`)
    paths.clear()
    drawInk()
    paint()
  }

  /** The part of the page that is on screen, in page pixels from its top. */
  function visible() {
    const box = layer.getBoundingClientRect(), port = desk.getBoundingClientRect()
    return { top: Math.max(port.top, 0) - box.top, bottom: Math.min(port.bottom, innerHeight) - box.top }
  }

  function stamp(ctx: CanvasRenderingContext2D, g: engine.Shape, key: string) {
    if (g.kind === 'stroke') {
      let path = paths.get(key)
      if (!path) paths.set(key, (path = new Path2D(engine.strokeData(g))))
      ctx.scale(1, engine.nib(g.settings))
      ctx.lineWidth = g.settings.weight
      ctx.lineCap = g.settings.pen === 'Square' ? 'square' : 'round'
      ctx.stroke(path)
    } else if (g.kind === 'ink') {
      let outline = outlines.get(g.d)
      if (!outline) outlines.set(g.d, (outline = new Path2D(g.d)))
      ctx.transform(...(engine.inkMatrix(g) as [number, number, number, number, number, number]))
      ctx.fill(outline, 'evenodd')
    } else if (g.kind === 'missing') {
      const b = engine.MISSING_BOX
      ctx.save()
      ctx.strokeStyle = 'red'
      ctx.lineWidth = b.stroke
      ctx.lineJoin = 'miter'
      ctx.strokeRect(b.x, b.y, b.width, b.height)
      ctx.restore()
    }
  }

  /** Paints the rules and the ink for the visible part of the page and a margin around it. */
  function drawInk() {
    const full = layer.offsetHeight, edge = pad(), see = visible()
    const top = Math.min(full, Math.max(0, Math.floor(see.top - OVERSCAN)))
    const bottom = Math.min(full, Math.max(top + 1, Math.ceil(see.bottom + OVERSCAN)))
    const w = layer.clientWidth + edge * 2, h = bottom - top
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (w * h)))
    held = { top, bottom, ratio: devicePixelRatio || 1 }
    canvas.style.left = -edge + 'px'
    canvas.style.top = top + 'px'
    canvas.style.width = w + 'px'
    canvas.style.height = h + 'px'
    const ctx = canvas.getContext('2d')!
    const across = Math.round(w * ratio), down = Math.round(h * ratio)
    if (canvas.width !== across || canvas.height !== down) {
      canvas.width = across
      canvas.height = down
    } else {
      // Clearing is cheaper than a new bitmap for every keystroke.
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, across, down)
    }
    /** Lines whose baseline lies between two heights above and below the drawn part, in glyph units. */
    const span = (above: number, below: number, count: number) =>
      [Math.max(0, Math.floor((top / scale - TOP - above) / LEADING)), Math.min(count - 1, Math.ceil((bottom / scale - TOP + below) / LEADING))]

    if (view.paper !== 'plain') {
      ctx.setTransform(ratio, 0, 0, ratio, 0, -top * ratio)
      ctx.strokeStyle = RULE
      ctx.lineWidth = 1
      const rule = (y: number, dash: number[]) => {
        ctx.setLineDash(dash)
        ctx.beginPath()
        ctx.moveTo(0, Math.round(y) + 0.5)
        ctx.lineTo(w, Math.round(y) + 0.5)
        ctx.stroke()
      }
      const [from, to] = span(0, 700, rows)
      for (let k = from; k <= to; k++) {
        const y = (TOP + k * LEADING) * scale
        rule(y, [])
        if (view.paper === 'guides') {
          rule(y - 400 * scale, [3, 4])
          rule(y - 650 * scale, [3, 4])
        }
      }
      ctx.setLineDash([])
    }

    ctx.strokeStyle = ctx.fillStyle = view.ink
    ctx.lineJoin = 'round'
    const write = (set: engine.Typeset) => {
      // Tall strokes and tails reach well beyond a line's own band.
      const [from, to] = span(1500, 2000, set.lines.length)
      for (let k = from; k <= to; k++) {
        const y = ((TOP + k * LEADING) * scale - top) * ratio
        for (const g of set.lines[k].glyphs) {
          if (g.key === '') continue
          ctx.setTransform(scale * ratio, 0, 0, scale * ratio, (edge + g.x * scale) * ratio, y)
          stamp(ctx, g.key === null ? engine.MISSING : set.shapes.get(g.key)!, g.key ?? '')
        }
      }
    }
    if (hint) {
      ctx.strokeStyle = ctx.fillStyle = HINT
      write(hint)
      ctx.strokeStyle = ctx.fillStyle = view.ink
    }
    write(ts)
  }

  /** Redraws when scrolling brings the edge of the drawn part near the screen. */
  function scrolled() {
    if (queued || !ts || !layer.clientWidth) return
    const see = visible(), slack = OVERSCAN / 3, full = layer.offsetHeight
    const above = held.top === 0 || see.top - held.top >= slack
    const below = held.bottom >= full || held.bottom - see.bottom >= slack
    if (above && below) return
    queued = requestAnimationFrame(() => {
      queued = 0
      drawInk()
    })
  }
  desk.addEventListener('scroll', scrolled, { passive: true })
  addEventListener('scroll', scrolled, { passive: true })
  // Zooming the browser changes the pixel ratio without changing the layout.
  addEventListener('resize', () => {
    if (ts && layer.clientWidth && (devicePixelRatio || 1) !== held.ratio) drawInk()
  })

  /** Draws the selection and caret, and keeps the text area under the caret. */
  function paint() {
    const svg = marks
    const a = ta.selectionStart, b = ta.selectionEnd
    const focus = ta.selectionDirection === 'backward' ? a : b
    seen = a + ',' + b
    let rects = ''
    if (a !== b) {
      const first = engine.caretLine(ts, a), last = engine.caretLine(ts, b, true)
      for (let k = first; k <= last; k++) {
        const line = ts.lines[k], end = line.glyphs.at(-1)
        const x1 = k === first ? engine.caretX(ts, k, a) : 0
        const x2 = k === last ? engine.caretX(ts, k, b) : (end ? end.x + end.w : 0) + (line.hard ? 180 : 0)
        rects += `<rect x="${round(x1)}" y="${TOP + k * LEADING - BAND}" width="${round(Math.max(x2 - x1, 0))}" height="${LEADING}"/>`
      }
    }
    svg.querySelector('.sel')!.innerHTML = rects
    const k = engine.caretLine(ts, focus, a === b && after)
    const x = engine.caretX(ts, k, focus), y = TOP + k * LEADING - RISE
    // A fresh node restarts the blink, so the caret stays solid while it moves.
    const old = svg.querySelector('.caret')!, caret = old.cloneNode() as SVGRectElement
    caret.setAttribute('x', String(round(x - 1 / scale)))
    caret.setAttribute('y', String(y))
    caret.setAttribute('width', String(2 / scale))
    caret.setAttribute('height', String(RISE + DROP))
    caret.setAttribute('rx', String(1 / scale))
    caret.style.display = a === b ? '' : 'none'
    old.replaceWith(caret)
    ta.style.left = layer.offsetLeft + x * scale + 'px'
    ta.style.top = layer.offsetTop + y * scale + 'px'
    ta.style.height = (RISE + DROP) * scale + 'px'
  }

  const reveal = () => ta.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  /** Selection as [anchor, focus]. */
  const ends = (): [number, number] =>
    ta.selectionDirection === 'backward' ? [ta.selectionEnd, ta.selectionStart] : [ta.selectionStart, ta.selectionEnd]

  function select(anchor: number, focus: number, atLineEnd = false) {
    ta.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? 'backward' : 'forward')
    after = atLineEnd
    paint()
  }

  function locate(e: { clientX: number; clientY: number }) {
    const box = layer.getBoundingClientRect()
    const x = (e.clientX - box.left) / scale, y = (e.clientY - box.top) / scale
    const k = Math.min(ts.lines.length - 1, Math.max(0, Math.floor((y - TOP + BAND) / LEADING)))
    return { k, x, ...engine.indexAt(ts, k, x) }
  }

  function wordAt(i: number): [number, number] {
    const t = view.text
    if (i >= t.length || isGap(t[i])) {
      if (i > 0 && !isGap(t[i - 1])) i--
      else return [i, Math.min(i + 1, t.length)]
    }
    let a = i, b = i
    while (a > 0 && !isGap(t[a - 1])) a--
    while (b < t.length && !isGap(t[b])) b++
    return [a, b]
  }

  function paragraphAt(i: number): [number, number] {
    const end = view.text.indexOf('\n', i)
    return [view.text.lastIndexOf('\n', i - 1) + 1, end < 0 ? view.text.length : end]
  }

  function vertical(steps: number, extend: boolean) {
    const [anchor, focus] = ends()
    const k = engine.caretLine(ts, focus, after)
    const x = goal ?? engine.caretX(ts, k, focus), to = k + steps
    const hit = to < 0 ? { index: 0, after: false }
      : to >= ts.lines.length ? { index: view.text.length, after: false }
      : engine.indexAt(ts, to, x)
    select(extend ? anchor : hit.index, hit.index, hit.after)
    goal = x
    reveal()
  }

  function lineEdge(toEnd: boolean, extend: boolean) {
    const [anchor, focus] = ends()
    const k = engine.caretLine(ts, focus, after), line = ts.lines[k]
    const index = toEnd ? line.end : line.start
    select(extend ? anchor : index, index, toEnd && !line.hard && k < ts.lines.length - 1)
    goal = null
    reveal()
  }

  /**
   * Deletes from the caret to the start or end of the drawn line, or one character when already there.
   * Left to the browser these keys would take the rest of the paragraph, because the text area itself
   * never wraps. Returns false to leave the key to the browser.
   */
  function deleteToLineEdge(toEnd: boolean) {
    const [anchor, focus] = ends()
    if (anchor !== focus || focus === (toEnd ? view.text.length : 0)) return false
    const line = ts.lines[engine.caretLine(ts, focus, after)], edge = toEnd ? line.end : line.start
    if (edge !== focus) ta.setSelectionRange(Math.min(edge, focus), Math.max(edge, focus))
    if (!document.execCommand(toEnd ? 'forwardDelete' : 'delete')) {
      if (edge === focus) ta.setSelectionRange(toEnd ? focus : focus - 1, toEnd ? focus + 1 : focus)
      ta.setRangeText('')
      ta.dispatchEvent(new InputEvent('input', { inputType: toEnd ? 'deleteSoftLineForward' : 'deleteSoftLineBackward' }))
    }
    return true
  }

  const mac = /Mac|iPhone|iPad/.test(navigator.platform)
  ta.addEventListener('keydown', e => {
    const plain = !e.altKey && !e.ctrlKey && !e.metaKey
    const command = mac && e.metaKey && !e.altKey && !e.ctrlKey
    const page = Math.max(1, Math.floor(desk.clientHeight / (LEADING * scale)) - 1)
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && plain) vertical(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey)
    else if ((e.key === 'PageUp' || e.key === 'PageDown') && plain) vertical(e.key === 'PageUp' ? -page : page, e.shiftKey)
    else if ((e.key === 'Home' || e.key === 'End') && plain) lineEdge(e.key === 'End', e.shiftKey)
    else if (command && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) lineEdge(e.key === 'ArrowRight', e.shiftKey)
    else if (mac && e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'p' || e.key === 'n')) vertical(e.key === 'p' ? -1 : 1, false)
    else if (!(command && (e.key === 'Backspace' || e.key === 'Delete') && deleteToLineEdge(e.key === 'Delete'))) return
    e.preventDefault()
  })

  const strayed = () => ta.selectionStart !== ta.selectionEnd || ta.selectionStart !== typedTo
  ta.addEventListener('compositionstart', () => { composing = true; elsewhere = strayed() })
  ta.addEventListener('compositionend', () => { composing = false })
  ta.addEventListener('beforeinput', () => { if (!composing) elsewhere = strayed() })
  ta.addEventListener('input', e => {
    hooks.input(ta.value, (e as InputEvent).inputType || '', elsewhere)
    elsewhere = false
    typedTo = ta.selectionStart
    reveal()
  })

  /** The browser moved the caret: arrow keys, select all, typing. */
  function selectionMoved() {
    if (ta.selectionStart + ',' + ta.selectionEnd === seen) return
    after = false
    goal = null
    byPointer = false
    paint()
    reveal()
  }
  document.addEventListener('selectionchange', () => { if (document.activeElement === ta) selectionMoved() })
  ta.addEventListener('select', selectionMoved)
  ta.addEventListener('keyup', selectionMoved)

  sheet.addEventListener('mousedown', e => { if (e.target !== ta) e.preventDefault() })
  // A click on the desk around the page keeps the keyboard on the page.
  desk.addEventListener('mousedown', e => {
    if (sheet.contains(e.target as Node)) return
    e.preventDefault()
    ta.focus({ preventScroll: true })
  })
  sheet.addEventListener('pointerdown', e => {
    pointerType = e.pointerType
    if (e.pointerType === 'touch' || e.button !== 0 || !ts) return
    ta.focus({ preventScroll: true })
    const hit = locate(e)
    if (e.altKey) {
      const key = ts.lines[hit.k].glyphs.find(g => hit.x >= g.x && hit.x < g.x + g.w)?.key
      if (key) hooks.pick(key)
      return
    }
    const t = performance.now()
    clicks = t - lastDown.t < 450 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 6 ? clicks + 1 : 1
    lastDown = { t, x: e.clientX, y: e.clientY }
    goal = null
    if (clicks === 1) {
      const anchor = e.shiftKey ? ends()[0] : hit.index
      select(anchor, hit.index, hit.after)
      drag = { anchor, anchorEnd: anchor, words: false }
    } else if (clicks === 2) {
      const [a, b] = wordAt(hit.index)
      select(a, b)
      drag = { anchor: a, anchorEnd: b, words: true }
    } else {
      select(...paragraphAt(hit.index))
      drag = null
    }
    byPointer = true
    sheet.setPointerCapture(e.pointerId)
  })
  sheet.addEventListener('pointermove', e => {
    if (!drag) return
    const hit = locate(e)
    if (!drag.words) return select(drag.anchor, hit.index, hit.after)
    const [a, b] = wordAt(hit.index)
    if (a < drag.anchor) select(drag.anchorEnd, a)
    else select(drag.anchor, b)
  })
  const release = () => { drag = null }
  sheet.addEventListener('pointerup', release)
  sheet.addEventListener('pointercancel', release)
  // Touch scrolls the page, so the caret moves on tap rather than on touch down.
  sheet.addEventListener('click', e => {
    if (pointerType !== 'touch' || !ts) return
    ta.focus({ preventScroll: true })
    const hit = locate(e)
    select(hit.index, hit.index, hit.after)
    byPointer = true
  })

  new ResizeObserver(() => {
    if (!view) return
    if (layer.clientWidth !== drawn.width || room() !== drawn.room) render(view)
    else scrolled()
  }).observe(desk)

  return {
    render,

    focus() {
      ta.focus({ preventScroll: true })
    },

    /** Replaces the text from outside, as undo does, and puts the caret where the text changed. */
    restore(text: string, before = '') {
      let same = 0, tail = 0
      while (same < text.length && same < before.length && text[same] === before[same]) same++
      while (tail < text.length - same && tail < before.length - same && text[text.length - 1 - tail] === before[before.length - 1 - tail]) tail++
      ta.value = text
      ta.setSelectionRange(text.length - tail, text.length - tail)
      after = false
      seen = ''
      typedTo = -1
    },

    /** The letter the user last pointed at: a single selected character, or the one before a clicked caret. */
    pointed(): string | null {
      const a = ta.selectionStart, b = ta.selectionEnd
      const chars = Array.from(view.text.slice(a === b ? 0 : a, b))
      if (a === b ? !byPointer : chars.length !== 1) return null
      return chars.length ? engine.glyphKey(view.data, chars.at(-1)!) : null
    },

    /** Characters on the page that the font cannot draw, and whether any capital borrows a lowercase shape. */
    gaps() {
      const missing = new Set<string>()
      let capitals = false
      for (const line of ts?.lines ?? [])
        for (const g of line.glyphs) {
          const c = view.text.slice(g.at, g.at + g.len)
          if (g.key === null) missing.add(c)
          else if (g.key && g.key !== c) capitals = true
        }
      return { missing: [...missing], capitals }
    },

    /**
     * The page as a standalone SVG: ink only, or with paper, margins and rules
     * as a picture. Sizes are in CSS pixels.
     */
    picture(paper: boolean) {
      const measure = layer.clientWidth / scale
      const height = TOP + (ts.lines.length - 1) * LEADING + FOOT
      const body = engine.inkMarkup(ts, TOP, LEADING)
      const open = '<svg xmlns="http://www.w3.org/2000/svg"'
      const ink = `color="${view.ink}" fill="currentColor"`
      if (!paper) return { svg: `${open} viewBox="0 0 ${round(measure)} ${height}" ${ink}>${body}</svg>`, width: measure * scale, height: height * scale }
      const edge = pad() / scale, w = measure + edge * 2, h = height + edge
      return {
        svg: `${open} width="${Math.round(w * scale * 2)}" height="${Math.round(h * scale * 2)}" viewBox="${-edge} ${-edge / 2} ${w} ${h}" ${ink}>` +
          `<rect x="${-edge}" y="${-edge / 2}" width="${w}" height="${h}" fill="#fff"/>${rules(view.paper, ts.lines.length, -edge, measure + edge, 2)}${body}</svg>`,
        width: w * scale, height: h * scale,
      }
    },
  }
}
