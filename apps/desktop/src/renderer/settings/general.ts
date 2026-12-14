// Page: General.
import { el, switchButton } from './dom'
import { onSync, update } from './state'

export function buildGeneralPage(): HTMLElement {
  const login = switchButton('Start at login', (on) =>
    update((s) => {
      s.general.launchAtLogin = on
    }),
  )

  onSync((s) => login.set(s.general.launchAtLogin))

  return el(
    'div',
    { class: 'page', id: 'page-general' },
    el('h3', { text: 'General' }),
    el('p', { class: 'sub', text: 'How Voice Control starts.' }),
    el('div', { class: 'toggle' }, el('span', { text: 'Start at login' }), login.root),
    el('p', { class: 'note', text: 'Starts in the tray when you log in. The settings window stays closed.' }),
  )
}
