// Page: Text clean-up.
import { el, errMsg, icon, label, switchButton } from './dom'
import { flush, onSync, update } from './state'

const PROMPT_PLACEHOLDER =
  'You clean up dictated text. Keep my wording and tone.\nUse British spelling. Never add new content.'

function toggleRow(text: string, sw: HTMLElement, indent: boolean): HTMLElement {
  return el('div', { class: indent ? 'toggle indent' : 'toggle' }, el('span', { text }), sw)
}

export function buildCleanupPage(): HTMLElement {
  const master = switchButton('Clean up dictated text', (on) =>
    update((s) => {
      s.cleanup.enabled = on
    }),
  )
  const fillers = switchButton('Remove filler words', (on) =>
    update((s) => {
      s.cleanup.fillers = on
    }),
  )
  const backtrack = switchButton('Fix backtracking', (on) =>
    update((s) => {
      s.cleanup.backtrack = on
    }),
  )

  const prompt = el('textarea', {
    class: 'field',
    id: 'cl-prompt',
    rows: 4,
    placeholder: PROMPT_PLACEHOLDER,
    'aria-label': 'Custom system prompt',
  })
  prompt.addEventListener('input', () =>
    update((s) => {
      s.cleanup.prompt = prompt.value
    }, 'debounced'),
  )
  prompt.addEventListener('blur', () => void flush())

  const raw = el('textarea', {
    class: 'field',
    id: 'cl-raw',
    rows: 3,
    'aria-label': 'Raw text',
  })
  raw.value = 'um send it, no wait, Friday'
  const out = el('div', { class: 'boxout', id: 'cl-out', 'aria-live': 'polite' })
  const run = el('button', { class: 'btn go', id: 'cl-run', type: 'button', text: 'Run test' })

  run.addEventListener('click', () => {
    void (async () => {
      const text = raw.value
      if (text.trim() === '') {
        out.className = 'boxout err'
        out.textContent = 'Type some raw text first.'
        return
      }
      run.disabled = true
      run.textContent = 'Running...'
      out.className = 'boxout busy'
      out.textContent = text
      try {
        await flush() // "Run test" uses the saved settings
        const result = await window.vc.invoke('cleanup:test', { text })
        out.className = 'boxout'
        out.textContent = result
      } catch (e) {
        out.className = 'boxout err'
        out.textContent = `Test failed: ${errMsg(e)}`
      } finally {
        run.disabled = false
        run.textContent = 'Run test'
      }
    })()
  })

  onSync((s) => {
    master.set(s.cleanup.enabled)
    fillers.set(s.cleanup.fillers, !s.cleanup.enabled)
    backtrack.set(s.cleanup.backtrack, !s.cleanup.enabled)
    if (document.activeElement !== prompt) prompt.value = s.cleanup.prompt
  })

  return el(
    'div',
    { class: 'page', id: 'page-cleanup' },
    el('h3', { text: 'Text clean-up (speech-to-text)' }),
    el('p', { class: 'sub', text: 'An AI pass over the raw transcript before it is inserted.' }),
    toggleRow('Clean up dictated text', master.root, false),
    toggleRow('Remove filler words (um, uh)', fillers.root, true),
    toggleRow('Fix backtracking / self-corrections', backtrack.root, true),
    label('Custom system prompt'),
    prompt,
    el('p', { class: 'note', text: 'Added to the built-in rules above. Leave empty to use only the built-in rules.' }),
    label('Test'),
    el(
      'div',
      { class: 'pair' },
      el('div', { class: 'col' }, label('Raw text'), raw),
      icon('arrow', 'arrow'),
      el('div', { class: 'col' }, label('Cleaned text'), out),
    ),
    el(
      'div',
      { class: 'row spaced' },
      run,
      el('span', { class: 'note inline', text: 'Uses the AI model chosen in the AI model tab.' }),
    ),
  )
}
