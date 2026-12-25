import data from './glyphs.json'
import { createCanvas, type Tool } from './canvas'
import * as engine from './engine'
import * as files from './files'
import { createPage, inkUses, LEADING, type Paper } from './page'
import { createPanel, type PanelModel } from './panel'
import { APPROVED, freshProject, History, loadDraft, NAME, readProject, saveDraft, TEXT, writeProject, type Project } from './project'
import { $, choices, menu, toast } from './ui'

declare global {
  interface Window {
    /** Injected by studio.py. Null when index.html is opened directly. */
    STUDIO: { project: unknown; token: string } | null
  }
}

type Mode = 'write' | 'letters'
/** Interface state kept between visits. It is not part of the project. */
interface View {
  mode: Mode
  ch: string
  tool: Tool
  paper: Paper
  /** Text size on the page, in pixels per em. */
  size: number
  panel: boolean
  more: boolean
}

const D = data as unknown as engine.GlyphData
const keys = Object.keys(D)
const GROUPS: [string, (c: string) => boolean][] = [
  ['Lowercase', c => /[a-z]/.test(c)],
  ['Numbers', c => /\d/.test(c)],
  ['Symbols', c => !/[a-z\d]/.test(c)],
]
/** A new project starts with an empty page. Neither it nor the first sample is worth saving yet. */
const blankProject = (): Project => ({ ...freshProject(), text: '' })
const UNTOUCHED = [writeProject(freshProject()), writeProject(blankProject())]
const VIEW_KEY = 'handStudioView'
const mac = /Mac|iPhone|iPad/.test(navigator.platform)
/** A finger rather than a mouse and keyboard, so hints do not name keys that are not there. */
const touch = matchMedia('(hover: none)').matches
const server = window.STUDIO

// The document: the project, where it is saved and how to step back through it.
let P: Project
let name = NAME
/** The project as last written to a file, or null if it never was. */
let saved: string | null = null
let handle: files.Handle | null = null
let history = new History()
/** The project that New or Open replaced, so undo can bring it back. */
let previous: { project: string; name: string; saved: string | null; handle: files.Handle | null; history: History } | null = null
/** The font repository's project, when the local server is running. */
let base = server ? JSON.parse(writeProject(readProject(server.project, D))) as Project : null
let stale = false

const view = loadView()
let original = false
/** The kind of typing in progress, so a run of keystrokes is one undo step. */
let typing = '', typedAt = 0

function loadView(): View {
  const v: View = { mode: 'write', ch: 'a', tool: 'reshape', paper: 'plain', size: innerWidth < 760 ? 30 : 44, panel: true, more: false }
  try {
    const kept = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}')
    if (kept.mode === 'letters') v.mode = 'letters'
    if (typeof kept.ch === 'string' && Object.hasOwn(D, kept.ch)) v.ch = kept.ch
    if (['reshape', 'draw', 'erase'].includes(kept.tool)) v.tool = kept.tool
    if (['plain', 'lined', 'guides'].includes(kept.paper)) v.paper = kept.paper
    if (Number.isFinite(kept.size)) v.size = Math.min(96, Math.max(20, kept.size))
    v.panel = kept.panel !== false
    v.more = kept.more === true
  } catch { /* Start from the defaults. */ }
  return v
}

function keepView() {
  try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)) } catch { /* Storage may be blocked. */ }
}

function start(): Project {
  let draft = null
  try { draft = loadDraft(localStorage, D) } catch { /* Storage may be blocked. */ }
  if (draft) {
    name = draft.name ?? NAME
    saved = draft.saved
  }
  if (!base) return draft?.project ?? freshProject()
  if (!draft || writeProject(draft.project) === writeProject(base)) return readProject(base, D)
  stale = draft.base !== writeProject(base)
  return draft.project
}

const now = () => writeProject(P)
const fontOf = (p: Project) => JSON.stringify([p.S, p.ink])

/** Marks the state before an edit, so undo returns to it. */
function checkpoint() {
  history.checkpoint(now())
  typing = ''
}

const isEdited = (c: string) =>
  !!P.S.letters[c] || !!P.S.alts[c] || Object.keys(P.S.points).some(k => k.startsWith(c) && /^\d+$/.test(k.slice(c.length)))

const svg = (body: string, box: number[]) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(' ')}" color="${P.ink}" fill="currentColor">${body}</svg>`

// Views

