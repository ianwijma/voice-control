// downloads service against a local HTTP server: no real network. Archives are built from the packages' own
// preset tables (the expected files), so `isInstalled` is the real check.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { presetArchives } from '@pva/stt-sherpa'
import { presetArchive, presets as ttsPresets } from '@pva/tts-sherpa'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ModelProgress } from '../../shared/contracts'
import { createDownloadsService } from './downloads'

type Spec = { name: string; kind: 'tar.bz2' | 'file'; expect: readonly string[]; url: string }

const tmp = (p: string): string => mkdtempSync(join(tmpdir(), p))
const plenty = async (): Promise<number> => 1e12

/** Build the file a server serves for one spec: a .tar.bz2 holding every expected path, or a plain file. */
function build(spec: Spec, bytes: number): Buffer {
  if (spec.kind === 'file') return randomBytes(Math.min(bytes, 4096))
  const src = tmp('vc-fixture-src-')
  const top = spec.expect[0]?.split('/')[0] as string
  for (const rel of spec.expect) {
    const path = join(src, rel)
    mkdirSync(dirname(path), { recursive: true })
    if (basename(rel).includes('.')) writeFileSync(path, randomBytes(Math.floor(bytes / spec.expect.length)))
    else {
      mkdirSync(path, { recursive: true })
      writeFileSync(join(path, 'data'), 'x')
    }
  }
  const out = join(tmp('vc-fixture-out-'), `${spec.name}.tar.bz2`)
  execFileSync('tar', ['-cjf', out, '-C', src, top])
  const buf = readFileSync(out)
  rmSync(src, { recursive: true, force: true })
  return buf
}

type Mode = 'ok' | 'slow' | 'fail' | 'short'
let server: Server
let port = 0
let mode: Mode = 'ok'
let hits = 0
const files = new Map<string, Buffer>() // by basename of the URL

