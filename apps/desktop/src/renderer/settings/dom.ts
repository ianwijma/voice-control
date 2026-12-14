// Small DOM helpers for the settings window (plain DOM, no framework).

type Attr = string | number | boolean | null | undefined
type Kid = Node | string | null | undefined

/** Create an element. `class` and `text` are shortcuts; false/null/undefined attrs are skipped. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, Attr> = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') node.className = String(v)
    else if (k === 'text') node.textContent = String(v)
    else node.setAttribute(k, v === true ? '' : String(v))
  }
  for (const kid of kids) if (kid !== null && kid !== undefined) node.append(kid)
  return node
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const ICONS = {
  chev: { box: '0 0 16 16', d: 'M6 3l5 5-5 5', width: 1.8 },
  tick: { box: '0 0 16 16', d: 'M3 8.5l3.2 3.2L13 4.8', width: 2 },
  arrow: { box: '0 0 28 14', d: 'M1 7h25M20 1.5L26 7l-6 5.5', width: 1.6 },
} as const

export function icon(name: keyof typeof ICONS, cls = ''): SVGSVGElement {
  const def = ICONS[name]
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', def.box)
  svg.setAttribute('aria-hidden', 'true')
  if (cls) svg.setAttribute('class', cls)
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', def.d)
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', String(def.width))
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

/** Wraps a `.select` with the design's chevron (an inline SVG: the CSP blocks data: images). */
export function selectBox(select: HTMLSelectElement, cls = ''): HTMLElement {
  return el('span', { class: `selbox ${cls}`.trim() }, select, icon('chev'))
}

export function label(text: string): HTMLElement {
  return el('div', { class: 'label', text })
}

export function note(text: string): HTMLElement {
  return el('p', { class: 'note', text })
}

export function errMsg(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  // Electron prefixes invoke errors: "Error invoking remote method 'x': Error: msg".
  return raw.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '')
}

export interface RadioOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
  /** Small text after the label (e.g. "coming later"). */
  hint?: string
}

export interface RadioGroup<T extends string> {
  root: HTMLElement
  set(value: T): void
}

export function radioGroup<T extends string>(
  name: string,
  options: RadioOption<T>[],
  onChange: (value: T) => void,
): RadioGroup<T> {
  const root = el('div', { class: 'radios', role: 'radiogroup' })
  const inputs = new Map<T, HTMLInputElement>()
  for (const opt of options) {
    const input = el('input', { type: 'radio', name, value: opt.value, disabled: opt.disabled })
    input.addEventListener('change', () => {
      if (input.checked) onChange(opt.value)
    })
    inputs.set(opt.value, input)
    const label = el(
      'label',
      { class: opt.disabled ? 'radio is-disabled' : 'radio' },
      input,
      el('i'),
      opt.label,
      opt.hint ? el('small', { class: 'radio-hint', text: opt.hint }) : null,
    )
    root.append(label)
  }
  return {
    root,
    set(value) {
      for (const [v, input] of inputs) input.checked = v === value
    },
  }
}

export interface Switch {
  root: HTMLButtonElement
  set(checked: boolean, disabled?: boolean): void
}

export function switchButton(label: string, onToggle: (checked: boolean) => void): Switch {
  const root = el('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': label })
  root.addEventListener('click', () => onToggle(root.getAttribute('aria-checked') !== 'true'))
  return {
    root,
    set(checked, disabled = false) {
      root.setAttribute('aria-checked', String(checked))
      root.disabled = disabled
    },
  }
}

/** Scroll to a block, reveal it if it is a collapsed keys box, and flash it. */
export function gotoBlock(id: string): void {
  const target = document.getElementById(id)
  if (!target) return
  if (target.hasAttribute('data-keys')) target.hidden = false
  target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  target.classList.remove('flash')
  void target.offsetWidth
  target.classList.add('flash')
}
