// V6: hold-to-talk on Wayland through the xdg-desktop-portal GlobalShortcuts portal
// (Activated on key down, Deactivated on key up; observed working on GNOME 50).
// Node D-Bus in main (decision 28), same library as mutter.ts. Needs a
// ~/.local/share/applications/<app id>.desktop and a one-time GNOME consent click.
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as dbusNative from '@homebridge/dbus-native'
import type { Accelerator } from '../../shared/contracts'
import { toGnomeAccel } from './gnome-keys'
import type { HoldShortcut } from './hold'

const P_NAME = 'org.freedesktop.portal.Desktop'
const P_PATH = '/org/freedesktop/portal/desktop'
const GS = 'org.freedesktop.portal.GlobalShortcuts'
const REQUEST = 'org.freedesktop.portal.Request'
const SESSION = 'org.freedesktop.portal.Session'
const REGISTRY = 'org.freedesktop.host.portal.Registry'
const CALL_TIMEOUT_MS = 5000
const CONSENT_LOG_MS = 2000
const DEFAULT_APP_ID = 'com.voicecontrol.VoiceControl'

interface DbusError {
  name?: string
  message?: unknown
}
interface Bus {
  invoke(msg: Record<string, unknown>, cb: (err: DbusError | undefined, value: unknown) => void): void
  addMatch(match: string, cb: (err: DbusError | undefined) => void): void
  connection: {
    end(): void
    on(ev: 'message', cb: (msg: SignalMsg) => void): void
    on(ev: 'error' | 'end' | 'close', cb: () => void): void
  }
}
interface SignalMsg {
  type?: number
  path?: string
  interface?: string
  member?: string
  body?: unknown[]
}
const SIGNAL = 4

// The package types only declare systemBus(); sessionBus() exists at runtime.
const sessionBus = (dbusNative as unknown as { sessionBus(): Bus }).sessionBus

const MODS: Record<string, string> = { Control: 'CTRL', Alt: 'ALT', Shift: 'SHIFT', Super: 'LOGO' }

/** Electron accelerator -> XDG shortcuts trigger, e.g. 'Ctrl+Shift+A' -> 'CTRL+SHIFT+a'. */
export function toPortalTrigger(accel: Accelerator): string {
  const gtk = toGnomeAccel(accel) // '<Control><Shift>a'
  const m = /^((?:<[A-Za-z]+>)*)(.+)$/.exec(gtk)
  if (!m) throw new Error(`Invalid accelerator: ${accel}`)
  const mods = [...(m[1] ?? '').matchAll(/<([A-Za-z]+)>/g)].map((x) => MODS[x[1] as string] ?? '')
  if (mods.includes('')) throw new Error(`Unsupported modifier in accelerator: ${accel}`)
  return [...mods, m[2]].join('+')
}

class SupersededError extends Error {
  constructor() {
    super('hold: bind superseded')
  }
}

function fmtErr(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object') {
    const d = e as DbusError
    return `${d.name ?? ''} ${String(d.message ?? '')}`.trim()
  }
  return String(e)
}

// dbus-native marshals a variant as [signature, value] (reads come back as [[type tree], [value]]).
const variantS = (v: string) => ['s', v]

/** a{sv} reply -> map of plain values (variant payload unwrapped). */
function dict(v: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!Array.isArray(v)) return out
  for (const e of v) {
    if (Array.isArray(e) && typeof e[0] === 'string') {
      const variant = e[1]
      out[e[0]] = Array.isArray(variant) && Array.isArray(variant[1]) ? variant[1][0] : variant
    }
  }
  return out
}

