// Lane C: Wayland key sender via Mutter's RemoteDesktop D-Bus API (port of
// spikes/selection-insert/mutter_input.py). No portal dialog, no uinput.
import * as dbusNative from '@homebridge/dbus-native'

const BUS = 'org.gnome.Mutter.RemoteDesktop'
const RD_PATH = '/org/gnome/Mutter/RemoteDesktop'
const CALL_TIMEOUT_MS = 5000

// The package types only declare systemBus(); sessionBus() exists at runtime.
interface Bus {
  invoke(msg: Record<string, unknown>, cb: (err: { name?: string; message?: unknown } | undefined, value: unknown) => void): void
  connection: { end(): void }
}
const sessionBus = (dbusNative as unknown as { sessionBus(): Bus }).sessionBus

const NAMED: Record<string, number> = {
  ctrl: 0xffe3,
  control: 0xffe3,
  shift: 0xffe1,
  alt: 0xffe9,
  super: 0xffeb,
  return: 0xff0d,
  enter: 0xff0d,
  tab: 0xff09,
  escape: 0xff1b,
  esc: 0xff1b,
  backspace: 0xff08,
  home: 0xff50,
  end: 0xff57,
  insert: 0xff63,
  delete: 0xffff,
  space: 0x20,
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function keysymForName(name: string): number {
  const n = name.toLowerCase()
  const named = NAMED[n]
  if (named !== undefined) return named
  const cp = [...name][0]?.codePointAt(0)
  if (cp !== undefined && [...name].length === 1) {
    const lower = [...name.toLowerCase()][0]?.codePointAt(0) ?? cp
    if ((lower >= 0x20 && lower <= 0x7e) || (lower >= 0xa0 && lower <= 0xff)) return lower
    return 0x01000000 | lower
  }
  throw new Error(`Mutter RemoteDesktop: unknown key: ${name}`)
}

function call(
  bus: Bus,
  path: string,
  iface: string,
  member: string,
  signature?: string,
  body?: unknown[],
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Mutter RemoteDesktop: ${member} failed: timeout after ${CALL_TIMEOUT_MS} ms`)),
      CALL_TIMEOUT_MS,
    )
    const msg: Record<string, unknown> = { destination: BUS, path, interface: iface, member }
    if (signature) {
      msg['signature'] = signature
      msg['body'] = body
    }
    try {
      bus.invoke(msg, (err, value) => {
        clearTimeout(timer)
        if (err) {
          reject(new Error(`Mutter RemoteDesktop: ${member} failed: ${err.name ?? ''} ${String(err.message ?? '')}`.trim()))
        } else {
          resolve(value)
        }
      })
    } catch (e) {
      clearTimeout(timer)
      reject(new Error(`Mutter RemoteDesktop: ${member} failed: ${e instanceof Error ? e.message : String(e)}`))
    }
  })
}

/** Press `keys` in order, release in reverse, e.g. ['shift', 'insert']. */
export async function sendChord(keys: string[]): Promise<void> {
  const syms = keys.map(keysymForName)
  let bus: Bus
  try {
    bus = sessionBus()
  } catch (e) {
    throw new Error(`Mutter RemoteDesktop: session bus failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  // A dropped connection emits 'error'; without a listener it would crash main.
  ;(bus.connection as unknown as { on(ev: string, cb: () => void): void }).on('error', () => {})
  const SESSION = `${BUS}.Session`
  let sessionPath: string | undefined
  let started = false
  try {
    const created = await call(bus, RD_PATH, BUS, 'CreateSession')
    sessionPath = String(created)
    await call(bus, sessionPath, SESSION, 'Start')
    started = true
    await sleep(150)
    for (const s of syms) {
      await call(bus, sessionPath, SESSION, 'NotifyKeyboardKeysym', 'ub', [s, true])
      await sleep(30)
    }
    for (const s of [...syms].reverse()) {
      await call(bus, sessionPath, SESSION, 'NotifyKeyboardKeysym', 'ub', [s, false])
      await sleep(30)
    }
  } finally {
    if (sessionPath && started) {
      try {
        await call(bus, sessionPath, SESSION, 'Stop')
      } catch {
        // best effort
      }
    }
    try {
      bus.connection.end()
    } catch {
      // already closed
    }
  }
}