beforeAll(async () => {
  server = createServer((req, res) => {
    hits++
    const body = files.get(basename(req.url ?? ''))
    if (!body || mode === 'fail') {
      res.writeHead(500).end('nope')
      return
    }
    if (mode === 'short') {
      // Promise more bytes than we send, then drop the connection.
      res.writeHead(200, { 'Content-Length': String(body.length + 100_000) })
      res.write(body)
      setTimeout(() => res.destroy(), 20)
      return
    }
    res.writeHead(200, { 'Content-Length': String(body.length) })
    if (mode === 'ok') {
      res.end(body)
      return
    }
    let at = 0
    const timer = setInterval(() => {
      if (res.destroyed || at >= body.length) {
        clearInterval(timer)
        if (!res.destroyed) res.end()
        return
      }
      res.write(body.subarray(at, at + 32_768))
      at += 32_768
    }, 15)
    res.on('close', () => clearInterval(timer))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})

// Every archive URL goes to the local server, whatever the preset table says.
const localFetch: typeof fetch = (input, init) =>
  fetch(`http://127.0.0.1:${port}/${basename(String(input))}`, init)

let root: string
let events: ModelProgress[]
const make = (throttleMs = 0) =>
  createDownloadsService({
    modelsRoot: () => root,
    fetch: localFetch,
    emit: (p) => events.push(p),
    throttleMs,
    freeBytes: plenty,
    stallMs: 5000,
  })

const PIPER = 'en_US-lessac-medium'
const piperSpec = (): Spec => presetArchive(ttsPresets[PIPER] as never) as Spec
const kokoroIds = (): string[] => Object.keys(ttsPresets).filter((k) => k.startsWith('kokoro-'))

beforeEach(() => {
  root = tmp('vc-models-')
  events = []
  mode = 'ok'
  hits = 0
  const spec = piperSpec()
  files.set(basename(spec.url), build(spec, 3_000_000))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** No partial leftovers anywhere under the models folder of a kind. */
const leftovers = (dir: string): string[] => {
  const out: string[] = []
  if (!existsSync(dir)) return out
  for (const n of readdirSync(dir)) if (n.startsWith('.unpack-')) out.push(n)
  const dl = join(dir, '.downloads')
  if (existsSync(dl)) out.push(...readdirSync(dl).filter((n) => n.endsWith('.part')))
  return out
}

describe('downloads service', () => {
  it('rejects a kind outside stt/tts (no path traversal)', async () => {
    const svc = make()
    await expect(svc.start('../../x' as never, PIPER)).rejects.toThrow(/Unknown model kind/)
    expect(() => svc.modelDir('../x' as never)).toThrow(/Unknown model kind/)
    expect(hits).toBe(0)
  })

  it('reports absent, downloads with rising progress to 100, ends installed', async () => {
    const svc = make()
    expect(svc.status('tts', PIPER)).toBe('absent')
    const done = svc.start('tts', PIPER)
    expect(svc.status('tts', PIPER)).toEqual({ downloading: true, pct: 0 })
    await done
    expect(svc.status('tts', PIPER)).toBe('installed')
    const pcts = events.map((e) => e.pct)
    expect(pcts.length).toBeGreaterThan(2)
    expect([...pcts].sort((a, b) => a - b)).toEqual(pcts) // never goes down
    expect(pcts.at(-1)).toBe(100)
    expect(events.at(-1)).toMatchObject({ kind: 'tts', id: PIPER, state: 'installed', archive: ttsPresets[PIPER]?.dir })
    expect(leftovers(join(root, 'tts'))).toEqual([])
  })

  it('throttles progress events to at most 10 per second', async () => {
    mode = 'slow'
    const svc = make(100)
    const t0 = Date.now()
    await svc.start('tts', PIPER)
    const seconds = Math.max(1, (Date.now() - t0) / 1000)
    // first + throttled progress + final
    expect(events.length).toBeLessThanOrEqual(Math.ceil(seconds * 10) + 2)
  })

  it('cancel mid-way: absent, nothing left behind, restart succeeds', async () => {
    mode = 'slow'
    const svc = make()
    const done = svc.start('tts', PIPER)
    while (!events.some((e) => e.pct > 0)) await new Promise((r) => setTimeout(r, 10))
    svc.cancel('tts', PIPER)
    await done
    expect(svc.status('tts', PIPER)).toBe('absent')
    expect(events.at(-1)).toMatchObject({ state: 'absent' })
    expect(leftovers(join(root, 'tts'))).toEqual([])
    expect(existsSync(join(root, 'tts', ttsPresets[PIPER]?.dir as string))).toBe(false)
    mode = 'ok'
    await svc.start('tts', PIPER)
    expect(svc.status('tts', PIPER)).toBe('installed')
  })

  it('server failure: error, absent, restart works', async () => {
    mode = 'fail'
    const svc = make()
    await expect(svc.start('tts', PIPER)).rejects.toThrow()
    expect(svc.status('tts', PIPER)).toBe('absent')
    expect(events.at(-1)).toMatchObject({ state: 'error' })
    expect(events.at(-1)?.error).toBeTruthy()
    expect(leftovers(join(root, 'tts'))).toEqual([])
    mode = 'ok'
    await svc.start('tts', PIPER)
    expect(svc.status('tts', PIPER)).toBe('installed')
  })

  it('Content-Length larger than the body: error, never installed', async () => {
    mode = 'short'
    const svc = make()
    await expect(svc.start('tts', PIPER)).rejects.toThrow()
    expect(svc.status('tts', PIPER)).toBe('absent')
    expect(leftovers(join(root, 'tts'))).toEqual([])
    expect(existsSync(join(root, 'tts', ttsPresets[PIPER]?.dir as string))).toBe(false)
  })

  it('Kokoro voices share one archive: one download, all voices installed, concurrent start joins', async () => {
    const ids = kokoroIds()
    expect(ids.length).toBeGreaterThan(2)
    const spec = presetArchive(ttsPresets[ids[0] as string] as never) as Spec
    files.set(basename(spec.url), build(spec, 2_000_000))
    mode = 'slow'
    const svc = make()
    const a = svc.start('tts', ids[0] as string)
    const b = svc.start('tts', ids[1] as string)
    expect(svc.status('tts', ids[2] as string)).toMatchObject({ downloading: true }) // same archive
    await Promise.all([a, b])
    expect(hits).toBe(1)
    for (const id of ids) expect(svc.status('tts', id)).toBe('installed')
  })

  it('STT parakeet-v2: model and VAD archives download and install', async () => {
    for (const spec of presetArchives('parakeet-v2') as readonly Spec[]) files.set(basename(spec.url), build(spec, 2_000_000))
    const svc = make()
    expect(svc.status('stt', 'parakeet-v2')).toBe('absent')
    await svc.start('stt', 'parakeet-v2')
    expect(svc.status('stt', 'parakeet-v2')).toBe('installed')
    expect(events.at(-1)).toMatchObject({ kind: 'stt', id: 'parakeet-v2', state: 'installed', pct: 100 })
    expect(leftovers(join(root, 'stt'))).toEqual([])
  })

  it('unknown model id is refused', async () => {
    await expect(make().start('stt', 'nope')).rejects.toThrow(/Unknown/)
    await expect(make().start('tts', 'nope')).rejects.toThrow(/Unknown/)
  })
})
