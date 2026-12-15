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
/**
 * Union of every level any CLI offers. 'none' = reasoning off (row 15).
 * Levels depend on the model: each AI model's CatalogItem lists its own
 * (`reasoningLevels`). Claude: none/low/medium/high; Codex adds minimal/xhigh.
 */
export type ReasoningLevel = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

/** Ordered lowest to highest; use to pick "the lowest available" (row 15). */
export const REASONING_ORDER: readonly ReasoningLevel[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
]
/** Electron accelerator string, e.g. 'Ctrl+Shift+A'. */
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
    /** Playback speed, 0.6 - 1.5; the tts service clamps it to the chosen provider's range. */
    speed: number
    shortcut: Accelerator
    /**
     * Fallback stop shortcut (S1: Esc has a 0.2-0.9 s start race on Wayland).
     * '' = none. Esc itself is always registered while reading, not configurable.
     */
    stopShortcut: Accelerator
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
  general: {
    /** Start the app (hidden, in the tray) when the user logs in. */
    launchAtLogin: boolean
    /** Size of both overlay pills, PILL_SCALE_MIN - PILL_SCALE_MAX (shared/overlay-size.ts). Scroll on a pill to change it. */
    pillScale: number
  }
  /** Starred picker items, as `kind:provider:id` (kind = stt | tts | ai). */
  favourites: string[]
}

/** Start without opening the settings window (used by the login autostart entry). */
export const HIDDEN_FLAG = '--hidden'

export const DEFAULT_SETTINGS: Settings = {
  stt: {
    provider: 'deepgram',
    model: 'flux-general-en',
    shortcut: 'Ctrl+Shift+A',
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
    stopShortcut: '',
    accent: '#ffb340',
  },
  ai: {
    cli: 'claude',
    model: 'haiku',
    reasoning: 'none',
    configDir: { claude: '', codex: '' },
  },
  general: {
    launchAtLogin: false,
    pillScale: 1,
  },
  favourites: [],
}

/** Which keys are stored (never the key values themselves). */
export type KeyStatus = Record<KeyProvider, boolean>

/* --------------------------------------------------------- overlay states */

/*
 * Where the wave level and TTS progress come from: the overlay renderer itself.
 * Mic (renderer/audio/mic.ts) and player (renderer/audio/player.ts) run in the
 * overlay windows and report level/progress locally; the P1 boot files
 * (renderer/boot/*) pass them straight to the UI. Main never measures audio, so
 * `level` (and TTS `progress`) in the states main sends are always 0 and the
 * overlays ignore them. Main learns progress from `tts:playback`.
 */

export interface SttOverlayState {
  state: 'hidden' | 'listening' | 'processing' | 'done' | 'error'
  /** Always 0 from main; the overlay uses the mic's local level. */
  level: number
  message?: string
  /** Listening only: Esc was pressed on a long dictation; show "Press Esc again to stop". */
  confirmStop?: boolean
}

export interface TtsOverlayState {
  state: 'hidden' | 'speaking' | 'paused' | 'finished' | 'error'
  /** Always 0 from main; the overlay uses the player's local level. */
  level: number
  /** Always 0 from main; the overlay uses the player's local progress. */
  progress: number
  message?: string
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
  /** Local models only: the download archive (models sharing one archive, e.g. Kokoro voices, share the value). */
  archive?: string
  /** Local models only: percent (0-100) while a download of its archive is running. */
  downloading?: number
  /** Local models only: download size in MB. */
  sizeMb?: number
  /**
   * 'ai-model' items only: reasoning levels this model supports, lowest first
   * (REASONING_ORDER). Includes 'none' only if the model can turn reasoning off.
   * The default for a model is its first entry (row 15).
   */
  reasoningLevels?: ReasoningLevel[]
}

/* ------------------------------------------------------------ local models */

export type ModelKind = 'stt' | 'tts'
export type ModelStatus = 'installed' | 'absent' | { downloading: true; pct: number }

