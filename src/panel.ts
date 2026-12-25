/** The panel beside the stage: the shared style in Write, one letter's own settings in Letters. */
import { PENS, type Pen, type Settings } from './engine'
import type { Paper } from './page'
import { choices, el } from './ui'

type Key = Exclude<keyof Settings, 'pen'>

const FIELDS: Record<Key, [label: string, min: number, max: number, unit: string]> = {
  weight: ['Thickness', 20, 150, ''],
  width: ['Width', 55, 155, '%'],
  height: ['Height', 65, 135, '%'],
  slant: ['Slant', -20, 25, '°'],
  gap: ['Spacing', -45, 160, ''],
  smooth: ['Smoothing', 0, 100, '%'],
  up: ['Tall strokes', 40, 160, '%'],
  down: ['Tail length', 30, 170, '%'],
  uniform: ['Even widths', 0, 100, '%'],
  base: ['Baseline', -130, 130, ''],
}
const MAIN: Key[] = ['weight', 'width', 'height', 'slant', 'gap']
const MORE: Key[] = ['smooth', 'up', 'down', 'uniform', 'base']
/** Settings that the scanned ink ignores. */
const STROKE_ONLY: Key[] = ['weight', 'smooth', 'up', 'down']
const INKS: [string, string][] = [['#202532', 'Blue black'], ['#111111', 'Black'], ['#1f3fbf', 'Blue'], ['#a1281f', 'Red']]
const RESET = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8a4.5 4.5 0 1 0 1.4-3.2M3.2 2.6v2.6h2.6"/></svg>'

export interface PanelModel {
  /** Every letter, or only `ch`. */
  scope: 'all' | 'one'
  ch: string
  /** The values in effect. */
  settings: Settings
  /** What each setting returns to: the starting style in Write, the shared style in Letters. */
  shared: Settings
  /** Drawings of each handwriting sample of the letter. */
  samples: string[]
  sample: number
  canReset: boolean
  ink: string
  size: number
  paper: Paper
  original: boolean
  more: boolean
}

export interface PanelHooks {
  /** A control is about to change the project. */
  touch(): void
  set(key: keyof Settings, value: number | Pen): void
  /** Return one setting to the shared value. */
  clear(key: keyof Settings): void
  sample(index: number): void
  reset(): void
  /** Whether Reset would change anything, asked again after each edit. */
  canReset(): boolean
  ink(value: string): void
  size(value: number): void
  paper(value: Paper): void
  original(on: boolean): void
  more(open: boolean): void
}

interface FieldOptions {
  id: string
  label: string
  min: number
  max: number
  unit: string
  value: number
  disabled?: boolean
  /** Returns to this value when reset. Omit for fields without a reset. */
  shared?: number
  /** Mark the field as the letter's own when it differs. */
  mark?: boolean
  touch(): void
  input(value: number): void
  clear?(): void
}

/** A labelled slider with a number box beside it. */
function field(o: FieldOptions) {
  const range = el('input', { type: 'range', id: 'f-' + o.id, min: o.min, max: o.max, value: o.value, disabled: o.disabled })
  const number = el('input', { type: 'number', min: o.min, max: o.max, value: o.value, disabled: o.disabled, 'aria-label': o.label + ' value' })
  const reset = o.clear && el('button', {
    type: 'button', class: 'reset', html: RESET, onclick: o.clear,
    'aria-label': `Reset ${o.label}`, title: `Back to ${o.shared}${o.unit}`,
  })
  const row = el('div', { class: 'field' }, el('label', { for: 'f-' + o.id }, o.label), reset, el('span', { class: 'num' }, number, o.unit), range)
  const show = (value: number) => {
    range.style.setProperty('--p', ((value - o.min) / (o.max - o.min)) * 100 + '%')
    row.classList.toggle('changed', o.shared !== undefined && value !== o.shared)
    row.classList.toggle('own', !!o.mark && value !== o.shared)
  }
  range.addEventListener('pointerdown', o.touch)
  range.addEventListener('keydown', o.touch)
  range.addEventListener('input', () => {
    number.value = range.value
    show(+range.value)
    o.input(+range.value)
  })
  number.addEventListener('focus', o.touch)
  number.addEventListener('input', () => {
    const value = Math.round(+number.value)
    if (number.value === '' || value < o.min || value > o.max) return
    range.value = String(value)
    show(value)
    o.input(value)
  })
  // Leaving the box with something out of range falls back to the slider's value.
  number.addEventListener('change', () => { number.value = range.value })
  show(o.value)
  return row
}

/** Identifies a control across rebuilds of the panel. */
const name = (c: HTMLElement) =>
  c.id || [c.closest('[role=radiogroup]')?.getAttribute('aria-label'), c.getAttribute('aria-label'), c.dataset.value, c.textContent].join('|')

