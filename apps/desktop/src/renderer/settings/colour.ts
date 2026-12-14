// Overlay accent colour (as in the design): swatch, preset select with "Custom", Pick button.
import type { Accent } from '../../shared/contracts'
import { el, selectBox } from './dom'
import { onBeforeFlush } from './state'

export type Preset = readonly [name: string, hex: string]

export const STT_PRESETS: Preset[] = [
  ['Blue (default)', '#5ea8ff'],
  ['Teal', '#3fd6c4'],
  ['Violet', '#a78bfa'],
  ['Green', '#56d79a'],
  ['Pink', '#ff7ab8'],
]
export const TTS_PRESETS: Preset[] = [
  ['Amber (default)', '#ffb340'],
  ['Orange', '#ff8a4c'],
  ['Red', '#ff6b6b'],
  ['Lime', '#b7e04a'],
  ['Cyan', '#4fd1e8'],
]

export interface ColourPicker {
  root: HTMLElement
  set(accent: Accent): void
}

export function createColour(label: string, presets: Preset[], onChange: (accent: Accent) => void): ColourPicker {
  const swatch = el('div', { class: 'swatch', role: 'img', 'aria-label': 'Current colour' })
  const select = el('select', { class: 'select', 'aria-label': label })
  for (const [name, hex] of presets) select.append(el('option', { value: hex, text: name }))
  select.append(el('option', { value: 'custom', text: 'Custom' }))
  const pickBtn = el('button', { class: 'btn', type: 'button', text: 'Pick' })
  const native = el('input', { type: 'color', tabindex: -1, 'aria-hidden': 'true' })
  const root = el('div', { class: 'colour' }, swatch, selectBox(select), pickBtn, native)

  select.addEventListener('change', () => {
    if (select.value === 'custom') native.click()
    else onChange(select.value)
  })
  pickBtn.addEventListener('click', () => native.click())
  // Dragging: the swatch follows at once, the pill (it reads saved settings) follows with
  // at most one save per 150 ms. Releasing the picker saves the final colour right away.
  let pending: number | undefined
  native.addEventListener('input', () => {
    swatch.style.setProperty('--c', native.value)
    if (pending !== undefined) return
    pending = window.setTimeout(() => {
      pending = undefined
      onChange(native.value)
    }, 150)
  })
  onBeforeFlush(() => {
    if (pending === undefined) return
    window.clearTimeout(pending)
    pending = undefined
    onChange(native.value)
  })
  native.addEventListener('change', () => {
    window.clearTimeout(pending)
    pending = undefined
    onChange(native.value)
  })

  return {
    root,
    set(accent) {
      swatch.style.setProperty('--c', accent)
      if (/^#[0-9a-f]{6}$/i.test(accent)) native.value = accent.toLowerCase()
      const hit = presets.find(([, hex]) => hex.toLowerCase() === accent.toLowerCase())
      select.value = hit ? hit[1] : 'custom'
    },
  }
}