export interface ModelRequest {
  kind: ModelKind
  id: string
}

/** Progress of one local model download (main -> settings windows). */
export interface ModelProgress {
  kind: ModelKind
  id: string
  /** Download archive; every row of the picker with this archive updates. */
  archive: string
  phase: 'download' | 'unpack'
  /** 0-100. */
  pct: number
  /** 'installed' and 'absent' (cancelled) and 'error' end the download. */
  state: 'downloading' | 'installed' | 'absent' | 'error'
  error?: string
}

export type CatalogKind = 'stt-model' | 'tts-model' | 'tts-voice' | 'ai-model'

export interface CatalogQuery {
  kind: CatalogKind
  /** Limit to one provider (needed for 'tts-voice'). Omit = all providers. */
  provider?: string
  /** For 'tts-voice': voices of this model. */
  model?: string
  /** True = bypass any cache and reload from the provider / CLI (picker "Refresh"). */
  refresh?: boolean
}

/* ----------------------------------------------------- main-side services */

/** App commands. Same names as the CLI flags (`--toggle-stt`, ...). */
export type CommandId = 'toggle-stt' | 'toggle-tts' | 'stop'

/** Flags a second instance forwards to the running one (Wayland GNOME shortcuts). */
export const COMMAND_FLAGS: Record<CommandId, string> = {
  'toggle-stt': '--toggle-stt',
  'toggle-tts': '--toggle-tts',
  stop: '--stop',
}

/**
 * Shortcut slots. 'esc' = bare Escape, registered only while reading or dictating
 * (Esc cancels a dictation first, else stops the read).
 * 'stop' = the fallback stop shortcut (Settings.tts.stopShortcut).
 * Both run the 'stop' command (on Wayland: GNOME binding -> `voice-control --stop`).
 */
export type ShortcutId = 'toggle-stt' | 'toggle-tts' | 'esc' | 'stop'

/** Lane C: shortcuts, selection, insert. One impl per session type. */
export interface Platform {
  /**
   * Called once by main before any registerShortcut. Wayland: remove stale
   * bindings left by a crash (e.g. a bare Escape -> --stop).
   */
  init(): Promise<void>
  /** Called by main on quit and on SIGTERM/SIGINT: remove every binding this app added. */
  dispose(): Promise<void>
  /**
   * Single dispatch path: main always passes `onPress = () => emitCommand(cmd)`
   * and handles commands only via the command bus (main/commands.ts).
   * X11/mac: call onPress from the key grab. Wayland: only write the GNOME
   * binding that runs `voice-control --<cmd>`; the 2nd instance's flag reaches
   * the bus via main's second-instance handler. Wayland must NOT call onPress
   * and must NOT subscribe to the bus (that would fire the command twice).
   */
  registerShortcut(id: ShortcutId, accel: Accelerator, onPress: () => void): Promise<void>
  unregisterShortcut(id: ShortcutId): Promise<void>
  /**
   * Settings shortcut recorder: true = temporarily release every registered
   * shortcut so an already-bound combo can be recorded; false = restore them.
   */
  pauseShortcuts(paused: boolean): Promise<void>
  readSelection(): Promise<string>
  pasteText(text: string): Promise<void>
  /** Sends only the paste key (no clipboard work). Used by type-as-you-go per-turn paste. */
  pasteKey(): Promise<void>
  typeText(text: string): Promise<void>
}

export interface SttOptions {
  /** Unused (pass '') for provider 'sherpa'. */
  apiKey: string
  model: string
  /** Default 'deepgram'. 'sherpa' = local Parakeet; `model` is the preset id. */
  provider?: SttProviderId
}

/** One dictation. */
export interface SttSession {
  /** Mic PCM (16 kHz s16le mono). */
  push(pcm: Pcm): void
  /** Called once per finished turn (Deepgram Flux EndOfTurn) with its final text. */
  onTurn(cb: (finalText: string) => void): void
  /** Called once if the stream fails (connect, auth, socket). finish() then rejects. */
  onError(cb: (err: Error) => void): void
  /** Ends the audio; resolves with the full transcript. Rejects on error or cancel. */
  finish(): Promise<string>
  /** Drops the session at once (Esc / stop): no more turns, finish() rejects. */
  cancel(): void
}