export function createPanel(root: HTMLElement, hooks: PanelHooks) {
  let resetAll: HTMLButtonElement
  let scan: HTMLInputElement | null = null

  function settings(m: PanelModel, keys: Key[]) {
    return keys.map(key => {
      const [label, min, max, unit] = FIELDS[key]
      return field({
        id: key, label, min, max, unit, value: m.settings[key], shared: m.shared[key], mark: m.scope === 'one',
        disabled: m.settings.pen === 'Scan' && STROKE_ONLY.includes(key),
        touch: hooks.touch, clear: () => hooks.clear(key),
        input(value) {
          hooks.set(key, value)
          resetAll.disabled = !hooks.canReset()
        },
      })
    })
  }

  function style(m: PanelModel) {
    const one = m.scope === 'one'
    const brush = el('div', { class: 'seg fill', role: 'radiogroup', 'aria-label': 'Brush' })
    choices(brush, PENS.map(p => ({ value: p, label: p })), pen => {
      hooks.touch()
      hooks.set('pen', pen)
    })(m.settings.pen)
    const samples = el('div', { class: 'samples', role: 'radiogroup', 'aria-label': 'Handwriting sample' })
    choices(samples, m.samples.map((html, i) => ({ value: String(i), label: `Sample ${i + 1}`, html })), i => hooks.sample(+i))(String(m.sample))
    const more = el('details', { class: 'more', open: m.more, ontoggle: () => hooks.more(more.open) },
      el('summary', {}, 'More controls'), ...settings(m, MORE))
    resetAll = el('button', { type: 'button', class: 'btn small', disabled: !m.canReset, onclick: hooks.reset }, one ? 'Reset letter' : 'Reset style')
    return el('section', {},
      el('header', {}, el('h2', {}, one ? `Letter ${m.ch}` : 'Style'), resetAll),
      el('p', { class: 'hint' }, one ? 'Changes here apply to this letter only.' : 'Changes here apply to every letter.'),
      one && m.samples.length > 1 && el('div', { class: 'group' }, el('span', { class: 'label' }, 'Handwriting sample'), samples),
      el('div', { class: 'group' + (one && m.settings.pen !== m.shared.pen ? ' own' : '') },
        el('span', { class: 'label' }, 'Brush',
          one && m.settings.pen !== m.shared.pen && el('button', {
            type: 'button', class: 'reset', html: RESET, onclick: () => hooks.clear('pen'),
            'aria-label': 'Reset Brush', title: `Back to ${m.shared.pen}`,
          })),
        brush,
        m.settings.pen !== 'Round' && el('p', { class: 'hint' }, `${m.settings.pen} shows on the page and in pictures. Font files need Round.`)),
      ...settings(m, MAIN),
      more)
  }

  function page(m: PanelModel) {
    const inks = el('div', { class: 'inks', role: 'radiogroup', 'aria-label': 'Ink' })
    const custom = el('input', {
      type: 'color', value: m.ink, 'aria-label': 'Custom ink colour', title: 'Custom colour',
      onpointerdown: hooks.touch, onkeydown: hooks.touch,
      oninput: () => {
        hooks.ink(custom.value)
        showInk(custom.value)
      },
    })
    const markInk = choices(inks, INKS.map(([value, label]) => ({ value, label, html: `<i style="background:${value}"></i>` })), value => {
      hooks.touch()
      hooks.ink(value)
      showInk(value)
    })
    const showInk = (value: string) => {
      markInk(value)
      custom.value = value
      custom.classList.toggle('on', !INKS.some(([preset]) => preset === value))
    }
    showInk(m.ink)
    inks.append(custom)
    const paper = el('div', { class: 'seg fill', role: 'radiogroup', 'aria-label': 'Paper' })
    const markPaper = choices<Paper>(paper, [{ value: 'plain', label: 'Plain' }, { value: 'lined', label: 'Lined' }, { value: 'guides', label: 'Guides' }], value => {
      hooks.paper(value)
      markPaper(value)
    })
    markPaper(m.paper)
    const original = (scan = el('input', { type: 'checkbox', role: 'switch', checked: m.original, onchange: () => hooks.original(original.checked) }))
    return el('section', {},
      el('header', {}, el('h2', {}, 'Page')),
      field({ id: 'size', label: 'Text size', min: 20, max: 96, unit: '', value: m.size, touch() {}, input: hooks.size }),
      el('div', { class: 'group' }, el('span', { class: 'label' }, 'Ink'), inks),
      el('div', { class: 'group' }, el('span', { class: 'label' }, 'Paper'), paper),
      el('label', { class: 'switch' }, 'Show the original scan', original))
  }

  return {
    /** Moves the scan switch without rebuilding the panel, which would interrupt a slider being dragged. */
    showOriginal(on: boolean) {
      if (scan) scan.checked = on
    },

    render(m: PanelModel) {
      scan = null
      // Rebuilding the panel must not strand keyboard focus, so put it back on the same control.
      const active = root.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
      const wanted = active && [name(active), active.closest('.field')?.querySelector('input')?.id]
      root.replaceChildren(style(m), ...(m.scope === 'all' ? [page(m)] : []))
      if (!wanted) return
      const controls = [...root.querySelectorAll<HTMLElement>('button, input, summary')]
      const again = controls.find(c => name(c) === wanted[0] && !(c as HTMLButtonElement).disabled) ?? controls.find(c => c.id && c.id === wanted[1])
      again?.focus()
    },
  }
}