export function createPortalHold(log: (msg: string) => void): HoldShortcut {
  const appId = process.env['VC_PORTAL_APP_ID'] || DEFAULT_APP_ID
  let bus: Bus | undefined
  let busReady: Promise<void> | undefined
  let uniqueSegment = ''
  let tokenN = 0
  const waiters = new Map<string, (code: number, results: Record<string, unknown>) => void>()

  let gen = 0 // bumped by every register/teardown; stale async work checks it
  let session: string | undefined
  let shortcutId = ''
  let pendingRequest: string | undefined
  let held = false
  let paused = false
  type Want = { accel: Accelerator; onDown: () => void; onUp: () => void; onLost?: (() => void) | undefined; lost?: boolean }
  let want: Want | undefined
  let bound = false // a bind completed and has not been released or lost since

  /** Tell the caller its registration was lost, at most once per registration. */
  function fireLost(w: Want | undefined): void {
    if (!w || w.lost) return
    w.lost = true
    w.onLost?.()
  }

  /** The binding went away without the caller asking. */
  function notifyLost(): void {
    if (!bound) return
    bound = false
    fireLost(want)
  }

  function releaseHeld(): void {
    if (!held) return
    held = false
    want?.onUp()
  }

  function onMessage(msg: SignalMsg): void {
    if (msg.type !== SIGNAL) return
    const body = msg.body ?? []
    if (msg.interface === REQUEST && msg.member === 'Response' && msg.path) {
      const w = waiters.get(msg.path)
      if (w) {
        waiters.delete(msg.path)
        w(Number(body[0]), dict(body[1]))
      }
    } else if (msg.interface === GS && (msg.member === 'Activated' || msg.member === 'Deactivated')) {
      if (!session || body[0] !== session || body[1] !== shortcutId) return
      if (msg.member === 'Activated') {
        if (held || !want) return // key repeat
        held = true
        want.onDown()
      } else {
        releaseHeld()
      }
    } else if (msg.interface === SESSION && msg.member === 'Closed' && msg.path && msg.path === session) {
      log('hold: portal session closed by the compositor')
      session = undefined
      releaseHeld()
      notifyLost()
    }
  }

  function call(
    b: Bus,
    destination: string,
    path: string,
    iface: string,
    member: string,
    signature?: string,
    body?: unknown[],
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`portal ${member} failed: timeout after ${CALL_TIMEOUT_MS} ms`)),
        CALL_TIMEOUT_MS,
      )
      const msg: Record<string, unknown> = { destination, path, interface: iface, member }
      if (signature) {
        msg['signature'] = signature
        msg['body'] = body
      }
      try {
        b.invoke(msg, (err, value) => {
          clearTimeout(timer)
          if (err) reject(new Error(`portal ${member} failed: ${fmtErr(err)}`))
          else resolve(value)
        })
      } catch (e) {
        clearTimeout(timer)
        reject(new Error(`portal ${member} failed: ${fmtErr(e)}`))
      }
    })
  }

  function addMatch(b: Bus, rule: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('portal AddMatch failed: timeout')), CALL_TIMEOUT_MS)
      b.addMatch(rule, (err) => {
        clearTimeout(timer)
        if (err) reject(new Error(`portal AddMatch failed: ${fmtErr(err)}`))
        else resolve()
      })
    })
  }

  function dropBus(): void {
    const b = bus
    bus = undefined
    busReady = undefined
    session = undefined
    pendingRequest = undefined
    for (const w of waiters.values()) w(2, {})
    waiters.clear()
    releaseHeld()
    try {
      b?.connection.end()
    } catch {
      // already closed
    }
    notifyLost()
  }

  async function ensureBus(): Promise<Bus> {
    if (!bus) {
      let b: Bus
      try {
        b = sessionBus()
      } catch (e) {
        throw new Error(`portal: session bus failed: ${fmtErr(e)}`)
      }
      bus = b
      // A dropped connection emits 'error'; without a listener it would crash main.
      b.connection.on('error', () => {
        if (bus === b) dropBus()
      })
      b.connection.on('end', () => {
        if (bus === b) dropBus()
      })
      b.connection.on('message', onMessage)
      busReady = (async () => {
        try {
          // First call on the connection: Registry.Register, so the portal knows our app id.
          await call(b, P_NAME, P_PATH, REGISTRY, 'Register', 'sa{sv}', [appId, []])
        } catch (e) {
          const msg = fmtErr(e)
          if (/App info not found/i.test(msg)) {
            throw new Error(
              `hold: portal does not know app id ${appId}; install ${join(homedir(), '.local/share/applications', `${appId}.desktop`)} (see platform/README.md)`,
            )
          }
          throw e
        }
        uniqueSegment = ''
        await addMatch(b, `type='signal',sender='${P_NAME}',interface='${REQUEST}',member='Response'`)
        await addMatch(b, `type='signal',sender='${P_NAME}',interface='${GS}'`)
        await addMatch(b, `type='signal',sender='${P_NAME}',interface='${SESSION}',member='Closed'`)
      })()
      busReady.catch(() => {
        if (bus === b) dropBus()
      })
    }
    const b = bus
    await busReady
    if (b !== bus) throw new Error('portal: connection lost')
    return b
  }

  /** Call a portal method that answers through a Request/Response signal. */
  async function request(
    b: Bus,
    iface: string,
    member: string,
    signature: string,
    makeBody: (token: string) => unknown[],
    opts: { timeoutMs?: number; onSlow?: () => void },
  ): Promise<Record<string, unknown>> {
    if (!uniqueSegment) {
      // The unique connection name is known once Hello replied (before any later reply).
      const name = (b as unknown as { name?: string }).name
      if (!name) throw new Error('portal: connection has no unique name')
      uniqueSegment = name.replace(/^:/, '').replace(/\./g, '_')
    }
    const token = `vc_${process.pid}_${++tokenN}`
    const path = `${P_PATH}/request/${uniqueSegment}/${token}`
    let clearTimers = () => {}
    const response = new Promise<{ code: number; results: Record<string, unknown> }>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let slow: ReturnType<typeof setTimeout> | undefined
      const done = () => {
        if (timer) clearTimeout(timer)
        if (slow) clearTimeout(slow)
      }
      clearTimers = done
      // Subscribe (waiter) BEFORE the call.
      waiters.set(path, (code, results) => {
        done()
        resolve({ code, results })
      })
      if (opts.timeoutMs) {
        timer = setTimeout(() => {
          waiters.delete(path)
          done()
          reject(new Error(`portal ${member} failed: no response after ${opts.timeoutMs} ms`))
        }, opts.timeoutMs)
      }
      if (opts.onSlow) slow = setTimeout(opts.onSlow, CONSENT_LOG_MS)
    })
    pendingRequest = path
    try {
      await call(b, P_NAME, P_PATH, iface, member, signature, makeBody(token))
    } catch (e) {
      waiters.delete(path)
      clearTimers()
      pendingRequest = undefined
      void response.catch(() => {})
      throw e
    }
    try {
      const { code, results } = await response
      if (code !== 0) throw new Error(`portal ${member} was ${code === 1 ? 'cancelled by the user' : 'ended'} (response ${code})`)
      return results
    } finally {
      if (pendingRequest === path) pendingRequest = undefined
    }
  }

  async function closeSession(b: Bus | undefined, path: string | undefined): Promise<void> {
    if (!b || !path) return
    try {
      await call(b, P_NAME, path, SESSION, 'Close')
    } catch (e) {
      log(`hold: session close: ${fmtErr(e)}`)
    }
  }

  /** Release the binding (onUp first if held). Keeps `want`. */
  async function teardown(): Promise<void> {
    gen++
    bound = false
    releaseHeld()
    const b = bus
    const s = session
    const pending = pendingRequest
    session = undefined
    pendingRequest = undefined
    if (b && pending) {
      try {
        await call(b, P_NAME, pending, REQUEST, 'Close')
      } catch {
        // request already finished
      }
      // Close sends no Response: end the waiter so the pending bind/register settles.
      const w = waiters.get(pending)
      if (w) {
        waiters.delete(pending)
        w(2, {})
      }
    }
    await closeSession(b, s)
  }

  /** Rejects with SupersededError when a teardown/newer register ended this bind; real failures pass through. */
  async function bind(): Promise<void> {
    if (!want) return
    const myGen = ++gen
    try {
      await bindInner(myGen)
    } catch (e) {
      if (myGen !== gen) throw new SupersededError()
      throw e
    }
  }

  async function bindInner(myGen: number): Promise<void> {
    if (!want) return
    const accel = want.accel
    const trigger = toPortalTrigger(accel)
    shortcutId = process.env['VC_HOLD_SHORTCUT_ID'] || `stt-hold:${accel}`
    const b = await ensureBus()
    if (myGen !== gen) throw new Error('hold: register superseded')
    const created = await request(
      b,
      GS,
      'CreateSession',
      'a{sv}',
      (token) => [[['handle_token', variantS(token)], ['session_handle_token', variantS(`${token}_s`)]]],
      { timeoutMs: CALL_TIMEOUT_MS },
    )
    const handle = created['session_handle']
    if (typeof handle !== 'string') throw new Error('portal CreateSession: no session_handle in response')
    session = handle
    if (myGen !== gen) {
      await closeSession(b, handle)
      throw new Error('hold: register superseded')
    }
    try {
      // No timeout: GNOME may show a one-time consent dialog and the user can take a while.
      await request(
        b,
        GS,
        'BindShortcuts',
        'oa(sa{sv})sa{sv}',
        (token) => [
          handle,
          [[shortcutId, [['description', variantS('Hold to talk')], ['preferred_trigger', variantS(trigger)]]]],
          '',
          [['handle_token', variantS(token)]],
        ],
        { onSlow: () => log('hold: waiting for GNOME consent') },
      )
    } catch (e) {
      if (session === handle) session = undefined
      if (myGen === gen) await closeSession(b, handle) // else teardown() already closed it
      throw e
    }
    if (myGen !== gen) {
      if (session === handle) session = undefined
      await closeSession(b, handle)
      throw new Error('hold: register superseded')
    }
    bound = true
    log(`hold: bound ${accel} (${trigger}) as ${shortcutId}`)
  }

  return {
    async register(accel, onDown, onUp, onLost) {
      await teardown()
      const mine: Want = { accel, onDown, onUp, onLost }
      want = mine
      if (paused) return
      try {
        await bind()
      } catch (e) {
        if (want !== mine) throw e // superseded: the newer registration owns `want`
        if (e instanceof SupersededError) return // paused (and maybe resumed) mid-bind: the newer bind owns the outcome
        want = undefined
        throw e
      }
    },
    async unregister() {
      await teardown() // fires onUp if held, so `want` must still be set
      want = undefined
    },
    async pause(p) {
      if (p === paused) return
      paused = p
      if (p) await teardown()
      else if (want) {
        const w = want
        try {
          await bind()
        } catch (e) {
          if (e instanceof SupersededError) return // paused again, re-registered or unregistered: not a loss
          log(`hold: rebind failed: ${fmtErr(e)}`)
          if (want === w && !paused) fireLost(w)
        }
      }
    },
    async dispose() {
      await teardown()
      want = undefined
      const b = bus
      bus = undefined
      busReady = undefined
      try {
        b?.connection.end()
      } catch {
        // already closed
      }
    },
  }
}
