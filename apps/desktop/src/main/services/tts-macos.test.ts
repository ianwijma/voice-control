// tts-macos: `say` is mocked (no audio, no Mac needed); the mock writes a WAV where `-o` points.
import { existsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Cb = (err: Error | null, stdout: string, stderr?: string) => void
const execFile = vi.fn()
vi.mock('node:child_process', () => ({ execFile: (...a: unknown[]) => execFile(...a) }))

const { listMacVoices, parseVoices, speakMacos, splitSentences, wavPcm, wordsPerMinute } = await import('./tts-macos')

const VOICES = [
  'Daniel              en_GB    # Hello! My name is Daniel.',
  'Eddy (English (US)) en_US    # Hello! My name is Eddy.',
  'Ava ((null))        en_US    # FALLBACK_SAMPLE_TEXT',
  'Ava ((null))        en_US    # FALLBACK_SAMPLE_TEXT',
  'not a voice line',
].join('\n')

/** A WAV with a FLLR padding chunk, then `data` (size 0, as `say` writes it) holding `pcm`. */
function wav(pcm: number[]): Buffer {
  const head = Buffer.alloc(12)
  head.write('RIFF', 0)
  head.write('WAVE', 8)
  const fllr = Buffer.alloc(8 + 4)
  fllr.write('FLLR', 0)
  fllr.writeUInt32LE(4, 4)
  const data = Buffer.alloc(8)
  data.write('data', 0)
  return Buffer.concat([head, fllr, data, Buffer.from(pcm)])
}

const setPlatform = (p: string): void => {
  Object.defineProperty(process, 'platform', { value: p })
}
const realPlatform = process.platform

beforeEach(() => {
  setPlatform('darwin')
  execFile.mockReset()
})
afterEach(() => setPlatform(realPlatform))

/** Mock `say`: writes the WAV for a render call, answers the voice list for `-v ?`. */
function fakeSay(): void {
  execFile.mockImplementation((_cmd: string, args: string[], _o: unknown, cb: Cb) => {
    if (args.includes('?')) return cb(null, VOICES)
    const out = args[args.indexOf('-o') + 1] as string
    writeFileSync(out, wav([1, 2, 3, 4]))
    cb(null, '')
  })
}

describe('parseVoices', () => {
  it('reads name and locale, keeps parentheses, drops duplicates and junk', () => {
    expect(parseVoices(VOICES)).toEqual([
      { provider: 'macos', id: 'Daniel', name: 'Daniel', meta: 'en-GB' },
      { provider: 'macos', id: 'Eddy (English (US))', name: 'Eddy (English (US))', meta: 'en-US' },
      { provider: 'macos', id: 'Ava ((null))', name: 'Ava ((null))', meta: 'en-US' },
    ])
  })
})

describe('listMacVoices', () => {
  it('runs `say -v ?` on a Mac', async () => {
    fakeSay()
    expect((await listMacVoices()).map((v) => v.id)).toContain('Daniel')
    expect(execFile.mock.calls[0]?.[1]).toEqual(['-v', '?'])
  })
  it('is empty off a Mac without running anything', async () => {
    setPlatform('linux')
    expect(await listMacVoices()).toEqual([])
    expect(execFile).not.toHaveBeenCalled()
  })
  it('is empty when say fails', async () => {
    execFile.mockImplementation((_c: string, _a: string[], _o: unknown, cb: Cb) => cb(new Error('boom'), ''))
    expect(await listMacVoices()).toEqual([])
  })
})

describe('helpers', () => {
  it('maps speed to words per minute, clamped', () => {
    expect(wordsPerMinute(1)).toBe(175)
    expect(wordsPerMinute(1.2)).toBe(210)
    expect(wordsPerMinute(9)).toBe(Math.round(175 * 1.5))
    expect(wordsPerMinute(0.1)).toBe(Math.round(175 * 0.6))
    expect(wordsPerMinute(Number.NaN)).toBe(175)
  })
  it('splits sentences and lines, dropping empty pieces', () => {
    expect(splitSentences('One. Two!  Three?\n\nfour ... ')).toEqual(['One.', 'Two!', 'Three?', 'four ...'])
  })
  it('finds the data chunk after other chunks', () => {
    expect([...wavPcm(wav([9, 8, 7]))]).toEqual([9, 8, 7])
    expect(wavPcm(new Uint8Array(4)).length).toBe(0)
  })
})

describe('speakMacos', () => {
  it('renders sentence by sentence with voice, rate and 24 kHz s16le mono', async () => {
    fakeSay()
    const chunks: number[][] = []
    for await (const pcm of speakMacos('Hello there. -dash start', { voice: 'Daniel', speed: 1.2 })) chunks.push([...pcm])
    expect(chunks).toEqual([[1, 2, 3, 4], [1, 2, 3, 4]])
    const first = execFile.mock.calls[0]?.[1] as string[]
    expect(first.slice(0, 4)).toEqual(['-v', 'Daniel', '-r', '210'])
    expect(first).toContain('--data-format=LEI16@24000')
    expect(first.slice(-2)).toEqual(['--', 'Hello there.'])
    expect((execFile.mock.calls[1]?.[1] as string[]).slice(-2)).toEqual(['--', '-dash start'])
  })
  it('uses the system voice when none is chosen', async () => {
    fakeSay()
    for await (const _ of speakMacos('Hi.', { voice: '', speed: 1 }));
    expect(execFile.mock.calls[0]?.[1]).not.toContain('-v')
  })
  it('stops when aborted, before the next sentence', async () => {
    fakeSay()
    const ac = new AbortController()
    const got: number[] = []
    await expect(
      (async () => {
        for await (const pcm of speakMacos('One. Two.', { voice: '', speed: 1, signal: ac.signal })) {
          got.push(pcm.length)
          ac.abort()
        }
      })(),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(got).toEqual([4])
    expect(execFile).toHaveBeenCalledTimes(1)
  })
  it('reports a say failure with exit code and stderr, never the spoken text', async () => {
    execFile.mockImplementation((_c: string, _a: string[], _o: unknown, cb: Cb) =>
      cb(Object.assign(new Error('Command failed: say -- secret words'), { code: 1 }), '', 'Voice not found\n'),
    )
    const err = await (async () => {
      for await (const _ of speakMacos('secret words.', { voice: 'Nope', speed: 1 }));
    })().catch((e: Error) => e)
    expect((err as Error).message).toBe('macOS voice failed (say exit 1): Voice not found')
    expect((err as Error).message).not.toContain('secret')
  })
  it('fails loudly when say writes no audio', async () => {
    execFile.mockImplementation((_c: string, args: string[], _o: unknown, cb: Cb) => {
      writeFileSync(args[args.indexOf('-o') + 1] as string, wav([]))
      cb(null, '')
    })
    await expect(
      (async () => {
        for await (const _ of speakMacos('Hi.', { voice: '', speed: 1 }));
      })(),
    ).rejects.toThrow('produced no audio')
  })
  it('kills a running say on abort and removes the temp file', async () => {
    const kill = vi.fn()
    let file = ''
    execFile.mockImplementation((_c: string, args: string[], o: { signal: AbortSignal }, cb: Cb) => {
      file = args[args.indexOf('-o') + 1] as string
      writeFileSync(file, wav([1]))
      // Like node: aborting the signal kills the child and fails the call.
      o.signal.addEventListener('abort', () => {
        kill()
        cb(Object.assign(new Error('aborted'), { name: 'AbortError' }), '')
      })
      return { kill }
    })
    const ac = new AbortController()
    const p = (async () => {
      for await (const _ of speakMacos('One. Two.', { voice: '', speed: 1, signal: ac.signal }));
    })()
    await vi.waitFor(() => expect(execFile).toHaveBeenCalledTimes(1))
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(kill).toHaveBeenCalledTimes(1)
    expect(existsSync(file)).toBe(false)
    expect(existsSync(dirname(file))).toBe(false)
  })
  it('refuses off a Mac', async () => {
    setPlatform('linux')
    await expect(
      (async () => {
        for await (const _ of speakMacos('Hi.', { voice: '', speed: 1 }));
      })(),
    ).rejects.toThrow('only available on macOS')
  })
})
