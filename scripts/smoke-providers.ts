/**
 * Provider smoke test (P0 spike): one pass through the three live providers.
 *
 *   pnpm smoke:providers fixtures/hello.wav
 *
 * 1. STT   Deepgram Flux (`@pva/stt-deepgram`), the wav streamed at real-time pace (20 ms frames) + 3 s of silence.
 * 2. Clean Claude Haiku through the machine's Claude Code login (`@pva/agent-claude-code`, one long-lived `ClaudeSession`).
 * 3. TTS   Cartesia (`@pva/tts-cartesia`), the cleaned text; the audio goes to ./out.wav.
 *
 * Needs DEEPGRAM_API_KEY and CARTESIA_API_KEY in the environment. Never set ANTHROPIC_API_KEY: the Claude adapter
 * refuses an API-key login. Exit 0 = all stages passed; non-zero names the failed stage.
 */
import { ClaudeSession, loadClaudeSdk } from "@pva/agent-claude-code"
import { Stt, Tts } from "@pva/core"
import type { SttEvent } from "@pva/core"
import { layer as sttLayer } from "@pva/stt-deepgram"
import { layer as ttsLayer } from "@pva/tts-cartesia"
import { Effect, Redacted, Stream } from "effect"
import { readFileSync, writeFileSync } from "node:fs"

const CLEAN_SYSTEM =
  "Clean up this dictated text: remove filler words and false starts, fix punctuation and casing, keep the meaning and wording otherwise. Reply with only the cleaned text."
const CLEAN_MODEL = process.env["SMOKE_CLEAN_MODEL"] ?? "claude-haiku-5-5"
const WARM_TEXTS = [
  "uh can you like remind me to to call the dentist on on tuesday",
  "so basically i think we should um ship the the beta next week",
  "okay so the the meeting is at at three no wait four pm",
  "hmm add milk eggs and uh and bread to the shopping list"
]
const FRAME_MS = 20
const TRAILING_SILENCE_MS = 3000

class StageError extends Error {
  readonly stage: string
  constructor(stage: string, cause: unknown) {
    const text = cause instanceof Error ? cause.message : String(cause)
    super(text.split("\n")[0]!.slice(0, 300))
    this.stage = stage
  }
}

const stage = async <A>(name: string, run: () => Promise<A>): Promise<A> => {
  try {
    return await run()
  } catch (e) {
    throw new StageError(name, e)
  }
}

const requireEnv = (name: string): string => {
  const value = process.env[name]
  if (value === undefined || value === "") throw new StageError("env", `${name} is not set`)
  return value
}

// ---- wav ----

const readWav = (path: string): Uint8Array => {
  const file = readFileSync(path)
  if (file.length < 12 || file.toString("ascii", 0, 4) !== "RIFF" || file.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`${path} is not a RIFF/WAVE file`)
  }
  let offset = 12
  let fmtOk = false
  while (offset + 8 <= file.length) {
    const id = file.toString("ascii", offset, offset + 4)
    const size = file.readUInt32LE(offset + 4)
    if (id === "fmt ") {
      const format = file.readUInt16LE(offset + 8)
      const channels = file.readUInt16LE(offset + 10)
      const rate = file.readUInt32LE(offset + 12)
      const bits = file.readUInt16LE(offset + 22)
      if (format !== 1 || bits !== 16) throw new Error(`need PCM s16le, got format ${format}, ${bits} bit`)
      if (channels !== 1) throw new Error(`need mono, got ${channels} channels`)
      if (rate !== 16000) throw new Error(`need 16 kHz, got ${rate} Hz (convert: ffmpeg -i in.wav -ar 16000 -ac 1 -c:a pcm_s16le out.wav)`)
      fmtOk = true
    }
    if (id === "data") {
      if (!fmtOk) throw new Error("data chunk before fmt chunk")
      const end = Math.min(offset + 8 + size, file.length) // a streamed wav may carry a bogus size
      return new Uint8Array(file.subarray(offset + 8, end))
    }
    offset += 8 + size + (size & 1)
  }
  throw new Error("no data chunk in WAV")
}

