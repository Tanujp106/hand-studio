import assert from 'node:assert/strict'
import { test } from 'node:test'
import data from '../src/glyphs.json'
import type { GlyphData } from '../src/engine'
import { APPROVED, freshProject, History, loadDraft, readProject, saveDraft, writeProject } from '../src/project'

const D = data as unknown as GlyphData
const store = (init: Record<string, string> = {}) => ({
  getItem: (k: string) => init[k] ?? null,
  setItem: (k: string, v: string) => { init[k] = v },
})
const edited = () => {
  const p = freshProject()
  p.S.letters.g = { weight: 90 }
  p.S.points.a0 = structuredClone(D.a[0][1])
  p.S.alts.e = 2
  p.text = 'hello'
  p.ink = '#ff0000'
  return p
}

test('the approved Tanmark project loads and saves byte for byte', () => {
  const saved = '{"studio":1,"S":{"global":{"pen":"Round","weight":70,"smooth":100,"uniform":40,"width":81,"height":96,"up":107,"down":51,"slant":2,"base":-11,"gap":-19},"letters":{},"points":{},"alts":{}},"text":"little things, made by hand.","ink":"#202532"}'
  assert.equal(writeProject(readProject(JSON.parse(saved), D)), saved)
})

test('save and reload keeps every edit', () => {
  assert.deepEqual(readProject(JSON.parse(writeProject(edited())), D), edited())
})

test('malformed projects are rejected', () => {
  const bad = (change: (p: any) => void) => {
    const p = JSON.parse(writeProject(edited()))
    change(p)
    assert.throws(() => readProject(p, D))
  }
  bad(p => { p.studio = 2 })
  bad(p => { delete p.S.points })
  bad(p => { p.S.global.weight = '70' })
  bad(p => { p.S.global.pen = 'Crayon' })
  bad(p => { p.S.alts.e = 9 })
  bad(p => { p.S.points.a0 = [[]] })
  bad(p => { p.S.points.a0 = [[[1, null]]] })
  bad(p => { p.S.letters.é = {} })
})

test('undo and redo walk edits and ignore checkpoints without edits', () => {
  const h = new History()
  h.checkpoint('a')
  h.checkpoint('b')
  h.checkpoint('c') // Slider touched but not moved.
  assert.equal(h.undo('c'), 'b')
  assert.equal(h.undo('b'), 'a')
  assert.equal(h.undo('a'), null)
  assert.equal(h.redo('a'), 'b')
  h.checkpoint('b') // Touching a control must not lose redo.
  assert.equal(h.redo('b'), 'c')
  assert.equal(h.redo('c'), null)
  assert.equal(h.undo('c'), 'b')
  h.checkpoint('b')
  assert.equal(h.canRedo('x'), false)
  assert.equal(h.undo('x'), 'b')
  assert.equal(h.redo('b'), 'x')
  assert.equal(h.redo('x'), null)
})

test('drafts restore the project, its name and save state, migrate the prototype key and survive corruption', () => {
  const s = store()
  saveDraft(s, { project: edited(), base: 'repo', saved: 'file', name: 'Mine' })
  assert.deepEqual(loadDraft(s, D), { project: edited(), base: 'repo', saved: 'file', name: 'Mine' })
  // Drafts written before names and save state were kept.
  const early = store({ handStudio2: JSON.stringify({ project: JSON.parse(writeProject(edited())), base: null }) })
  assert.deepEqual(loadDraft(early, D), { project: edited(), base: null, saved: null, name: null })
  const old = loadDraft(store({ handStudio1: JSON.stringify(edited().S) }), D)
  assert.deepEqual(old?.project.S, edited().S)
  assert.equal(loadDraft(store({ handStudio2: '{oops' }), D), null)
  assert.equal(loadDraft(store(), D), null)
  assert.deepEqual(freshProject().S.global, APPROVED)
})