const page = createPage($('sheet'), {
  input(text, kind, elsewhere) {
    // Typing in one place is one undo step until it pauses, moves or turns into deleting.
    const run = /^(insert(Text|CompositionText|FromComposition)|deleteCompositionText)$/.test(kind) ? 'insert' : kind.startsWith('delete') ? 'delete' : ''
    const t = performance.now()
    if (!run || run !== typing || elsewhere || t - typedAt > 1500) history.checkpoint(now())
    typing = run
    typedAt = t
    P.text = text
    draw()
  },
  pick: key => setMode('letters', key),
})

const canvas = createCanvas($('canvas'), {
  touch: checkpoint,
  changed: done => (done ? refresh() : draw()),
})

const panel = createPanel($('panel'), {
  touch: checkpoint,
  set(key, value) {
    // The scan ignores the style, so a style change goes back to showing the strokes.
    original = false
    panel.showOriginal(false)
    if (view.mode === 'write') Object.assign(P.S.global, { [key]: value })
    else {
      // A letter keeps a setting of its own only while it differs from the shared one.
      const own: Record<string, unknown> = (P.S.letters[view.ch] ??= {})
      if (value === P.S.global[key]) delete own[key]
      else own[key] = value
      if (!Object.keys(own).length) delete P.S.letters[view.ch]
    }
    if (key === 'pen') refresh()
    else draw()
  },
  clear(key) {
    checkpoint()
    if (view.mode === 'write') Object.assign(P.S.global, { [key]: APPROVED[key] })
    else {
      delete P.S.letters[view.ch]?.[key]
      if (!Object.keys(P.S.letters[view.ch] ?? { kept: 1 }).length) delete P.S.letters[view.ch]
    }
    refresh()
  },
  sample(index) {
    checkpoint()
    if (index) P.S.alts[view.ch] = index
    else delete P.S.alts[view.ch]
    refresh()
  },
  reset() {
    checkpoint()
    if (view.mode === 'write') P.S.global = { ...APPROVED }
    else {
      delete P.S.letters[view.ch]
      delete P.S.alts[view.ch]
      for (let i = 0; i < D[view.ch].length; i++) delete P.S.points[view.ch + i]
    }
    original = false
    refresh()
  },
  canReset: () => model().canReset,
  ink(value) {
    P.ink = value
    draw()
  },
  size(value) {
    view.size = value
    keepView()
    draw()
  },
  paper(value) {
    view.paper = value
    keepView()
    draw()
  },
  original(on) {
    original = on
    draw()
  },
  more(open) {
    view.more = open
    keepView()
  },
})

function model(): PanelModel {
  const one = view.mode === 'letters', c = view.ch
  return {
    scope: one ? 'one' : 'all',
    ch: c,
    settings: one ? engine.settingsFor(P.S, c) : P.S.global,
    shared: one ? P.S.global : APPROVED,
    samples: one ? D[c].map((_, i) => glyphSvg(c, { ...P.S, alts: { ...P.S.alts, [c]: i } })) : [],
    sample: engine.variantOf(P.S, c),
    canReset: one ? isEdited(c) : JSON.stringify(P.S.global) !== JSON.stringify(APPROVED),
    ink: P.ink, size: view.size, paper: view.paper, original, more: view.more,
  }
}

/** A small drawing of one glyph, as used in the character list. */
function glyphSvg(c: string, S = P.S) {
  const g = engine.shape(D, S, c)
  return svg(engine.markup(g), [g.advance / 2 - 620, -895, 1240, 1380])
}

const rail = $('rail')
for (const [title, belongs] of GROUPS) {
  const cells = document.createElement('div')
  cells.className = 'cells'
  for (const c of keys.filter(belongs)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'cell'
    b.dataset.key = c
    b.title = 'U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')
    b.setAttribute('aria-label', c)
    cells.append(b)
  }
  const heading = document.createElement('h2')
  heading.textContent = title
  rail.append(heading, cells)
}
const cells = [...rail.querySelectorAll<HTMLButtonElement>('.cell')]

const drawnCells = new Map<string, string>()

let strip: { ts: engine.Typeset; scale: number } | null = null