const wavFile = (pcm: Uint8Array, sampleRate: number): Buffer => {
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write("WAVEfmt ", 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

// ---- stage 1: STT ----

interface SttResult {
  readonly text: string
  readonly firstEventMs: number
  readonly finalMs: number
  readonly finalAfterSpeechMs: number
}

const runStt = async (speech: Uint8Array, apiKey: string): Promise<SttResult> => {
  const frameBytes = (16000 * 2 * FRAME_MS) / 1000
  const pcm = new Uint8Array(speech.length + (16000 * 2 * TRAILING_SILENCE_MS) / 1000)
  pcm.set(speech)
  const frames: Array<Uint8Array> = []
  for (let i = 0; i < pcm.length; i += frameBytes) frames.push(pcm.subarray(i, i + frameBytes))
  const speechFrames = Math.ceil(speech.length / frameBytes)

  const program = Effect.gen(function*() {
    const stt = yield* Stt
    const start = performance.now()
    let speechSent = false
    let firstEventMs = -1
    let finalMs = -1
    const texts: Array<string> = []
    // Paced against the wall clock so sleep drift does not accumulate.
    const audio = Stream.fromIterable(frames).pipe(
      Stream.mapEffect((frame, i) => {
        if (i >= speechFrames) speechSent = true
        const wait = start + i * FRAME_MS - performance.now()
        return wait > 0 ? Effect.as(Effect.sleep(wait), frame) : Effect.succeed(frame)
      })
    )
    yield* stt.transcribe(audio).pipe(
      // Stop at the first EndOfTurn that comes once all speech was sent (an earlier one is a mid-speech pause).
      Stream.takeUntil((event: SttEvent) => event._tag === "EndOfTurn" && speechSent),
      Stream.runForEach((event) =>
        Effect.sync(() => {
          const now = performance.now() - start
          if (firstEventMs < 0) firstEventMs = now
          if (event._tag === "EndOfTurn") {
            if (event.text.trim() !== "") texts.push(event.text.trim())
            finalMs = now
          }
        })
      )
    )
    if (finalMs < 0) throw new Error("no EndOfTurn received")
    const speechMs = (speech.length / 2 / 16000) * 1000
    return { text: texts.join(" "), firstEventMs, finalMs, finalAfterSpeechMs: finalMs - speechMs }
  })
  return Effect.runPromise(program.pipe(Effect.provide(sttLayer({ apiKey: Redacted.make(apiKey), model: "flux-general-en" }))))
}

// ---- stage 2: clean-up ----

interface CleanCall {
  readonly text: string
  readonly firstTokenMs: number
  readonly totalMs: number
}

const cleanOnce = (session: ClaudeSession, text: string): Promise<CleanCall> =>
  new Promise<CleanCall>((resolve, reject) => {
    const start = performance.now()
    let firstTokenMs = -1
    const timer = setTimeout(() => {
      session.endTurn()
      reject(new Error("clean-up call timed out after 60 s"))
    }, 60_000)
    session.send(
      text,
      {
        message: (m) => {
          if (m.type === "stream_event") {
            const event = m.event as { readonly type?: string; readonly delta?: { readonly type?: string; readonly text?: string } }
            if (firstTokenMs < 0 && event.type === "content_block_delta" && event.delta?.type === "text_delta" && (event.delta.text ?? "") !== "") {
              firstTokenMs = performance.now() - start
            }
          } else if (m.type === "result") {
            clearTimeout(timer)
            session.endTurn()
            if (m.subtype === "success" && !m.is_error) {
              resolve({ text: m.result.trim(), firstTokenMs, totalMs: performance.now() - start })
            } else {
              reject(new Error(`Claude Code returned ${String(m.subtype)}`))
            }
          }
        },
        died: (reason) => {
          clearTimeout(timer)
          reject(new Error(`Claude Code session died: ${reason}`))
        }
      },
      () => Promise.resolve({ content: "No tools are available.", isError: true })
    )
  })

interface CleanResult {
  readonly text: string
  readonly startMs: number
  readonly cold: CleanCall
  readonly warm: ReadonlyArray<CleanCall>
}

const runClean = async (raw: string): Promise<CleanResult> => {
  const sdk = await loadClaudeSdk()
  const session = new ClaudeSession(
    sdk,
    {
      model: CLEAN_MODEL,
      effort: "low",
      thinking: "off",
      claudePath: undefined,
      env: process.env,
      system: CLEAN_SYSTEM,
      tools: []
    },
    () => Date.now()
  )
  try {
    const startAt = performance.now()
    const login = await stage("clean-up: start", () => session.start(30_000))
    const startMs = performance.now() - startAt
    if (login.apiKeySource !== undefined && login.apiKeySource !== "none" && login.apiKeySource !== "oauth") {
      throw new StageError("clean-up: start", `login through an API key (${login.apiKeySource}) is refused`)
    }
    const cold = await stage("clean-up: cold call", () => cleanOnce(session, raw))
    const warm: Array<CleanCall> = []
    for (const text of [raw, ...WARM_TEXTS]) warm.push(await stage("clean-up: warm call", () => cleanOnce(session, text)))
    return { text: cold.text, startMs, cold, warm }
  } finally {
    session.kill("smoke test finished") // closes the Claude Code process so Node can exit
  }
}

// ---- stage 3: TTS ----

interface TtsResult {
  readonly firstAudioMs: number
  readonly totalMs: number
  readonly sampleRate: number
  readonly seconds: number
}

const runTts = async (text: string, apiKey: string): Promise<TtsResult> => {
  const program = Effect.gen(function*() {
    const tts = yield* Tts
    yield* Effect.sleep("1 second") // the socket opens eagerly when the layer is built, as at app startup
    const start = performance.now()
    let firstAudioMs = -1
    const chunks: Array<Uint8Array> = []
    yield* tts.synthesize(Stream.make(text)).pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          if (firstAudioMs < 0) firstAudioMs = performance.now() - start
          chunks.push(chunk.audio)
        })
      )
    )
    const totalMs = performance.now() - start
    const pcm = Buffer.concat(chunks)
    if (pcm.length === 0) throw new Error("no audio returned")
    writeFileSync("out.wav", wavFile(pcm, tts.sampleRate))
    return { firstAudioMs, totalMs, sampleRate: tts.sampleRate, seconds: pcm.length / 2 / tts.sampleRate }
  })
  return Effect.runPromise(program.pipe(Effect.provide(ttsLayer({ apiKey: Redacted.make(apiKey) }))))
}