/** Lane D. */
export interface SttService {
  start(opts: SttOptions): SttSession
}

export interface CleanupOptions {
  model: string
  /** If the model does not support this level, the engine uses the model's lowest level. */
  reasoning: ReasoningLevel
  /** CLAUDE_CONFIG_DIR / CODEX_HOME; '' = CLI default. */
  configDir: string
  fillers: boolean
  backtrack: boolean
  prompt: string
  /** Abort = stop the CLI call; clean() then rejects with an AbortError. */
  signal?: AbortSignal
}

/** Lanes D (Claude) and G (Codex). */
export interface CleanupEngine {
  /** Rejects on CLI errors (not found, not logged in, timeout) and on abort. */
  clean(text: string, opts: CleanupOptions): Promise<string>
  listModels(configDir: string): Promise<CatalogItem[]>
  /** True when the CLI is installed and logged in for this config folder. */
  detect(configDir: string): Promise<boolean>
}

export interface TtsOptions {
  /** Unused (pass '') for provider 'sherpa'. */
  apiKey: string
  model: string
  /** Default 'cartesia'. 'sherpa' = local Piper/Kokoro; `voice` is the preset id. */
  provider?: TtsProviderId
  voice: string
  speed: number
  /** Abort = same as cancel() for this utterance; iteration ends with an AbortError. */
  signal?: AbortSignal
}

/**
 * PCM chunks of one utterance, plus the rate the provider streams at.
 * Provider errors are thrown from the iterator.
 */
export interface TtsStream extends AsyncIterable<Pcm> {
  /** Sample rate of this stream's PCM (per provider/model; Cartesia and ElevenLabs 24000). */
  readonly sampleRate: number
}

/** Lane E. */
export interface TtsService {
  speak(text: string, opts: TtsOptions): TtsStream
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
  /** True when keys are stored with a weak backend (no system keyring). */
  keysWeak(): Promise<boolean>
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
  keysWeak: 'keys:weak',
  settingsChanged: 'settings:changed',
  modelsProgress: 'models:progress',
  sttMic: 'stt:mic',
  ttsPlayback: 'tts:playback',
  aiDetect: 'ai:detect',
  cleanupTest: 'cleanup:test',
  dialogPickFolder: 'dialog:pick-folder',
  shortcutsPause: 'shortcuts:pause',
  modelsDownload: 'models:download',
  modelsCancel: 'models:cancel',
  holdStatus: 'hold:status',
  pillScale: 'pill:scale',
} as const

/** Hold-to-talk binding status. `reason` is non-null only when hold mode is chosen but fell back to toggle. */
export interface HoldStatus {
  active: boolean
  reason: string | null
  /** True when the press-to-toggle fallback also failed to register: the shortcut does nothing. */
  toggleFailed?: boolean
}

/** Settings "Detected" chip / "Re-check" (row 18). Main calls engines[cli].detect(configDir). */
export interface AiDetectRequest {
  cli: AiCli
  /** '' = CLI default folder. */
  configDir: string
}

/** Clean-up tab "Run test": cleans `text` with the saved AI + clean-up settings. Rejects on error. */
export interface CleanupTestRequest {
  text: string
}

/** Settings "Browse": native folder dialog (sandboxed renderer cannot get paths). */
export interface PickFolderRequest {
  title?: string
  /** Start folder; '' or omitted = home. */
  defaultPath?: string
}

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

export type TtsControl = 'pause' | 'resume' | 'stop'

/**
 * STT overlay -> main: mic lifecycle. The renderer starts the mic when
 * `stt:state` becomes 'listening' and stops it on any other state; 'stopped'
 * is sent after the last `stt:pcm` chunk, so main can then call finish().
 */
