/** The letter canvas: one large glyph whose strokes can be reshaped, drawn and erased. */
import * as engine from './engine'
import type { Point } from './engine'

export type Tool = 'reshape' | 'draw' | 'erase'

export interface CanvasView {
  data: engine.GlyphData
  S: engine.FontState
  ch: string
  ink: string
  tool: Tool
  /** Show the scanned ink behind the strokes. */
  original: boolean
}

/** Visible glyph space: 2000 units wide around the glyph, from above the ascenders to below the tails. */
const BOX = { top: -980, width: 2000, height: 1500 }

export function createCanvas(root: HTMLElement, hooks: {
  /** An edit is about to start. */
  touch(): void
  /** The glyph changed. `done` is false while a gesture is still in progress. */
  changed(done: boolean): void
}) {
  let view: CanvasView
  let hover: { i: number; j: number } | null = null
  let drag: { i: number; j: number; from: Point; move: (dx: number, dy: number) => Point[] } | null = null
  let sketch: { i: number; path: Point[] } | null = null

  function geometry() {
    const { data, S, ch } = view
    const g = engine.shape(data, S, ch)
    return {
      g, s: engine.settingsFor(S, ch), w: data[ch][engine.variantOf(S, ch)][0],
      lines: g.kind === 'stroke' ? engine.drawnLines(g) : null,
    }
  }

  /** This letter's editable centerlines, copied from the scan the first time they change. */
  function own() {
    const { data, S, ch } = view
    return (S.points[engine.pointsKey(S, ch)] ??= structuredClone(engine.sourceLines(data, S, ch)))
  }

  function point(e: PointerEvent): Point {
    const svg = root.firstElementChild as SVGSVGElement
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
    return [p.x, p.y]
  }

  /** The nearest drawn point within reach of the stroke's edge. A finger gets more room than a mouse. */
  function nearest([x, y]: Point, lines: Point[][], weight: number, touch = false) {
    const slack = touch ? Math.max(30, 22 / (root.firstElementChild as SVGSVGElement).getScreenCTM()!.a) : 30
    let best: { i: number; j: number } | null = null, least = (Math.max(weight / 2, 30) + slack) ** 2
    lines.forEach((line, i) => line.forEach(([a, b], j) => {
      const d = (a - x) ** 2 + (b - y) ** 2
      if (d < least) { least = d; best = { i, j } }
    }))
    return best as { i: number; j: number } | null
  }

  function render(next?: CanvasView) {
    if (next) {
      if (view && (next.ch !== view.ch || next.tool !== view.tool)) hover = null
      view = next
    }
    const { g, s, lines } = geometry()
    const guide = 'fill="none" vector-effect="non-scaling-stroke"'
    let body =
      `<path class="guide" ${guide} d="M-9000 0H9000"/>` +
      `<path class="guide soft" ${guide} d="M-9000 -400H9000M0 -3000V3000M${g.advance} -3000V3000"/>`
    if (view.original) {
      const { S, ch } = view
      const scan = { ...S, letters: { ...S.letters, [ch]: { ...S.letters[ch], pen: 'Scan' as const } } }
      body += `<g class="ghost">${engine.markup(engine.shape(view.data, scan, ch))}</g>`
    }
    body += engine.markup(g)
    const at = drag ?? hover
    if (lines && g.kind === 'stroke' && at && lines[at.i]?.[at.j]) {
      if (view.tool === 'erase')
        body += `<g class="doomed">${engine.markup({ ...g, lines: [g.lines[at.i]] })}</g>`
      else if (view.tool === 'reshape') {
        const [x, y] = lines[at.i][at.j]
        body += `<circle class="grip" ${guide} cx="${x}" cy="${y}" r="${s.weight / 2 + 12}"/>`
      }
    }
    root.innerHTML =
      `<svg viewBox="${g.advance / 2 - BOX.width / 2} ${BOX.top} ${BOX.width} ${BOX.height}" fill="currentColor" style="color:${view.ink}" aria-hidden="true">${body}</svg>`
    root.style.cursor = !lines ? 'default'
      : view.tool === 'draw' ? 'crosshair'
      : drag ? 'grabbing'
      : hover ? (view.tool === 'erase' ? 'pointer' : 'grab')
      : 'default'
  }

  root.addEventListener('pointerdown', e => {
    const { lines, s, w } = geometry()
    if (e.button !== 0 || !lines) return
    const p = point(e)
    if (view.tool === 'draw') {
      hooks.touch()
      const all = own()
      all.push(engine.resample([engine.unmapper(s, view.ch, w)(p)]))
      sketch = { i: all.length - 1, path: [p] }
    } else {
      const hit = nearest(p, lines, s.weight, e.pointerType === 'touch')
      if (!hit) return
      hooks.touch()
      if (view.tool === 'erase') {
        own().splice(hit.i, 1)
        hover = null
        return hooks.changed(true)
      }
      const line = engine.sourceLines(view.data, view.S, view.ch)[hit.i].map((q): Point => [q[0], q[1]])
      drag = { ...hit, from: p, move: engine.pull(line, hit.j, s, view.ch, w, e.shiftKey ? Infinity : undefined) }
    }
    e.preventDefault()
    root.setPointerCapture(e.pointerId)
    hooks.changed(false)
  })

  root.addEventListener('pointermove', e => {
    if (!view) return
    const p = point(e)
    if (sketch) {
      const last = sketch.path.at(-1)!
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 4) return
      sketch.path.push(p)
      const { s, w } = geometry()
      own()[sketch.i] = engine.resample(sketch.path.map(engine.unmapper(s, view.ch, w)))
      hooks.changed(false)
    } else if (drag) {
      own()[drag.i] = drag.move(p[0] - drag.from[0], p[1] - drag.from[1])
      hooks.changed(false)
    } else if (e.pointerType !== 'touch' && view.tool !== 'draw') {
      const { lines, s } = geometry()
      const hit = lines && nearest(p, lines, s.weight)
      if (hit?.i === hover?.i && hit?.j === hover?.j) return
      hover = hit
      render()
    }
  })

  const finish = (e: PointerEvent) => {
    if (!sketch && !drag) return
    if (e.type === 'pointercancel' && sketch) own().splice(sketch.i, 1)
    sketch = drag = null
    hooks.changed(true)
  }
  root.addEventListener('pointerup', finish)
  root.addEventListener('pointercancel', finish)
  root.addEventListener('pointerleave', () => {
    if (!hover || drag) return
    hover = null
    render()
  })

  return { render }
}
