/**
 * Shared contracts for voice-control (docs/build-plan.md, "Shared contracts").
 * FROZEN after P1: change only via the architect.
 *
 * Pure types + constants. No Node, Electron or DOM imports, so main, preload
 * and renderer can all import it.
 */

/* ------------------------------------------------------------------ audio */

/** PCM s16le mono bytes. Mic: 16 kHz. TTS: provider rate (Cartesia 24 kHz). */
export type Pcm = Uint8Array

export const MIC_SAMPLE_RATE = 16000

/* --------------------------------------------------------------- settings */

export type SttProviderId = 'deepgram' | 'sherpa'
export type TtsProviderId = 'cartesia' | 'elevenlabs' | 'sherpa' | 'macos'
export type AiCli = 'claude' | 'codex'
/** Providers whose API key is stored via safeStorage. */
export type KeyProvider = 'deepgram' | 'cartesia' | 'elevenlabs'
/** 'toggle' = press to start, press to stop (MVP). 'hold' = hold-to-talk (v1). */
export type SttMode = 'toggle' | 'hold'
export type InsertMode = 'paste' | 'type'
/** 'none' = reasoning off (row 15). Engines may offer fewer levels per model. */
export type ReasoningLevel = 'none' | 'low' | 'medium' | 'high'
/** Electron accelerator string, e.g. 'Ctrl+Alt+D'. */
export type Accelerator = string
/** CSS colour, e.g. '#5ea8ff'. */
export type Accent = string

export interface Settings {
  stt: {
    provider: SttProviderId
    model: string
    shortcut: Accelerator
    mode: SttMode
    insertMode: InsertMode
    accent: Accent
  }
  cleanup: {
    enabled: boolean
    /** Remove filler words (um, uh, ...). */
    fillers: boolean
    /** Apply spoken corrections ("no wait, ..."). */
    backtrack: boolean
    /** Extra user instructions for the clean-up model. '' = none. */
    prompt: string
  }
  tts: {
    provider: TtsProviderId
    model: string
    /** Provider voice id. '' = provider default. */
    voice: string
    /** Playback speed, 0.5 - 2.0. */
    speed: number
    shortcut: Accelerator
    accent: Accent
  }
  ai: {
    cli: AiCli
    /** Model id from that CLI's `listModels`. */
    model: string
    reasoning: ReasoningLevel
    /** Config folder per CLI (CLAUDE_CONFIG_DIR / CODEX_HOME). '' = CLI default. */
    configDir: {
      claude: string
      codex: string
    }
  }
}

export const DEFAULT_SETTINGS: Settings = {
  stt: {
    provider: 'deepgram',
    model: 'flux-general-en',
    shortcut: 'Ctrl+Alt+D',
    mode: 'toggle',
    insertMode: 'paste',
    accent: '#5ea8ff',
  },
  cleanup: {
    enabled: true,
    fillers: true,
    backtrack: true,
    prompt: '',
  },
  tts: {
    provider: 'cartesia',
    model: 'sonic-3.6',
    voice: '',
    speed: 1,
    shortcut: 'Ctrl+Alt+S',
    accent: '#ffb340',
  },
  ai: {
    cli: 'claude',
    model: 'claude-haiku-5-5',
    reasoning: 'none',
    configDir: { claude: '', codex: '' },
  },
}

/** Which keys are stored (never the key values themselves). */
export type KeyStatus = Record<KeyProvider, boolean>

/* --------------------------------------------------------- overlay states */

export interface SttOverlayState {
  state: 'hidden' | 'listening' | 'processing' | 'done' | 'error'
  /** Mic level 0..1 (drives the wave). */
  level: number
  message?: string
}

export interface TtsOverlayState {
  state: 'hidden' | 'speaking' | 'paused' | 'finished' | 'error'
  /** Output level 0..1 (drives the wave). */
  level: number
  /** Read progress 0..1. */
  progress: number
}

/* ---------------------------------------------------------------- catalog */

export interface CatalogItem {
  /** Provider id: an SttProviderId, TtsProviderId or AiCli. */
  provider: string
  id: string
  name: string
  /** Short secondary text, e.g. 'streaming / English'. */
  meta?: string
  /** True when the provider needs an API key that is not stored yet. */
  needsKey?: boolean
  /** Local models only: true when the model files are on disk. */
  downloaded?: boolean
}

export type CatalogKind = 'stt-model' | 'tts-model' | 'tts-voice' | 'ai-model'

export interface CatalogQuery {
  kind: CatalogKind
  /** Limit to one provider (needed for 'tts-voice'). Omit = all providers. */
  provider?: string
  /** For 'tts-voice': voices of this model. */
  model?: string
}

/* ----------------------------------------------------- main-side services */

/** Main process shortcut ids. Same names as the CLI flags (`--toggle-stt`, ...). */
export type ShortcutId = 'toggle-stt' | 'toggle-tts' | 'stop'

/** Flags a second instance forwards to the running one (Wayland GNOME shortcuts). */
export const COMMAND_FLAGS: Record<ShortcutId, string> = {
  'toggle-stt': '--toggle-stt',
  'toggle-tts': '--toggle-tts',
  stop: '--stop',
}