export interface SttMicEvent {
  state: 'started' | 'stopped' | 'error'
  message?: string
}

/**
 * TTS overlay -> main: player state. Audio streams in faster than it plays,
 * so only this tells main when reading really ends (remove the Esc binding,
 * decide pause vs new read on the next shortcut press).
 */
export interface TtsPlaybackEvent {
  state: 'playing' | 'paused' | 'ended' | 'stopped' | 'error'
  /** Played share of the utterance received so far, 0..1. */
  progress: number
  message?: string
}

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
  /** Broadcast to every window after a successful settings:set. */
  'settings:changed': Settings
  /** Local model download progress, to settings windows. */
  'models:progress': ModelProgress
  /** Hold-to-talk status change, to settings windows. */
  'hold:status': HoldStatus
}

/** renderer -> main fire-and-forget (ipcRenderer.send / ipcMain.on). */
export interface RendererToMain {
  'stt:pcm': Pcm
  'stt:mic': SttMicEvent
  /** Overlay UI asks main to pause / resume / stop (e.g. a click on the pill). */
  'tts:control': TtsControl
  'tts:playback': TtsPlaybackEvent
  /** Scroll on an overlay pill: the new pill scale. Main resizes both overlays and saves it. */
  'pill:scale': number
}

/** renderer -> main request/response (ipcRenderer.invoke / ipcMain.handle). */
export interface InvokeChannels {
  'settings:get': { req: void; res: Settings }
  'settings:set': { req: Settings; res: Settings }
  'catalog:list': { req: CatalogQuery; res: CatalogItem[] }
  'keys:set': { req: KeySetRequest; res: KeyStatus }
  'keys:status': { req: void; res: KeyStatus }
  /** true when stored keys are only weakly protected (Linux `basic_text` safeStorage backend). */
  'keys:weak': { req: void; res: boolean }
  'ai:detect': { req: AiDetectRequest; res: boolean }
  'cleanup:test': { req: CleanupTestRequest; res: string }
  /** Resolves with the chosen absolute folder, or null if cancelled. */
  'dialog:pick-folder': { req: PickFolderRequest; res: string | null }
  /** Shortcut recorder start (true) / end (false). Main calls platform.pauseShortcuts. */
  'shortcuts:pause': { req: boolean; res: void }
  /** Start a local model download; resolves when it ends (ok false = failed or cancelled). */
  'models:download': { req: ModelRequest; res: { ok: boolean; error?: string } }
  'models:cancel': { req: ModelRequest; res: { ok: boolean } }
  'hold:status': { req: void; res: HoldStatus }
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

/** Main passes `--vc-window=<WindowId>` via webPreferences.additionalArguments. */
export const WINDOW_ARG_PREFIX = '--vc-window='

/** Channels each window may use through `window.vc` (preload rejects the rest). */
export interface WindowScope {
  on: readonly (keyof MainToRenderer)[]
  send: readonly (keyof RendererToMain)[]
  invoke: readonly (keyof InvokeChannels)[]
}

export const WINDOW_SCOPES: Record<WindowId, WindowScope> = {
  'stt-overlay': {
    on: ['stt:state', 'settings:changed'],
    send: ['stt:pcm', 'stt:mic', 'pill:scale'],
    invoke: ['settings:get'],
  },
  'tts-overlay': {
    on: ['tts:state', 'tts:pcm', 'tts:control', 'settings:changed'],
    send: ['tts:control', 'tts:playback', 'pill:scale'],
    invoke: ['settings:get'],
  },
  settings: {
    on: ['settings:changed', 'models:progress', 'hold:status'],
    send: [],
    invoke: [
      'settings:get',
      'settings:set',
      'catalog:list',
      'keys:set',
      'keys:status',
      'keys:weak',
      'ai:detect',
      'cleanup:test',
      'dialog:pick-folder',
      'shortcuts:pause',
      'models:download',
      'models:cancel',
      'hold:status',
    ],
  },
}