function drawLetters() {
  const c = view.ch
  for (const b of cells) {
    const key = b.dataset.key!
    // Only the cells whose drawing changed, because this runs on every move of a drag.
    const html = glyphSvg(key) + (isEdited(key) ? '<i title="Has changes of its own"></i>' : '')
    if (drawnCells.get(key) !== html) {
      drawnCells.set(key, html)
      b.innerHTML = html
    }
    b.setAttribute('aria-current', String(key === c))
    b.tabIndex = key === c ? 0 : -1
  }
  canvas.render({ data: D, S: P.S, ch: c, ink: P.ink, tool: view.tool, original })
  $('letterName').replaceChildren(c, Object.assign(document.createElement('small'), { textContent: cells.find(b => b.dataset.key === c)!.title }))
  $('canvas').setAttribute('aria-label', `The letter ${c}, drawn large`)
  $('ghost').setAttribute('aria-pressed', String(original))

  const pen = engine.settingsFor(P.S, c).pen, empty = !engine.sourceLines(D, P.S, c).length
  $('hint').textContent =
    pen === 'Scan' ? 'This letter shows the scanned ink. Choose another brush to edit its strokes.'
    : empty && view.tool !== 'draw' ? 'Nothing is drawn here. Choose Draw to write this letter.'
    : view.tool === 'draw' ? `Draw a stroke. ${touch ? 'Tap' : 'Click'} for a dot.`
    : view.tool === 'erase' ? `${touch ? 'Tap' : 'Click'} a stroke to remove it.`
    : 'Drag a stroke to bend it.' + (touch ? '' : ' Hold Shift to move the whole stroke.')

  // Two lines of the page text, so a change to one letter shows in context.
  const box = $('strip'), scale = 26 / 1000
  const ts = engine.typeset(D, P.S, (P.text.trim() || TEXT).replace(/\s+/g, ' '), (box.clientWidth - 32) / scale)
  const height = 2 * LEADING + 120
  strip = { ts, scale }
  box.innerHTML = `<svg viewBox="0 -1000 ${(box.clientWidth - 32) / scale} ${height}" height="${height * scale}" fill="currentColor" style="color:${P.ink}">${inkUses(ts, 'st-', 0, 2, c)}</svg>`
}

function drawPage() {
  page.render({ data: D, S: P.S, text: P.text, ink: P.ink, size: view.size, paper: view.paper, original })
  const { missing, capitals } = page.gaps()
  const shown = missing.slice(0, 6).join(' ') + (missing.length > 6 ? ` and ${missing.length - 6} more` : '')
  $('note').textContent = [
    missing.length ? `No shape yet for ${shown}, so ${missing.length > 1 ? 'they show as red boxes' : 'it shows as a red box'}.` : '',
    capitals ? 'Capitals use the lowercase shapes.' : '',
  ].filter(Boolean).join(' ')
    // The tip is about letters on the page, so an empty page goes without it.
    || (!P.text.trim() ? '' : touch ? 'Tap a letter, then Letters, to change its shape.' : `${mac ? 'Option' : 'Alt'}-click a letter to open it in Letters.`)
}

function drawChrome() {
  const state = now()
  const dirty = base ? fontOf(P) !== fontOf(base) : saved !== state && (saved !== null || !UNTOUCHED.includes(state))
  $<HTMLButtonElement>('undo').disabled = !history.canUndo(state) && !previous
  $<HTMLButtonElement>('redo').disabled = !history.canRedo(state)
  const status = $('status')
  status.textContent = base ? (dirty ? 'Unpublished changes' : 'Published') : saved === state ? 'Saved' : saved === null ? (dirty ? 'Not saved yet' : '') : 'Unsaved changes'
  status.title = base
    ? 'Publish rebuilds the font from this project. Until then your changes are kept in this browser.'
    : 'Your work is kept in this browser as you go. Save writes it to a file.'
  $('save').classList.toggle('primary', !base && dirty)
  $('publish').classList.toggle('primary', dirty)
  $('revert').hidden = !base || !dirty
  const box = $<HTMLInputElement>('name')
  if (document.activeElement !== box) {
    box.value = name
    box.size = Math.max(5, name.length)
  }
  $('exportLetter').firstChild!.textContent = `Letter ${view.ch} `
  document.title = `${name} · Hand Studio`
}

/** Redraws the stage and toolbar and keeps the draft. */
function draw() {
  if (view.mode === 'write') drawPage()
  else drawLetters()
  drawChrome()
  try {
    saveDraft(localStorage, { project: P, base: base && writeProject(base), saved, name })
  } catch { /* Storage may be full or blocked. */ }
}

