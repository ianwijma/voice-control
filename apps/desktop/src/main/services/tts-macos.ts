// V4: the macOS system voice as a text-to-speech provider (decision 10). Mac only.
// `say` renders each sentence to a temporary 16-bit mono WAV; the PCM is yielded sentence by sentence, so the
// first audio arrives early and cancel() kills the running `say`. Voices come from `say -v '?'`.
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CatalogItem, Pcm } from '../../shared/contracts'

export const MACOS_SAMPLE_RATE = 24000
/** `say` speaks about this many words per minute at its default rate; speed 1 = this. */
const BASE_WPM = 175
/** Inclusive speed range (same as the settings slider); speed is clamped to it. */
export const MACOS_SPEED: readonly [min: number, max: number] = [0.6, 1.5]

export const isMac = (): boolean => process.platform === 'darwin'

function abortError(): Error {
  const e = new Error('The operation was aborted')
  e.name = 'AbortError'
  return e
}

function run(args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('say', args, { signal, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      if (signal?.aborted) return reject(abortError())
      // err.message holds the command line, i.e. the spoken text: report the exit code and stderr only.
      const code = (err as { code?: unknown }).code
      const why = String(stderr ?? '').trim().split('\n')[0]
      reject(new Error(`macOS voice failed (say exit ${typeof code === 'number' || typeof code === 'string' ? code : 'unknown'})${why ? `: ${why}` : ''}`))
    })
  })
}

/** `say -v '?'` lines: `Name (Qualifier)   en_US    # sample text`. The id is the full name `say -v` takes. */
export function parseVoices(stdout: string): CatalogItem[] {
  const out: CatalogItem[] = []
  const seen = new Set<string>()
  for (const line of stdout.split('\n')) {
    const m = /^(.+?)\s+([A-Za-z]{2,3}[_-][A-Za-z0-9]+)\s*(?:#.*)?$/.exec(line.trimEnd())
    const name = m?.[1]?.trim()
    const locale = m?.[2]
    if (!name || !locale || seen.has(name)) continue
    seen.add(name)
    out.push({ provider: 'macos', id: name, name, meta: locale.replace('_', '-') })
  }
  return out
}

/** The voices installed on this Mac; [] anywhere else or when `say` fails. */
export async function listMacVoices(): Promise<CatalogItem[]> {
  if (!isMac()) return []
  try {
    return parseVoices(await run(['-v', '?']))
  } catch {
    return []
  }
}

/** Speech rate in words per minute for a speed factor (clamped to the supported range). */
export function wordsPerMinute(speed: number): number {
  const s = Number.isFinite(speed) ? Math.min(MACOS_SPEED[1], Math.max(MACOS_SPEED[0], speed)) : 1
  return Math.round(BASE_WPM * s)
}

/** Sentences (and lines) of the text, so audio can start before the whole text is rendered. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…。])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s))
}

/** The PCM bytes of a WAV file: whatever follows the `data` chunk header (its size is 0 when `say` streams). */
export function wavPcm(wav: Uint8Array): Pcm {
  let off = 12
  while (off + 8 <= wav.length) {
    const id = String.fromCharCode(wav[off] ?? 0, wav[off + 1] ?? 0, wav[off + 2] ?? 0, wav[off + 3] ?? 0)
    if (id === 'data') return wav.subarray(off + 8)
    const size = new DataView(wav.buffer, wav.byteOffset + off + 4, 4).getUint32(0, true)
    off += 8 + size + (size % 2)
  }
  return new Uint8Array(0)
}

export interface MacSpeakOptions {
  /** `say -v` name; '' = the system voice. */
  voice: string
  speed: number
  signal?: AbortSignal
}

/** Speak `text` with the system voice: mono s16le PCM at MACOS_SAMPLE_RATE. Abort kills the running `say`. */
export async function* speakMacos(text: string, o: MacSpeakOptions): AsyncGenerator<Pcm> {
  if (!isMac()) throw new Error('The macOS voice is only available on macOS')
  const dir = await mkdtemp(join(tmpdir(), 'vc-say-'))
  try {
    const wpm = String(wordsPerMinute(o.speed))
    const pieces = splitSentences(text)
    for (let i = 0; i < pieces.length; i++) {
      if (o.signal?.aborted) throw abortError()
      const file = join(dir, `${i}.wav`)
      const args = [
        ...(o.voice ? ['-v', o.voice] : []),
        '-r',
        wpm,
        '-o',
        file,
        '--file-format=WAVE',
        `--data-format=LEI16@${MACOS_SAMPLE_RATE}`,
        '--',
        pieces[i] as string,
      ]
      await run(args, o.signal)
      const pcm = wavPcm(await readFile(file))
      await rm(file, { force: true })
      if (pcm.length === 0) {
        throw new Error('macOS voice produced no audio (say exited normally but wrote an empty file)')
      }
      yield pcm
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