// ---- main ----

const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const ms = (n: number): string => (n < 0 ? "n/a" : n.toFixed(0))

const main = async (): Promise<void> => {
  const path = process.argv[2]
  if (path === undefined) throw new StageError("args", "usage: pnpm smoke:providers <path to 16 kHz mono s16le wav>")
  const deepgramKey = requireEnv("DEEPGRAM_API_KEY")
  const cartesiaKey = requireEnv("CARTESIA_API_KEY")
  const speech = await stage("wav", async () => readWav(path))

  const stt = await stage("stt (Deepgram)", () => runStt(speech, deepgramKey))
  if (stt.text === "") throw new StageError("stt (Deepgram)", "empty transcript")
  console.log(`RAW: ${stt.text}`)

  const clean = await runClean(stt.text)
  if (clean.text === "") throw new StageError("clean-up", "empty cleaned text")
  console.log(`CLEAN: ${clean.text}`)

  const tts = await stage("tts (Cartesia)", () => runTts(clean.text, cartesiaKey))

  const warmTotals = clean.warm.map((c) => c.totalMs)
  const warmFirst = clean.warm.map((c) => c.firstTokenMs)
  const rows: Array<[string, string]> = [
    ["stt first event", ms(stt.firstEventMs)],
    ["stt final EndOfTurn (since stream start)", ms(stt.finalMs)],
    ["stt final after speech end", ms(stt.finalAfterSpeechMs)],
    ["clean session start", ms(clean.startMs)],
    ["clean cold first token", ms(clean.cold.firstTokenMs)],
    ["clean cold total", ms(clean.cold.totalMs)],
    ["clean cold start + total", ms(clean.startMs + clean.cold.totalMs)],
    ...clean.warm.map((c, i): [string, string] => [`clean warm ${i + 1} first token / total`, `${ms(c.firstTokenMs)} / ${ms(c.totalMs)}`]),
    ["clean warm total median", ms(median(warmTotals))],
    ["clean warm total min-max", `${ms(Math.min(...warmTotals))}-${ms(Math.max(...warmTotals))}`],
    ["clean warm first token median", ms(median(warmFirst))],
    ["tts first audio", ms(tts.firstAudioMs)],
    ["tts total", ms(tts.totalMs)]
  ]
  console.log("")
  console.log("timings (ms)")
  for (const [label, value] of rows) console.log(`  ${label.padEnd(44)} ${value}`)
  console.log(`  ${"tts audio".padEnd(44)} ${tts.seconds.toFixed(2)} s at ${tts.sampleRate} Hz -> out.wav`)
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    const stageName = e instanceof StageError ? e.stage : "unknown"
    const text = e instanceof Error ? e.message.split("\n")[0]!.slice(0, 300) : "unexpected failure"
    console.error(`FAILED at stage: ${stageName}: ${text}`)
    process.exit(1)
  }
)
