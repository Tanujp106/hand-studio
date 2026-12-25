/**
 * Glyph geometry and text layout. Pure functions with no DOM access, shared by
 * the page, the letter canvas and SVG export, and kept numerically in step
 * with tanmark/build.py.
 *
 * Glyph space: 1000 units per em, y pointing down, baseline at 0.
 */
export type Point = [number, number]
/** Advance width, estimated centerlines, traced ink outline. */
export type Variant = [number, Point[][], string]
export type GlyphData = Record<string, Variant[]>

export const PENS = ['Round', 'Square', 'Chisel', 'Scan'] as const
export type Pen = (typeof PENS)[number]

export interface Settings {
  pen: Pen
  weight: number
  smooth: number
  uniform: number
  width: number
  height: number
  up: number
  down: number
  slant: number
  base: number
  gap: number
}

/** The saved `S` object. Field names are part of the project file format. */
export interface FontState {
  global: Settings
  letters: Record<string, Partial<Settings>>
  /** Edited centerlines, keyed by character followed by variant index. */
  points: Record<string, Point[][]>
  alts: Record<string, number>
}

export type Stroke = { kind: 'stroke'; advance: number; lines: Point[][]; settings: Settings }
export type Shape =
  | { kind: 'empty'; advance: number }
  | { kind: 'missing'; advance: number }
  | { kind: 'ink'; advance: number; d: string; matrix: number[] | null }
  | Stroke

/** Vertical squash applied to a round pen to imitate a chisel nib. */
const CHISEL = 0.53
const TALL = -400
export const MISSING: Shape = { kind: 'missing', advance: 480 }
/** The red box drawn for a character the font has no glyph for. */
export const MISSING_BOX = { x: 60, y: -420, width: 360, height: 420, stroke: 20 }

export const settingsFor = (S: FontState, c: string): Settings => ({ ...S.global, ...S.letters[c] })
export const variantOf = (S: FontState, c: string) => S.alts[c] || 0
export const pointsKey = (S: FontState, c: string) => c + variantOf(S, c)
/** Vertical squash of the pen: below 1 for a chisel nib. */
export const nib = (s: Settings) => (s.pen === 'Chisel' ? CHISEL : 1)

export const sourceLines = (data: GlyphData, S: FontState, c: string): Point[][] =>
  S.points[pointsKey(S, c)] || data[c][variantOf(S, c)][1]

/** The glyph that draws a character. Like the font, capitals use the lowercase drawing. */
export function glyphKey(data: GlyphData, c: string): string | null {
  if (Object.hasOwn(data, c)) return c
  const lower = c.toLowerCase()
  return lower !== c && lower.toUpperCase() === c && Object.hasOwn(data, lower) ? lower : null
}

/** Horizontal scale, including the pull of lowercase letters to a common width. */
export const scaleX = (s: Settings, c: string, w: number) =>
  (s.width / 100) * (1 + (/[a-z]/.test(c) ? (s.uniform / 100) * (490 / w - 1) : 0))

const shear = (s: Settings) => Math.tan((s.slant * Math.PI) / 180)

/** Maps a source point to glyph space. */
export function mapper(s: Settings, c: string, w: number) {
  const x = scaleX(s, c, w), y = s.height / 100, k = shear(s)
  return ([a, b]: Point): Point => {
    const h = y * (b > 0 ? (b * s.down) / 100 : b < TALL ? TALL + ((b - TALL) * s.up) / 100 : b)
    return [a * x - h * k, h - s.base]
  }
}

/** Maps a point in glyph space back to source space. */
export function unmapper(s: Settings, c: string, w: number) {
  const x = scaleX(s, c, w), y = s.height / 100, k = shear(s)
  return ([a, b]: Point): Point => {
    const h = b + s.base, q = h / y
    return [(a + h * k) / x, q > 0 ? (q * 100) / s.down : q < TALL ? TALL + ((q - TALL) * 100) / s.up : q]
  }
}

function smoothLine(line: Point[], amount: number): Point[] {
  const f = amount / 100
  let p = line
  for (let r = 0; r < 4; r++)
    p = p.map((v, j) =>
      j && j < p.length - 1
        ? (v.map((a, l) => a * (1 - f * 0.72) + 0.36 * f * (p[j - 1][l] + p[j + 1][l])) as Point)
        : v)
  return p
}

