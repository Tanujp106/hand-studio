import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import data from '../src/glyphs.json'
import baseline from './fixtures/baseline.json'
import {
  caretLine, caretX, drawnLines, glyphKey, indexAt, inkMarkup, mapper, markup, pull, resample, shape, typeset,
  unmapper, type FontState, type GlyphData, type Point, type Settings, type Stroke,
} from '../src/engine'
import { APPROVED, freshState, INK, TEXT } from '../src/project'

const D = data as unknown as GlyphData
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)
const glyph = (S: FontState, c: string) => {
  const g = shape(D, S, c)
  return [g.advance, hash(markup(g))]
}
const cases = baseline.cases as unknown as Record<string, Record<string, [number, string]>>
/** The prototype's proof: a 7150 unit page with 180 unit margins and 1360 unit leading. */
const proof = (S: FontState, text: string) => {
  const ts = typeset(D, S, text, 6720, { left: 180 })
  const height = 940 + (ts.lines.length - 1) * 1360 + 520
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7150 ${height}" color="${INK}" fill="currentColor">${inkMarkup(ts, 940, 1360)}</svg>`
}

for (const [name, settings] of Object.entries(baseline.configs as Record<string, Partial<Settings>>)) {
  test(`every glyph and variant matches the prototype: ${name}`, () => {
    const S = freshState()
    Object.assign(S.global, settings)
    for (const c of [' ', 'A']) assert.deepEqual(glyph(S, c), cases[name][c])
    for (const c of Object.keys(D))
      D[c].forEach((_, i) => {
        S.alts = { [c]: i }
        assert.deepEqual(glyph(S, c), cases[name][c + i], `${c} sample ${i + 1}`)
      })
    S.alts = {}
    assert.equal(hash(proof(S, TEXT)), cases[name].proof[1])
  })
}

test('overrides, edited points and samples match the prototype and stay local', () => {
  const S = freshState()
  S.letters.g = { weight: 110, down: 120 }
  S.points.a0 = structuredClone(D.a[0][1])
  S.points.a0[0][0] = [50, -300]
  S.alts.e = 2
  for (const c of ['a', 'g', 'e', 'b']) assert.deepEqual(glyph(S, c), cases.edited[c])
  assert.deepEqual(glyph(S, 'b'), glyph(freshState(), 'b'))
})

test('width and height do not change pen thickness', () => {
  const S = freshState()
  Object.assign(S.global, { width: 150, height: 130 })
  const g = shape(D, S, 'o')
  assert.ok(g.kind === 'stroke' && markup(g).includes('stroke-width="70"') && markup(g).includes('scale(1 1)'))
})

const tilted: Settings = { ...APPROVED, slant: 12, down: 60, up: 130, base: 40 }

test('glyph space maps back to source space', () => {
  const map = mapper(tilted, 'g', 500), back = unmapper(tilted, 'g', 500)
  for (const p of [[200, -600], [10, -400], [333, -200], [80, 0], [140, 180]] as Point[]) {
    const [a, b] = back(map(p))
    assert.ok(Math.abs(a - p[0]) < 1e-9 && Math.abs(b - p[1]) < 1e-9, String(p))
  }
})

test('capitals use lowercase glyphs and unknown characters have none', () => {
  assert.equal(glyphKey(D, 'g'), 'g')
  assert.equal(glyphKey(D, 'G'), 'g')
  assert.equal(glyphKey(D, '7'), '7')
  assert.equal(glyphKey(D, 'é'), null)
  assert.equal(glyphKey(D, 'É'), null)
  assert.equal(glyphKey(D, 'constructor'), null)
})

test('text wraps at spaces and breaks at line breaks, keeping text positions', () => {
  const S = freshState()
  const text = 'made by hand\n\nAnd é 😀 ok'
  const ts = typeset(D, S, text, 3200)
  assert.deepEqual(ts.lines.map(l => text.slice(l.start, l.end)), ['made by ', 'hand', '', 'And é 😀 ', 'ok'])
  assert.deepEqual(ts.lines.map(l => l.hard), [false, true, true, false, false])
  for (const line of ts.lines)
    for (const g of line.glyphs) assert.ok(g.x + g.w <= 3200 || g.key === '', 'only spaces hang past the edge')
  const placed = ts.lines.flatMap(l => l.glyphs)
  assert.equal(placed.map(g => text.slice(g.at, g.at + g.len)).join(''), text.replaceAll('\n', ''))
  assert.deepEqual(placed.filter(g => g.key === null).map(g => text.slice(g.at, g.at + g.len)), ['é', '😀'])
  assert.equal(placed.find(g => text[g.at] === 'A')!.key, 'a')
  // A word wider than the line breaks inside the word.
  const narrow = typeset(D, S, 'handwriting', 1200)
  assert.ok(narrow.lines.length > 1 && narrow.lines.every(l => l.glyphs.length > 0))
  assert.deepEqual(typeset(D, S, '', 3200).lines, [{ glyphs: [], start: 0, end: 0, hard: false }])
})

