// Lane C: GNOME custom shortcuts through the `dconf` CLI (port of
// spikes/overlay-shortcut/gnome-keys.js). Only touches own entries
// `<LIST>/voice-control-<id>/`; the user's entries are never removed or reordered.
// All operations run through one promise queue (read-modify-write on the list).
import { execFile } from 'node:child_process'
import type { Accelerator } from '../../shared/contracts'

const LIST = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings'
const NAME = 'voice-control-'
const PREFIX = `${LIST}/${NAME}`

function dconf(...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('dconf', args, { encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) reject(new Error(`dconf ${args.join(' ')} failed: ${String(stderr || err.message).trim()}`))
      else resolve(stdout.trim())
    })
  })
}

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

let queue: Promise<unknown> = Promise.resolve()
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

async function readList(): Promise<string[]> {
  const out = await dconf('read', LIST)
  return [...out.matchAll(/'([^']*)'/g)].map((m) => m[1] as string)
}

// An empty list is reset instead of written: the schema default is [], so nothing of
// the user's is lost, and an unset key stays unset.
async function writeList(list: string[]): Promise<void> {
  if (list.length === 0) await dconf('reset', LIST)
  else await dconf('write', LIST, `[${list.map(q).join(', ')}]`)
}

async function addEntryNow(id: string, name: string, command: string, binding: string): Promise<void> {
  const p = `${PREFIX}${id}/`
  await dconf('write', `${p}name`, q(name))
  await dconf('write', `${p}command`, q(command))
  await dconf('write', `${p}binding`, q(binding))
  const list = await readList()
  if (!list.includes(p)) await writeList([...list, p])
}

async function removeEntryNow(id: string): Promise<void> {
  const p = `${PREFIX}${id}/`
  const list = await readList()
  if (list.includes(p)) await writeList(list.filter((x) => x !== p))
  await dconf('reset', '-f', p)
}

export const addEntry = (id: string, name: string, command: string, binding: string) =>
  serialized(() => addEntryNow(id, name, command, binding))

export const removeEntry = (id: string) => serialized(() => removeEntryNow(id))

export const setBinding = (id: string, binding: string) =>
  serialized(() => dconf('write', `${PREFIX}${id}/binding`, q(binding)).then(() => {}))

export const removeAllOwn = () =>
  serialized(async () => {
    const fromList = (await readList()).filter((x) => x.startsWith(PREFIX)).map((x) => x.slice(PREFIX.length, -1))
    const dirs = await dconf('list', `${LIST}/`)
    const fromDirs = dirs
      .split('\n')
      .filter((x) => x.startsWith(NAME))
      .map((x) => x.slice(NAME.length, -1))
    for (const id of new Set([...fromList, ...fromDirs])) await removeEntryNow(id)
  })

const MODIFIERS: Record<string, string> = {
  ctrl: '<Control>',
  control: '<Control>',
  commandorcontrol: '<Control>',
  cmdorctrl: '<Control>',
  alt: '<Alt>',
  option: '<Alt>',
  shift: '<Shift>',
  super: '<Super>',
  meta: '<Super>',
  cmd: '<Super>',
  command: '<Super>',
}

const KEYS: Record<string, string> = {
  esc: 'Escape',
  escape: 'Escape',
  space: 'space',
  enter: 'Return',
  return: 'Return',
  tab: 'Tab',
  backspace: 'BackSpace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'Page_Up',
  pagedown: 'Page_Down',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  plus: 'plus',
  // punctuation (GTK keysym names; the raw character is not a valid keysym name)
  '-': 'minus',
  '=': 'equal',
  ',': 'comma',
  '.': 'period',
  '/': 'slash',
  ';': 'semicolon',
  "'": 'apostrophe',
  '[': 'bracketleft',
  ']': 'bracketright',
  '\\': 'backslash',
  '`': 'grave',
  '!': 'exclam',
  '@': 'at',
  '#': 'numbersign',
  $: 'dollar',
  '%': 'percent',
  '^': 'asciicircum',
  '&': 'ampersand',
  '*': 'asterisk',
  '(': 'parenleft',
  ')': 'parenright',
  _: 'underscore',
  ':': 'colon',
  '<': 'less',
  '>': 'greater',
  '?': 'question',
  '"': 'quotedbl',
  '{': 'braceleft',
  '}': 'braceright',
  '|': 'bar',
  '~': 'asciitilde',
  // Electron numpad names
  numadd: 'KP_Add',
  numsub: 'KP_Subtract',
  nummult: 'KP_Multiply',
  numdiv: 'KP_Divide',
  numdec: 'KP_Decimal',
}

/** Electron accelerator -> GTK accelerator, e.g. 'Ctrl+Alt+Shift+F9' -> '<Control><Alt><Shift>F9'. */
export function toGnomeAccel(accel: Accelerator): string {
  const parts = accel.split('+').map((p) => p.trim())
  // 'Ctrl++' means Ctrl and the plus key
  if (accel.endsWith('++')) {
    parts.splice(parts.length - 2, 2, 'Plus')
  }
  const key = parts.pop()
  if (!key) throw new Error(`Invalid accelerator: ${accel}`)
  let out = ''
  for (const m of parts) {
    const mod = MODIFIERS[m.toLowerCase()]
    if (!mod) throw new Error(`Unknown modifier "${m}" in accelerator: ${accel}`)
    out += mod
  }
  const lower = key.toLowerCase()
  if (KEYS[lower]) return out + KEYS[lower]
  if (/^f([1-9]|1\d|2[0-4])$/i.test(key)) return out + key.toUpperCase()
  if (/^[a-z]$/i.test(key)) return out + lower
  if (/^[0-9]$/.test(key)) return out + key
  if (/^num[0-9]$/i.test(key)) return `${out}KP_${key.slice(3)}`
  throw new Error(`Unknown key "${key}" in accelerator: ${accel}`)
}