export function shape(data: GlyphData, S: FontState, c: string, original = false): Shape {
  if (c === ' ') return { kind: 'empty', advance: 320 + S.global.gap }
  if (!Object.hasOwn(data, c)) return MISSING
  const [w, , d] = data[c][variantOf(S, c)]
  if (original) return { kind: 'ink', advance: w, d, matrix: null }
  const s = settingsFor(S, c), x = scaleX(s, c, w), advance = w * x + s.gap
  if (s.pen === 'Scan') {
    const y = s.height / 100
    return { kind: 'ink', advance, d, matrix: [x, 0, -shear(s) * y, y, 0, -850 * y - s.base] }
  }
  const map = mapper(s, c, w)
  const lines = sourceLines(data, S, c).map(line =>
    smoothLine(line.map(map), s.smooth).map(([a, b]): Point => [Math.round(a), Math.round(b / nib(s))]))
  return { kind: 'stroke', advance, lines, settings: s }
}

/** A stroke's centerlines where they are drawn, in glyph space. */
export const drawnLines = (g: Stroke): Point[][] =>
  g.lines.map(line => line.map(([a, b]): Point => [a, b * nib(g.settings)]))

/** Where scanned ink sits in glyph space, as an SVG matrix. */
export const inkMatrix = (g: Shape & { kind: 'ink' }): number[] => g.matrix ?? [1, 0, 0, 1, 0, -850]

/** SVG path data for a stroke's centerlines, before the nib squash. A single point is a dot. */
export const strokeData = (g: Stroke) => g.lines.map(p => 'M' + p.join(' L') + (p.length === 1 ? 'l1 0' : '')).join('')

export function markup(g: Shape): string {
  switch (g.kind) {
    case 'empty':
      return ''
    case 'missing': {
      const b = MISSING_BOX
      return `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" stroke="red" fill="none" stroke-width="${b.stroke}"/>`
    }
    case 'ink':
      return `<path transform="${g.matrix ? `matrix(${g.matrix.join(' ')})` : 'translate(0 -850)'}" fill-rule="evenodd" d="${g.d}"/>`
    case 'stroke': {
      const cap = g.settings.pen === 'Square' ? 'square' : 'round'
      return `<path transform="scale(1 ${nib(g.settings)})" stroke="currentColor" fill="none" stroke-width="${g.settings.weight}" stroke-linecap="${cap}" stroke-linejoin="round" d="${strokeData(g)}"/>`
    }
  }
}

// Text layout

export interface Placed {
  /** The glyph drawn here: a data key, '' for blank space, or null when the font has no glyph. */
  key: string | null
  x: number
  w: number
  /** Position and length of the character in the text, in UTF-16 units. */
  at: number
  len: number
}

export interface Line {
  glyphs: Placed[]
  /** Text range on this line. `end` stops before the line break of a hard line. */
  start: number
  end: number
  /** Ends at a typed line break rather than a wrap. */
  hard: boolean
}

export interface Typeset {
  lines: Line[]
  /** The shape of every glyph used, by data key. */
  shapes: Map<string, Shape>
  left: number
}

/**
 * Sets text in lines no wider than `measure`. Lines break at spaces and line
 * breaks, and inside a word only when the word alone is too wide.
 */
export function typeset(
  data: GlyphData, S: FontState, text: string, measure: number,
  { original = false, left = 0 } = {},
): Typeset {
  const shapes = new Map<string, Shape>()
  const space = shape(data, S, ' ').advance
  const limit = left + measure
  const advance = (key: string | null) => {
    if (key === null) return MISSING.advance
    let g = shapes.get(key)
    if (!g) shapes.set(key, (g = shape(data, S, key, original)))
    return g.advance
  }
  const lines: Line[] = []
  let line: Line = { glyphs: [], start: 0, end: 0, hard: false }
  let x = left
  const wrap = (at: number, hard: boolean) => {
    line.end = at
    line.hard = hard
    lines.push(line)
    line = { glyphs: [], start: hard ? at + 1 : at, end: 0, hard: false }
    x = left
  }
  for (let i = 0; i < text.length;) {
    const c = text[i]
    if (c === '\n') { wrap(i++, true); continue }
    if (c === ' ') {
      line.glyphs.push({ key: '', x, w: space, at: i++, len: 1 })
      x += space
      continue
    }
    const word: Placed[] = []
    let width = 0, j = i
    while (j < text.length && text[j] !== ' ' && text[j] !== '\n') {
      const ch = String.fromCodePoint(text.codePointAt(j)!)
      const blank = ch === '\t' || ch === '\u00a0'
      const key = blank ? '' : glyphKey(data, ch)
      const w = blank ? space * (ch === '\t' ? 4 : 1) : advance(key)
      word.push({ key, x: 0, w, at: j, len: ch.length })
      width += w
      j += ch.length
    }
    if (x > left && x + width > limit) wrap(i, false)
    for (const g of word) {
      if (x > left && x + g.w > limit) wrap(g.at, false)
      g.x = x
      line.glyphs.push(g)
      x += g.w
    }
    i = j
  }
  line.end = text.length
  lines.push(line)
  return { lines, shapes, left }
}