/** Redraws everything, including the panel's controls. */
function refresh() {
  panel.render(model())
  draw()
}

const markMode = choices<Mode>($('views'), [{ value: 'write', label: 'Write' }, { value: 'letters', label: 'Letters' }], mode => setMode(mode), 'tab')
for (const tab of $('views').children) tab.setAttribute('aria-controls', (tab as HTMLElement).dataset.value!)
const markTool = choices<Tool>($('tools'), [{ value: 'reshape', label: 'Reshape' }, { value: 'draw', label: 'Draw' }, { value: 'erase', label: 'Erase' }], tool => {
  view.tool = tool
  keepView()
  markTool(tool)
  draw()
})

function setMode(mode: Mode, letter?: string) {
  // Going to Letters opens the letter that was just pointed at on the page.
  const pointed = letter ?? (mode === 'letters' && view.mode === 'write' ? page.pointed() : null)
  if (pointed) view.ch = pointed
  view.mode = mode
  keepView()
  showView()
  refresh()
  if (mode === 'write') page.focus()
}

function showView() {
  $('write').hidden = view.mode !== 'write'
  $('letters').hidden = view.mode !== 'letters'
  $('panel').hidden = !view.panel
  $('panelBtn').setAttribute('aria-pressed', String(view.panel))
  markMode(view.mode)
  markTool(view.tool)
}

function pickLetter(c: string) {
  view.ch = c
  keepView()
  refresh()
}

rail.addEventListener('click', e => {
  const key = (e.target as Element).closest<HTMLElement>('.cell')?.dataset.key
  if (key) pickLetter(key)
})
rail.addEventListener('keydown', e => {
  const at = cells.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0 || !e.key.startsWith('Arrow')) return
  e.preventDefault()
  let to = cells[at + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)]
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // The nearest cell in the next row above or below, across group headings.
    const from = cells[at].getBoundingClientRect(), down = e.key === 'ArrowDown'
    const rows = cells.map(b => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => (down ? r.top > from.top + 4 : r.top < from.top - 4))
    const row = rows.length ? (down ? Math.min : Math.max)(...rows.map(({ r }) => r.top)) : NaN
    to = rows.filter(({ r }) => Math.abs(r.top - row) < 4).sort((p, q) => Math.abs(p.r.left - from.left) - Math.abs(q.r.left - from.left))[0]?.b
  }
  if (!to || to === cells[at]) return
  pickLetter(to.dataset.key!)
  to.focus()
})

$('strip').addEventListener('click', e => {
  if (!strip) return
  const box = $('strip').getBoundingClientRect()
  const x = (e.clientX - box.left - 16) / strip.scale
  const k = Math.min(1, strip.ts.lines.length - 1, Math.max(0, Math.floor((e.clientY - box.top) / (LEADING * strip.scale))))
  const key = strip.ts.lines[k].glyphs.find(g => x >= g.x && x < g.x + g.w)?.key
  if (key) pickLetter(key)
})

$('ghost').onclick = () => {
  original = !original
  draw()
}
$('panelBtn').onclick = () => {
  view.panel = !view.panel
  keepView()
  showView()
  draw()
}

// The skip link works from either view, and does not leave a fragment in the address.
$('skip').onclick = e => {
  e.preventDefault()
  setMode('write')
}

// Undo and redo

function travel(to: string | null) {
  if (to === null) return false
  const before = P.text
  P = readProject(JSON.parse(to), D)
  typing = ''
  original = false
  if (P.text !== before) page.restore(P.text, before)
  refresh()
  return true
}

function undo() {
  if (!travel(history.undo(now())) && previous) restorePrevious()
}
const redo = () => travel(history.redo(now()))
$('undo').onclick = undo
$('redo').onclick = redo

// New, open and save

/** Swaps in another project. The one it replaces stays one undo away. */
function replace(next: Project, nextName: string, nextHandle: files.Handle | null, nextSaved: string | null, message: string) {
  previous = { project: now(), name, saved, handle, history }
  P = next
  name = nextName
  handle = nextHandle
  saved = nextSaved
  history = new History()
  typing = ''
  original = false
  files.keepHandle(handle)
  page.restore(P.text)
  // Another project opens on its page, ready to write.
  view.mode = 'write'
  keepView()
  showView()
  refresh()
  page.focus()
  toast(message, { label: 'Undo', run: restorePrevious })
}