test('carets resolve on wrapped and broken lines', () => {
  const ts = typeset(D, freshState(), 'made by hand\nok', 3200)
  // Position 8 is both the end of "made by " and the start of "hand".
  assert.equal(caretLine(ts, 8), 1)
  assert.equal(caretLine(ts, 8, true), 0)
  assert.equal(caretX(ts, 1, 8), 0)
  const first = ts.lines[0].glyphs.at(-1)!
  assert.equal(caretX(ts, 0, 8), first.x + first.w)
  assert.equal(caretLine(ts, 12), 1)
  assert.equal(caretLine(ts, 12, true), 1)
  assert.equal(caretLine(ts, 13), 2)
  assert.equal(caretLine(ts, 15), 2)
  assert.deepEqual(indexAt(ts, 0, -50), { index: 0, after: false })
  assert.deepEqual(indexAt(ts, 0, 1e6), { index: 8, after: true })
  assert.deepEqual(indexAt(ts, 1, 1e6), { index: 12, after: false })
  assert.deepEqual(indexAt(ts, 2, 1e6), { index: 15, after: false })
  const d = ts.lines[1].glyphs[3]
  assert.deepEqual(indexAt(ts, 1, d.x + 1), { index: 11, after: false })
  assert.deepEqual(indexAt(ts, 1, d.x + d.w - 1), { index: 12, after: false })
})

test('a pulled stroke follows the pointer exactly and fades out along the stroke', () => {
  for (const smooth of [100, 40, 0]) {
    const S = freshState()
    S.global.smooth = smooth
    const s = S.global, w = D.l[0][0], line = D.l[0][1][0], j = Math.floor(line.length / 2)
    const drawn = () => drawnLines(shape(D, S, 'l') as Stroke)[0]
    const before = drawn()
    S.points.l0 = [pull(line, j, s, 'l', w)(40, -25)]
    const after = drawn()
    assert.ok(Math.abs(after[j][0] - before[j][0] - 40) <= 1 && Math.abs(after[j][1] - before[j][1] + 25) <= 1, `smooth ${smooth}`)
    assert.deepEqual([after[0], after.at(-1)], [before[0], before.at(-1)], 'far ends stay put')
    const moved = after.map((p, k) => Math.hypot(p[0] - before[k][0], p[1] - before[k][1]))
    assert.ok(moved.every((m, k) => k === 0 || k > j || m >= moved[k - 1] - 1), 'movement grows towards the grabbed point')
  }
  const line = D.l[0][1][0]
  const whole = pull(line, 3, APPROVED, 'l', D.l[0][0], Infinity)(10, 0)
  const step = whole[0][0] - line[0][0]
  assert.ok(step > 0 && whole.every((p, k) => Math.abs(p[0] - line[k][0] - step) < 0.02 && p[1] === line[k][1]))
})

test('a whole stroke moves without changing shape, even across the baseline', () => {
  const S = freshState()
  Object.assign(S.global, tilted)
  const i = D.g[0][1].findIndex(l => l.some(p => p[1] > 60) && l.some(p => p[1] < -60))
  assert.ok(i >= 0, 'g has a stroke that crosses the baseline')
  const drawn = () => drawnLines(shape(D, S, 'g') as Stroke)[i]
  const before = drawn()
  S.points.g0 = structuredClone(D.g[0][1])
  S.points.g0[i] = pull(D.g[0][1][i], 2, S.global, 'g', D.g[0][0], Infinity)(35, 90)
  const after = drawn()
  assert.ok(after.every((p, k) => Math.abs(p[0] - before[k][0] - 35) <= 1 && Math.abs(p[1] - before[k][1] - 90) <= 1))
  assert.notDeepEqual(S.points.g0[i], D.g[0][1][i])
})

test('drawn paths are resampled evenly', () => {
  const path: Point[] = [[0, 0], [3, 0], [50, 0], [50, 31]]
  const out = resample(path, 12)
  assert.deepEqual([out[0], out.at(-1)], [[0, 0], [50, 31]])
  // The path only runs along the axes, so distance along it is the sum of both offsets.
  for (let k = 1; k < out.length - 1; k++)
    assert.ok(Math.abs(Math.abs(out[k][0] - out[k - 1][0]) + Math.abs(out[k][1] - out[k - 1][1]) - 12) < 0.02)
  assert.deepEqual(resample([[5, 5], [6, 6]], 12), [[5, 5]])
  assert.deepEqual(resample([[5, 5]], 12), [[5, 5]])
})
