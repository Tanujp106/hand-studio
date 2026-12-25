/** Project state: defaults, validation, undo history and the saved draft. */
import { PENS, type FontState, type GlyphData, type Pen, type Point, type Settings } from './engine'

export interface Project {
  S: FontState
  text: string
  ink: string
}

/** The approved Tanmark baseline. */
export const APPROVED: Settings = {
  pen: 'Round', weight: 70, smooth: 100, uniform: 40, width: 81, height: 96,
  up: 107, down: 51, slant: 2, base: -11, gap: -19,
}
export const TEXT = 'little things, made by hand.'
export const INK = '#202532'
/** Default project name, matching the project file in the font repository. */
export const NAME = 'Tanuj-Hand'

export const freshState = (): FontState => ({ global: { ...APPROVED }, letters: {}, points: {}, alts: {} })
export const freshProject = (): Project => ({ S: freshState(), text: TEXT, ink: INK })

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const fail = (what: string): never => { throw new Error('Invalid project: ' + what) }

function readSettings(v: unknown): Partial<Settings> {
  if (!isObject(v)) return fail('settings')
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(APPROVED)) {
    if (!Object.hasOwn(v, key)) continue
    const ok = key === 'pen' ? PENS.includes(v.pen as Pen) : Number.isFinite(v[key])
    if (!ok) fail(key)
    out[key] = v[key]
  }
  return out as Partial<Settings>
}

const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)

/** Validates the saved `S` object against the available glyphs. Throws rather than dropping edits. */
export function readState(v: unknown, data: GlyphData): FontState {
  if (!isObject(v) || !isObject(v.global) || !isObject(v.letters) || !isObject(v.points) || !isObject(v.alts))
    return fail('missing sections')
  const S = freshState()
  Object.assign(S.global, readSettings(v.global))
  for (const [c, s] of Object.entries(v.letters)) {
    if (!Object.hasOwn(data, c)) fail('unknown character ' + c)
    S.letters[c] = readSettings(s)
  }
  for (const [c, n] of Object.entries(v.alts)) {
    if (!Object.hasOwn(data, c) || !Number.isInteger(n) || !data[c][n as number]) fail('sample for ' + c)
    S.alts[c] = n as number
  }
  for (const [key, lines] of Object.entries(v.points)) {
    const c = Array.from(key)[0]
    if (!Object.hasOwn(data, c) || !data[c][Number(key.slice(c.length))]) fail('points for ' + key)
    if (!Array.isArray(lines) || !lines.every(l => Array.isArray(l) && l.length && l.every(isPoint))) fail('points for ' + key)
    S.points[key] = lines as Point[][]
  }
  return S
}

/** Reads a parsed version 1 project file. */
export function readProject(v: unknown, data: GlyphData): Project {
  if (!isObject(v) || v.studio !== 1) return fail('unsupported version')
  return {
    S: readState(v.S, data),
    text: typeof v.text === 'string' ? v.text : TEXT,
    ink: typeof v.ink === 'string' && /^#[0-9a-f]{6}$/i.test(v.ink) ? v.ink : INK,
  }
}

export const writeProject = ({ S, text, ink }: Project) => JSON.stringify({ studio: 1, S, text, ink })

/**
 * Undo and redo over serialized snapshots. Call `checkpoint` before a possible
 * edit; checkpoints that turn out to have no edit after them are skipped.
 */
export class History {
  private past: string[] = []
  private future: string[] = []
  private tip = ''
  constructor(private limit = 200) {}

  checkpoint(now: string) {
    if (this.past.at(-1) === now) return
    this.past.push(now)
    if (this.past.length > this.limit) this.past.shift()
  }
  canUndo(now: string) { return this.past.some(p => p !== now) }
  /** Redo is only valid until the undone state is edited again. */
  canRedo(now: string) { return this.future.length > 0 && now === this.tip }

  undo(now: string): string | null {
    if (!this.canUndo(now)) return null
    if (now !== this.tip) this.future = []
    let prev = this.past.pop()!
    while (prev === now) prev = this.past.pop()!
    this.future.push(now)
    return (this.tip = prev)
  }
  redo(now: string): string | null {
    if (!this.canRedo(now)) return null
    this.checkpoint(now)
    return (this.tip = this.future.pop()!)
  }
}

export interface Draft {
  project: Project
  /** The font repository project this draft started from, or null when standalone. */
  base: string | null
  /** The project as last written to a file, or null if it never was. */
  saved: string | null
  name: string | null
}
const KEY = 'handStudio2', OLD_KEY = 'handStudio1'
const text = (v: unknown) => (typeof v === 'string' ? v : null)

export function loadDraft(store: Pick<Storage, 'getItem'>, data: GlyphData): Draft | null {
  try {
    const raw = store.getItem(KEY)
    if (raw) {
      const { project, base, saved, name } = JSON.parse(raw)
      return { project: readProject(project, data), base: text(base), saved: text(saved), name: text(name) }
    }
    // The December 23 prototype stored only `S`.
    const old = store.getItem(OLD_KEY)
    if (old) return { project: { ...freshProject(), S: readState(JSON.parse(old), data) }, base: null, saved: null, name: null }
  } catch { /* Unreadable drafts fall back to the default project. */ }
  return null
}

export function saveDraft(store: Pick<Storage, 'setItem'>, draft: Draft) {
  store.setItem(KEY, JSON.stringify({ ...draft, project: JSON.parse(writeProject(draft.project)) }))
}
