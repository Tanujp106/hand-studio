/** Small DOM helpers shared by the views. */
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

type Attrs = Record<string, string | number | boolean | null | undefined | ((e: any) => void)>
type Child = Node | string | null | false | undefined

/** Creates an element. Function attributes are listeners (`onclick`), `html` sets markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue
    if (typeof value === 'function') node.addEventListener(key.slice(2), value)
    else if (key === 'html') node.innerHTML = String(value)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  node.append(...children.filter((c): c is Node | string => c != null && c !== false))
  return node
}

export interface Choice<T> {
  value: T
  label: string
  /** Markup shown instead of the label, which then names the button for assistive technology. */
  html?: string
}

/**
 * Fills `root` with one button per choice, as a radio group or tab list with
 * arrow-key movement. Returns a function that marks the chosen value.
 */
export function choices<T extends string>(root: HTMLElement, items: Choice<T>[], pick: (value: T) => void, role: 'radio' | 'tab' = 'radio') {
  const state = role === 'tab' ? 'aria-selected' : 'aria-checked'
  const buttons = items.map(item =>
    el('button', {
      type: 'button', role, 'data-value': item.value, html: item.html, 'aria-label': item.html ? item.label : null,
      onclick: () => pick(item.value),
    }, item.html ? null : item.label))
  root.replaceChildren(...buttons)
  root.onkeydown = e => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (!step || at < 0) return
    e.preventDefault()
    const next = buttons[(at + step + buttons.length) % buttons.length]
    next.focus()
    next.click()
  }
  return (value: T) => {
    for (const b of buttons) {
      const on = b.dataset.value === value
      b.setAttribute(state, String(on))
      b.tabIndex = on ? 0 : -1
    }
  }
}

let hideToast = 0

/** Shows a short message at the bottom of the window, with an optional action such as Undo. */
export function toast(message: string, action?: { label: string; run: () => void }, error = false) {
  const box = $('toast')
  const wait = () => { hideToast = window.setTimeout(() => { box.hidden = true }, action ? 9000 : 4000) }
  clearTimeout(hideToast)
  box.className = error ? 'toast error' : 'toast'
  box.replaceChildren(el('span', {}, message))
  if (action) box.append(el('button', { type: 'button', onclick: () => { box.hidden = true; action.run() } }, action.label))
  box.hidden = false
  box.onpointerenter = () => clearTimeout(hideToast)
  box.onpointerleave = wait
  wait()
}

/** Places a popover menu under its button and adds arrow-key movement between items. */
export function menu(button: HTMLElement, pop: HTMLElement) {
  const items = () => [...pop.querySelectorAll<HTMLElement>('button')].filter(b => b.offsetParent !== null)
  pop.addEventListener('toggle', e => {
    const open = (e as ToggleEvent).newState === 'open'
    button.setAttribute('aria-expanded', String(open))
    if (!open) return
    const r = button.getBoundingClientRect()
    pop.style.top = r.bottom + 6 + 'px'
    pop.style.right = Math.max(8, innerWidth - r.right) + 'px'
    items()[0]?.focus()
  })
  pop.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = items(), at = all.indexOf(document.activeElement as HTMLElement)
    all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  })
  pop.addEventListener('click', e => {
    if ((e.target as Element).closest('button')) pop.hidePopover()
  })
}