function restorePrevious() {
  if (!previous) return
  const before = P.text
  ;({ name, saved, handle, history } = previous)
  P = readProject(JSON.parse(previous.project), D)
  previous = null
  typing = ''
  files.keepHandle(handle)
  page.restore(P.text, before)
  refresh()
}

const fileName = () => name + '.json'
const stem = (file: string) => file.replace(/\.json$/i, '')

function load(text: string, file: string, from: files.Handle | null) {
  let next: Project
  try {
    next = readProject(JSON.parse(text), D)
  } catch {
    return toast(`${file} is not a Hand Studio project.`, undefined, true)
  }
  replace(next, stem(file), from, writeProject(next), `Opened ${file}`)
}

async function open() {
  if (!files.pickers) return $('file').click()
  let picked: files.Handle | null
  try {
    picked = await files.chooseOpen()
  } catch {
    // The browser would not show its file dialog. The plain file input still can.
    return $('file').click()
  }
  if (!picked) return
  try {
    const file = await picked.getFile()
    load(await file.text(), file.name, picked)
  } catch {
    toast('That file could not be opened.', undefined, true)
  }
}

async function save(as = false) {
  const state = now()
  const downloaded = (why = '') => {
    files.download(fileName(), state, 'application/json')
    saved = state
    toast(`Downloaded ${fileName()}${why}`)
    draw()
  }
  if (!files.pickers) return downloaded()
  let target = as ? null : handle
  if (!target) {
    try {
      target = await files.chooseSave(fileName())
    } catch {
      // The browser would not show its save dialog, so the work leaves as a download instead of not at all.
      return downloaded(', because the save dialog did not open')
    }
    if (!target) return
  }
  try {
    if (!(await files.write(target, state))) return toast('Not saved, because the browser was not allowed to change that file.', undefined, true)
    handle = target
    name = stem(target.name)
    saved = state
    files.keepHandle(target)
    toast(`Saved to ${target.name}`)
  } catch {
    toast('Saving did not work. Try Save as from the Export menu.', undefined, true)
  }
  draw()
}

$('new').onclick = () => replace(blankProject(), NAME, null, null, 'Started a new project')
$('open').onclick = open
$('save').onclick = () => save()

const file = $<HTMLInputElement>('file')
file.onchange = async () => {
  const picked = file.files?.[0]
  if (picked) load(await picked.text(), picked.name, null)
  file.value = ''
}