/** Inline SVG for typeset text: one group per drawn glyph, with baselines `leading` apart. */
export function inkMarkup(ts: Typeset, top: number, leading: number): string {
  let body = ''
  ts.lines.forEach((line, k) => {
    for (const g of line.glyphs)
      if (g.key !== '')
        body += `<g transform="translate(${g.x} ${top + k * leading})">${markup(g.key === null ? MISSING : ts.shapes.get(g.key)!)}</g>`
  })
  return body
}

/**
 * The line a caret sits on. Where a wrapped line ends, the same text position
 * is also the start of the next line; `after` picks the end of the first one.
 */
export function caretLine(ts: Typeset, index: number, after = false): number {
  let k = ts.lines.length - 1
  while (k > 0 && ts.lines[k].start > index) k--
  if (after && k > 0 && index === ts.lines[k].start && !ts.lines[k - 1].hard) k--
  return k
}

export function caretX(ts: Typeset, k: number, index: number): number {
  const { glyphs } = ts.lines[k]
  for (const g of glyphs) if (g.at >= index) return g.x
  const last = glyphs.at(-1)
  return last ? last.x + last.w : ts.left
}

/** The caret position nearest to x on line k, and whether it is the end of a wrapped line. */
export function indexAt(ts: Typeset, k: number, x: number): { index: number; after: boolean } {
  const line = ts.lines[k]
  for (const g of line.glyphs) if (x < g.x + g.w / 2) return { index: g.at, after: false }
  return { index: line.end, after: !line.hard && k < ts.lines.length - 1 }
}

// Stroke editing

const tidy = (v: number) => Math.round(v * 100) / 100

/**
 * Starts a drag on point `j` of a source centerline. The returned function
 * takes the drag distance in glyph space and returns the reshaped line.
 * Neighbours follow along a cosine curve over `reach` source units, and the
 * move is scaled so the drawn stroke stays under the pointer after smoothing.
 * An infinite reach moves the whole stroke.
 */
export function pull(line: Point[], j: number, s: Settings, c: string, w: number, reach = 170) {
  const along = [0]
  for (let k = 1; k < line.length; k++)
    along.push(along[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]))
  const weights = along.map(d => {
    const t = Math.abs(d - along[j]) / reach
    return t < 1 ? (1 + Math.cos(Math.PI * t)) / 2 : 0
  })
  const kept = smoothLine(weights.map((v): Point => [v, 0]), s.smooth)[j][0]
  // The move is made where the stroke is drawn and mapped back, so it stays exact
  // across the baseline and the x-height, where the vertical scale changes.
  const back = unmapper(s, c, w), drawn = line.map(mapper(s, c, w))
  return (dx: number, dy: number): Point[] =>
    drawn.map(([a, b], k) => {
      if (!weights[k]) return [tidy(line[k][0]), tidy(line[k][1])]
      const [x, y] = back([a + (dx * weights[k]) / kept, b + (dy * weights[k]) / kept])
      return [tidy(x), tidy(y)]
    })
}

/** Evenly spaced points along a path, keeping both ends. A path shorter than half a step is a dot. */
export function resample(path: Point[], step = 12): Point[] {
  const out: Point[] = [path[0]]
  let since = 0, total = 0
  for (let k = 1; k < path.length; k++) {
    let [ax, ay] = path[k - 1]
    const [bx, by] = path[k]
    let rest = Math.hypot(bx - ax, by - ay)
    total += rest
    while (since + rest >= step) {
      const t = (step - since) / rest
      ax += (bx - ax) * t
      ay += (by - ay) * t
      out.push([ax, ay])
      rest = Math.hypot(bx - ax, by - ay)
      since = 0
    }
    since += rest
  }
  if (total < step / 2) return [[tidy(path[0][0]), tidy(path[0][1])]]
  const end = path[path.length - 1]
  if (since < step / 2 && out.length > 1) out[out.length - 1] = end
  else out.push(end)
  return out.map(([a, b]): Point => [tidy(a), tidy(b)])
}