/** Lane C: shortcuts, selection, insert. One impl per session type. */
export interface Platform {
  registerShortcut(id: ShortcutId, accel: Accelerator, onPress: () => void): Promise<void>
  unregisterShortcut(id: ShortcutId): Promise<void>
  readSelection(): Promise<string>
  pasteText(text: string): Promise<void>
  typeText(text: string): Promise<void>
}

export interface SttOptions {
  apiKey: string
  model: string
}

/** One dictation. */
export interface SttSession {
  /** Mic PCM (16 kHz s16le mono). */
  push(pcm: Pcm): void
  /** Called once per finished turn (Deepgram Flux EndOfTurn) with its final text. */
  onTurn(cb: (finalText: string) => void): void
  /** Ends the audio; resolves with the full transcript. */
  finish(): Promise<string>
}

/** Lane D. */
export interface SttService {
  start(opts: SttOptions): SttSession
}

export interface CleanupOptions {
  model: string
  reasoning: ReasoningLevel
  /** CLAUDE_CONFIG_DIR / CODEX_HOME; '' = CLI default. */
  configDir: string
  fillers: boolean
  backtrack: boolean
  prompt: string
}

/** Lanes D (Claude) and G (Codex). */
export interface CleanupEngine {
  clean(text: string, opts: CleanupOptions): Promise<string>
  listModels(configDir: string): Promise<CatalogItem[]>
  /** True when the CLI is installed and logged in for this config folder. */
  detect(configDir: string): Promise<boolean>
}

export interface TtsOptions {
  apiKey: string
  model: string
  voice: string
  speed: number
}

/** Lane E. */
export interface TtsService {
  /** Sample rate of the PCM that `speak` yields. */
  readonly sampleRate: number
  speak(text: string, opts: TtsOptions): AsyncIterable<Pcm>
  cancel(): void
}

/** Lane F: settings JSON + safeStorage keys. */
export interface SettingsStore {
  get(): Promise<Settings>
  /** Replaces the whole settings object; resolves with what was saved. */
  set(settings: Settings): Promise<Settings>
  /** Stores (or with null removes) one API key. */
  setKey(provider: KeyProvider, key: string | null): Promise<KeyStatus>
  /** Main process only: read a stored key. '' = none. */
  getKey(provider: KeyProvider): Promise<string>
  keyStatus(): Promise<KeyStatus>
}

/** Lane F: lists for the pickers. */
export interface CatalogService {
  list(query: CatalogQuery): Promise<CatalogItem[]>
}

/* -------------------------------------------------------------------- IPC */

export const IPC = {
  sttState: 'stt:state',
  sttPcm: 'stt:pcm',
  ttsState: 'tts:state',
  ttsPcm: 'tts:pcm',
  ttsControl: 'tts:control',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  catalogList: 'catalog:list',
  keysSet: 'keys:set',
  keysStatus: 'keys:status',
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

export type TtsControl = 'pause' | 'resume' | 'stop'

export interface TtsPcmChunk {
  pcm: Pcm
  sampleRate: number
  /** True on the last message of an utterance (pcm may be empty). */
  end: boolean
}

export interface KeySetRequest {
  provider: KeyProvider
  key: string | null
}

/** main -> renderer events (webContents.send / ipcRenderer.on). */
export interface MainToRenderer {
  'stt:state': SttOverlayState
  'tts:state': TtsOverlayState
  'tts:pcm': TtsPcmChunk
  /** Main asks the TTS overlay player to pause / resume / stop. */
  'tts:control': TtsControl
}

/** renderer -> main fire-and-forget (ipcRenderer.send / ipcMain.on). */
export interface RendererToMain {
  'stt:pcm': Pcm
  /** Overlay UI asks main to pause / resume / stop (e.g. a click on the pill). */
  'tts:control': TtsControl
}

/** renderer -> main request/response (ipcRenderer.invoke / ipcMain.handle). */
export interface InvokeChannels {
  'settings:get': { req: void; res: Settings }
  'settings:set': { req: Settings; res: Settings }
  'catalog:list': { req: CatalogQuery; res: CatalogItem[] }
  'keys:set': { req: KeySetRequest; res: KeyStatus }
  'keys:status': { req: void; res: KeyStatus }
}

/** What preload exposes as `window.vc`. Renderer code uses only this. */
export interface VcApi {
  on<C extends keyof MainToRenderer>(
    channel: C,
    cb: (payload: MainToRenderer[C]) => void,
  ): () => void
  send<C extends keyof RendererToMain>(channel: C, payload: RendererToMain[C]): void
  invoke<C extends keyof InvokeChannels>(
    channel: C,
    ...req: InvokeChannels[C]['req'] extends void ? [] : [InvokeChannels[C]['req']]
  ): Promise<InvokeChannels[C]['res']>
}

/* ---------------------------------------------------------------- windows */

export type WindowId = 'stt-overlay' | 'tts-overlay' | 'settings'