const nameBox = $<HTMLInputElement>('name')
nameBox.oninput = () => { nameBox.size = Math.max(5, nameBox.value.length) }
nameBox.onchange = () => {
  const next = stem(nameBox.value.trim()).replace(/[\\/:*?"<>|]+/g, '-') || NAME
  if (next !== name) {
    // A renamed project is a new file, so the next save asks where to put it.
    name = next
    handle = null
    saved = null
    files.keepHandle(null)
  }
  nameBox.blur()
  draw()
}
nameBox.onkeydown = e => {
  if (e.key === 'Escape') nameBox.value = name
  if (e.key !== 'Escape' && e.key !== 'Enter') return
  // Without this the key would go on to act on the page, which takes the keyboard next.
  e.preventDefault()
  nameBox.blur()
  if (view.mode === 'write') page.focus()
}

// Toolbar buttons and messages act on the page without taking the keyboard from it.
// Tab still reaches them.
for (const bar of [document.querySelector('.bar')!, $('toast')])
  bar.addEventListener('mousedown', e => {
    if ((e.target as Element).closest('button')) e.preventDefault()
  })

// A project file dropped on the window opens it.
addEventListener('dragover', e => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
})
addEventListener('drop', async e => {
  const item = e.dataTransfer?.items[0], dropped = item?.getAsFile()
  if (!item || !dropped) return
  e.preventDefault()
  const asHandle = files.pickers ? (item as any).getAsFileSystemHandle?.() : null
  const text = await dropped.text(), from = await asHandle
  load(text, dropped.name, from?.kind === 'file' ? from : null)
})

// Export

menu($('exportBtn'), $('exportMenu'))
$('saveAs').hidden = !files.pickers
$('fontNote').textContent = server
  ? 'Publish rebuilds the font files, TTF and WOFF2.'
  : 'Font files, TTF and WOFF2, are built from the project file in the font repository.'

const exports: Record<string, () => void> = {
  new: () => $('new').click(),
  open,
  saveas: () => save(true),
  async png() {
    const picture = page.picture(true)
    // Twice the screen size, within what a canvas can hold.
    const fit = Math.min(1, 16000 / (picture.height * 2))
    try {
      files.download(`${name}-page.png`, await files.rasterize(picture.svg, Math.round(picture.width * 2 * fit), Math.round(picture.height * 2 * fit)), 'image/png')
    } catch {
      toast('The picture could not be made. Export the page as SVG instead.', undefined, true)
    }
  },
  svg: () => files.download(`${name}-page.svg`, page.picture(false).svg, 'image/svg+xml'),
  letter() {
    const g = engine.shape(D, P.S, view.ch)
    files.download(`Glyph-${view.ch.codePointAt(0)}.svg`, svg(engine.markup(g), [-750, -1680, g.advance + 1500, 2800]), 'image/svg+xml')
  },
  revert() {
    checkpoint()
    P = { ...P, S: readProject(base, D).S, ink: base!.ink }
    refresh()
  },
}
$('exportMenu').addEventListener('click', e => {
  const action = (e.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do
  if (!action) return
  // The page has to be laid out before it can be exported.
  if ((action === 'png' || action === 'svg') && view.mode !== 'write') setMode('write')
  exports[action]()
})

// Publishing through the local server

const dialog = $<HTMLDialogElement>('publishDialog'), go = $<HTMLButtonElement>('publishGo'), failure = $('publishError')
$('publish').hidden = !server
$('publish').onclick = () => {
  const ready = keys.every(c => engine.settingsFor(P.S, c).pen === 'Round')
  const sample = base!.text.length > 60 ? base!.text.slice(0, 60) + '…' : base!.text
  $('publishNote').textContent = ready
    ? `Otherwise the sample text stays “${sample}”.`
    : 'Font files can only be built with the Round brush. Switch every letter to Round, then publish.'
  go.disabled = !ready
  failure.hidden = true
  const withText = $<HTMLInputElement>('publishText')
  withText.checked = false
  withText.disabled = !P.text.trim()
  dialog.showModal()
}
go.onclick = async () => {
  const sent: Project = { ...P, text: $<HTMLInputElement>('publishText').checked ? P.text : base!.text }
  go.disabled = true
  go.textContent = 'Publishing…'
  failure.hidden = true
  try {
    const res = await fetch('/publish', { method: 'POST', headers: { 'X-Studio': server!.token, 'Content-Type': 'application/json' }, body: writeProject(sent) })
    const message = await res.text()
    if (!res.ok) throw new Error(message)
    base = JSON.parse(writeProject(sent))
    dialog.close()
    toast(message)
    draw()
  } catch (e) {
    failure.textContent = e instanceof TypeError ? 'The studio server is not answering. Save the project to keep a copy.' : (e as Error).message
    failure.hidden = false
  } finally {
    go.disabled = false
    go.textContent = 'Publish'
  }
}

// Keyboard

document.addEventListener('keydown', e => {
  if (dialog.open) return
  const target = e.target as HTMLElement
  if (e.metaKey || e.ctrlKey) {
    const key = e.key.toLowerCase()
    // The project name is an ordinary text box with its own undo.
    const steps = (key === 'z' || key === 'y') && target !== nameBox
    if (key === 's') save(e.shiftKey)
    else if (key === 'o') open()
    else if (steps && (key === 'y' || e.shiftKey)) redo()
    else if (steps) undo()
    else return
    return e.preventDefault()
  }
  // In Letters, typing a character jumps to it.
  if (view.mode !== 'letters' || e.altKey || e.key.length !== 1 || e.key === ' ' || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
  const key = engine.glyphKey(D, e.key)
  if (!key) return
  pickLetter(key)
  cells.find(b => b.dataset.key === key)!.focus()
})
// Undo from the Edit menu or a shake goes through the same history as the buttons.
$('writer').addEventListener('beforeinput', e => {
  if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return
  e.preventDefault()
  e.inputType === 'historyUndo' ? undo() : redo()
})

// Start

P = start()
showView()
refresh()
if (view.mode === 'write') page.focus()
if (stale)
  toast('This draft began from an older version of the published font.', { label: 'Use published', run: exports.revert })
// Save keeps writing to the file picked before the reload.
if (saved !== null)
  files.lastHandle().then(kept => {
    if (kept && !handle && stem(kept.name) === name) handle = kept
  })
