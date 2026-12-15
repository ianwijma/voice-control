// Lane P1: Electron main entry (windows, tray, IPC, single instance). P3 replaces the command handlers.
import { dirname, join } from 'node:path'
import { cleanPartials } from '@pva/stt-sherpa'
import appIcons from 'virtual:app-icons'
import { fileURLToPath } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  screen,
  Tray,
  type OpenDialogOptions,
} from 'electron'
import {
  IPC,
  WINDOW_ARG_PREFIX,
  type AiDetectRequest,
  type CatalogQuery,
  type CleanupTestRequest,
  type CommandId,
  type PickFolderRequest,
  type KeySetRequest,
  type MainToRenderer,
  type ModelRequest,
  type Pcm,
  type RendererToMain,
  type Settings,
  type SttMicEvent,
  type TtsControl,
  type TtsPlaybackEvent,
  type WindowId,
} from '../shared/contracts'
import { clampPillScale, overlaySize } from '../shared/overlay-size'
import { emitCommand, onCommand, parseCommandFlags } from './commands'
import type { DevContext, DevTask } from './dev/types'
import { createOrchestrator, type Orchestrator } from './orchestrator'
import { createHoldShortcut, type HoldShortcut } from './platform/hold'
import { isExtractedAppImage, needsX11Relaunch, spawnX11Relaunch } from './platform/ozone'
import { createServices, type Services } from './services'
import { startedHidden } from './services/autostart'
import { warmLocalStt } from './services/stt'

const log = (msg: string): void => {
  console.log(`[vc] ${msg}`)
}

const here = dirname(fileURLToPath(import.meta.url))

// Tray: macOS wants 16 pt (32 px as the retina image). Linux tray hosts scale down, so they get one larger image.
function trayIcon(): Electron.NativeImage {
  if (process.platform !== 'darwin') return nativeImage.createFromDataURL(appIcons[48])
  const icon = nativeImage.createFromDataURL(appIcons[16])
  icon.addRepresentation({ scaleFactor: 2, dataURL: appIcons[32] })
  return icon
}

// Overlay window size: shared/overlay-size.ts (340 x 140 at pill scale 1).
const OVERLAY_BOTTOM_MARGIN = 24
const OVERLAY_IDS = ['stt-overlay', 'tts-overlay'] as const
/** Wait after the last scroll on a pill before the new scale is saved. */
const PILL_SCALE_SAVE_MS = 500

const webPreferencesFor = (id: WindowId) => ({
  preload: join(here, '../preload/index.cjs'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  additionalArguments: [WINDOW_ARG_PREFIX + id],
})

const windows = {} as Record<WindowId, BrowserWindow>
let tray: Tray | null = null
let services: Services | null = null
let orchestrator: Orchestrator | null = null
// Hold-to-talk key-down/key-up backend. Not created in dev-task mode.
let hold: HoldShortcut | null = null
let isQuitting = false
let disposeStarted = false
let disposeDone = false
// Until whenReady work finishes, second-instance requests are queued here.
let ready = false
const pending: Array<CommandId | 'settings'> = []

const DEV_TASKS = import.meta.glob<{ default: DevTask }>('./dev/*.ts')

function devTaskName(argv: string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    if (arg.startsWith('--dev-task=')) return arg.slice('--dev-task='.length)
    if (arg === '--dev-task') return argv[i + 1] ?? ''
  }
  return null
}

function devTaskArgs(argv: string[]): string[] {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    if (arg.startsWith('--dev-task=')) return argv.slice(i + 1)
    if (arg === '--dev-task') return argv.slice(i + 2)
  }
  return []
}

function devTaskNames(): string[] {
  return Object.keys(DEV_TASKS)
    .map((p) => p.replace(/^\.\/dev\//, '').replace(/\.ts$/, ''))
    .filter((n) => n !== 'types')
    .sort()
}

function loadPage(win: BrowserWindow, page: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(`${devUrl}/${page}/index.html`)
  else void win.loadFile(join(here, `../renderer/${page}/index.html`))
}

function createOverlay(id: WindowId, page: string, fromBottom: number, scale: number): BrowserWindow {
  const { width, height } = overlaySize(scale)
  const win = new BrowserWindow({
    width,
    height,
    frame: false,
    transparent: true,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    show: false,
    // macOS: a non-activating panel with visibleOnFullScreen floats over full-screen apps.
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: webPreferencesFor(id),
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(
    true,
    process.platform === 'darwin'
      ? { visibleOnFullScreen: true, skipTransformProcessType: true }
      : undefined,
  )
  const area = screen.getPrimaryDisplay().workArea
  win.setPosition(
    Math.round(area.x + (area.width - width) / 2),
    Math.round(area.y + area.height - height - fromBottom),
  )
  loadPage(win, page)
  return win
}

/** Resize an overlay for a new pill scale, keeping its centre where it is. The page zooms to the new size. */
function scaleOverlay(win: BrowserWindow, scale: number): void {
  if (win.isDestroyed()) return
  const b = win.getBounds()
  const { width, height } = overlaySize(scale)
  if (b.width === width && b.height === height) return
  // Linux pins a non-resizable window's min and max size to its current size, so setBounds alone would not resize it.
  win.setResizable(true)
  win.setBounds({
    x: Math.round(b.x + (b.width - width) / 2),
    y: Math.round(b.y + (b.height - height) / 2),
    width,
    height,
  })
  win.setResizable(false)
}

function showOverlay(win: BrowserWindow): void {
  win.showInactive()
  setTimeout(() => {
    if (!win.isDestroyed()) win.setAlwaysOnTop(true, 'screen-saver')
  }, 100)
}

function createSettingsWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 960,
    height: 680,
    show: false,
    // The window's own icon (Linux): shown where no installed .desktop entry matches, e.g. the AppImage or a run from source.
    icon: nativeImage.createFromDataURL(appIcons[256]),
    webPreferences: webPreferencesFor('settings'),
  })
  // Closing settings destroys it (recreated on demand). Do not cancel 'close':
  // Chromium's SIGTERM/SIGINT shutdown closes all windows and must not be blocked.
  loadPage(win, 'settings')
  return win
}

function showSettings(): void {
  if (isQuitting) return
  if (!ready) {
    // Windows may not exist yet: queue it, the ready flush shows settings.
    pending.push('settings')
    return
  }
  if (windows.settings.isDestroyed()) windows.settings = createSettingsWindow()
  const win = windows.settings
  win.show()
  // macOS: without a Dock icon the app is not activated by show(); bring settings to the front.
  if (process.platform === 'darwin') app.focus({ steal: true })
  win.focus()
}

function createTray(): void {
  tray = new Tray(trayIcon())
  tray.setToolTip('voice-control')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Settings', click: showSettings },
      { label: 'Quit', click: () => app.quit() },
    ]),
  )
  tray.on('click', showSettings)
}

function send<C extends keyof MainToRenderer>(
  id: WindowId,
  channel: C,
  payload: MainToRenderer[C],
): void {
  const win = windows[id]
  // Commands can arrive before the page has loaded.
  const go = (): void => win.webContents.send(channel, payload)
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', go)
  else go()
}

async function runDevTask(name: string, argv: string[]): Promise<void> {
  const svc = services as Services
  const ctx: DevContext = {
    services: svc,
    windows,
    showOverlay: (id) => showOverlay(windows[id]),
    send,
    onRenderer: (channel, cb) => {
      ipcMain.on(channel, (_e, payload: RendererToMain[typeof channel]) => cb(payload))
    },
    log: (msg) => log(`[task ${name}] ${msg}`),
    args: devTaskArgs(argv),
  }
  let keepOpen = false
  try {
    const key = `./dev/${name}.ts`
    const load = DEV_TASKS[key]
    if (!load) throw new Error(`unknown dev task: ${name}`)
    const mod = await load()
    keepOpen = (await mod.default(ctx)) === 'keep-open'
  } catch (err) {
    log(`dev task ${name} failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
  }
  if (!keepOpen) app.quit()
}

function main(): void {
  const taskName = devTaskName(process.argv)
  const isDevTask = taskName !== null

  // A dev task runs beside an already running app, so it skips the lock, unless
  // it passes --dev-lock (then 2nd-instance flags such as --toggle-stt reach it).
  const wantsLock = !isDevTask || process.argv.includes('--dev-lock')
  if (wantsLock && !app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  // Packaged build on Wayland: restart with --ozone-platform=x11 (the dev launcher does this in a shell script). Done
  // after the lock, so a second `voice-control --toggle-stt` still forwards to the running instance and exits above.
  const ozone = {
    isPackaged: app.isPackaged,
    platform: process.platform,
    sessionType: process.env['XDG_SESSION_TYPE'],
    argv: process.argv,
    env: process.env,
  }
  if (needsX11Relaunch(ozone)) {
    log('wayland session: restarting with --ozone-platform=x11')
    // The new process needs the lock. If it cannot be started, take the lock back and carry on in this one.
    app.releaseSingleInstanceLock()
    spawnX11Relaunch().then(
      () => app.exit(0),
      (err: unknown) => {
        log(`relaunch failed: ${err instanceof Error ? err.message : String(err)}; continuing without --ozone-platform=x11`)
        if (wantsLock && !app.requestSingleInstanceLock()) app.quit()
        else start()
      },
    )
    return
  }
  if (isExtractedAppImage(process.env) && needsX11Relaunch({ ...ozone, env: {} })) {
    log('wayland session: running from an extracted AppImage, not restarting with --ozone-platform=x11; pass it yourself')
  }
  start()
}

// Everything after the lock and the relaunch decision.
function start(): void {
  const taskName = devTaskName(process.argv)
  const isDevTask = taskName !== null
  app.on('second-instance', (_event, argv) => {
    const cmds = parseCommandFlags(argv)
    log(`second-instance: ${cmds.length > 0 ? cmds.join(',') : 'settings'}`)
    if (!ready) {
      pending.push(...(cmds.length > 0 ? cmds : (['settings'] as const)))
      return
    }
    if (cmds.length === 0) showSettings()
    else for (const id of cmds) emitCommand(id)
  })

  // Overlays are never closed by the user (frameless), so all windows closed
  // means Chromium is shutting down (SIGTERM/SIGINT): quit through before-quit.
  app.on('window-all-closed', () => app.quit())

  // platform.dispose() is lane C's cleanup hook. Quit waits for it (max 3 s).
  app.on('before-quit', (event) => {
    isQuitting = true
    if (disposeDone) return
    event.preventDefault()
    if (disposeStarted) return
    disposeStarted = true
    // Dev tasks never ran platform.init(), so they must not dispose either
    // (it would touch the running app's global bindings).
    const platform = isDevTask ? undefined : services?.platform
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000))
    // The orchestrator goes first: it stops reads/dictation and makes later shortcut
    // registrations no-ops, so nothing can re-bind Esc after the platform is gone.
    const shutdown = async (): Promise<void> => {
      await (orchestrator?.dispose() ?? Promise.resolve()).catch((err: unknown) =>
        log(`orchestrator.dispose failed: ${String(err)}`),
      )
      if (platform) await platform.dispose()
    }
    void Promise.race([shutdown(), timeout])
      .catch((err: unknown) => log(`platform.dispose failed: ${String(err)}`))
      .then(() => {
        disposeDone = true
        app.quit()
      })
  })
  app.on('will-quit', () => log('will-quit'))
  app.on('quit', (_e, code) => log(`quit ${code}`))
  process.on('SIGTERM', () => {
    log('SIGTERM')
    app.quit()
  })
  process.on('SIGINT', () => {
    log('SIGINT')
    app.quit()
  })

  void app.whenReady().then(async () => {
    // macOS: menu-bar only app (decision 49): no Dock icon, settings open from the tray menu.
    // Packaged builds also set LSUIElement (electron-builder.yml), so the Dock icon never flashes at launch.
    if (process.platform === 'darwin') app.dock?.hide()
    if (isDevTask && !devTaskNames().includes(taskName)) {
      log(`unknown dev task "${taskName}". Available: ${devTaskNames().join(', ')}`)
      app.exit(1)
      return
    }

    // Services built once, held for P3 wiring.
    services = createServices({
      onModelProgress: (p) => {
        const win = windows.settings
        if (win && !win.isDestroyed()) win.webContents.send(IPC.modelsProgress, p)
      },
    })
    const svc = services
    // Dev tasks run beside the real app: do not touch its global shortcut bindings.
    // A failing or hanging init must not block the windows or queued commands.
    if (!isDevTask) {
      // Real instance only (dev tasks run beside a live app): drop leftovers before any download IPC exists.
      for (const kind of ['stt', 'tts'] as const) {
        await cleanPartials(svc.downloads.modelDir(kind)).catch(() => {})
      }
      const timeout =new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 5000))
      try {
        const r = await Promise.race([svc.platform.init(), timeout])
        if (r === 'timeout') log('platform.init timed out after 5 s; continuing')
      } catch (err) {
        log(`platform.init failed: ${err instanceof Error ? err.message : String(err)}; continuing`)
      }
    }

    let pillScale = clampPillScale(
      await svc.settings.get().then(
        (s) => s.general.pillScale,
        () => 1,
      ),
    )
    windows['stt-overlay'] = createOverlay('stt-overlay', 'overlay-stt', OVERLAY_BOTTOM_MARGIN, pillScale)
    // TTS window sits directly above the STT window (no overlap).
    windows['tts-overlay'] = createOverlay(
      'tts-overlay',
      'overlay-tts',
      OVERLAY_BOTTOM_MARGIN + overlaySize(pillScale).height,
      pillScale,
    )
    windows.settings = createSettingsWindow()
    createTray()

    const applyPillScale = (raw: number): void => {
      pillScale = clampPillScale(raw)
      for (const id of OVERLAY_IDS) scaleOverlay(windows[id], pillScale)
    }
    // Scroll on a pill: resize both overlays at once, save when the scrolling stops.
    let pillSaveTimer: ReturnType<typeof setTimeout> | null = null
    const savePillScale = async (): Promise<void> => {
      const s = await svc.settings.get()
      if (s.general.pillScale === pillScale) return
      const saved = await svc.settings.set({ ...s, general: { ...s.general, pillScale } })
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IPC.settingsChanged, saved)
      orchestrator?.applySettings(saved)
    }
    ipcMain.on(IPC.pillScale, (_e, scale: unknown) => {
      if (typeof scale !== 'number') return
      applyPillScale(scale)
      if (pillSaveTimer) clearTimeout(pillSaveTimer)
      pillSaveTimer = setTimeout(() => {
        pillSaveTimer = null
        savePillScale().catch((err: unknown) => log(`saving the pill size failed: ${String(err)}`))
      }, PILL_SCALE_SAVE_MS)
    })

    ipcMain.handle(IPC.settingsGet, () => svc.settings.get())
    ipcMain.handle(IPC.settingsSet, async (_e, s: Settings) => {
      const saved = await svc.settings.set(s)
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IPC.settingsChanged, saved)
      }
      orchestrator?.applySettings(saved)
      warmLocalStt(saved)
      if (saved.general.pillScale !== pillScale) applyPillScale(saved.general.pillScale)
      // Saved either way; a failure shows in the settings status line.
      await svc.autostart.apply(saved.general.launchAtLogin).catch((err: unknown) => {
        log(`autostart failed: ${err instanceof Error ? err.message : String(err)}`)
        throw err
      })
      return saved
    })
    if (!isDevTask) {
      void svc.settings.get().then((s) => {
        warmLocalStt(s)
        // Installed app: refresh the start entry (e.g. the AppImage moved). Dev runs leave it alone, so a worktree
        // never repoints the real entry.
        if (app.isPackaged) {
          svc.autostart.apply(s.general.launchAtLogin).catch((err: unknown) => log(`autostart failed: ${String(err)}`))
        }
      }, () => {})
    }
    ipcMain.handle(IPC.catalogList, (_e, q: CatalogQuery) => svc.catalog.list(q))
    ipcMain.handle(IPC.keysSet, (_e, r: KeySetRequest) => svc.settings.setKey(r.provider, r.key))
    ipcMain.handle(IPC.keysStatus, () => svc.settings.keyStatus())
    ipcMain.handle(IPC.keysWeak, () => svc.settings.keysWeak())
    ipcMain.handle(IPC.holdStatus, () => orchestrator?.holdStatus() ?? { active: false, reason: null })
    ipcMain.handle(IPC.aiDetect, (_e, req: AiDetectRequest) =>
      svc.engines[req.cli].detect(req.configDir),
    )
    ipcMain.handle(IPC.cleanupTest, async (_e, req: CleanupTestRequest) => {
      const s = await svc.settings.get()
      return svc.engines[s.ai.cli].clean(req.text, {
        model: s.ai.model,
        reasoning: s.ai.reasoning,
        configDir: s.ai.configDir[s.ai.cli],
        fillers: s.cleanup.fillers,
        backtrack: s.cleanup.backtrack,
        prompt: s.cleanup.prompt,
      })
    })
    ipcMain.handle(IPC.dialogPickFolder, async (_e, req: PickFolderRequest) => {
      const options: OpenDialogOptions = {
        ...(req.title ? { title: req.title } : {}),
        defaultPath: req.defaultPath || app.getPath('home'),
        properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'],
      }
      const parent = windows.settings
      const result =
        parent && !parent.isDestroyed()
          ? await dialog.showOpenDialog(parent, options)
          : await dialog.showOpenDialog(options)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    })
    ipcMain.handle(IPC.shortcutsPause, async (_e, paused: boolean) => {
      // The hold binding is released too while the shortcut recorder is open.
      void hold?.pause(paused).catch((err: unknown) => log(`hold.pause failed: ${String(err)}`))
      return svc.platform.pauseShortcuts(paused)
    })
    ipcMain.handle(IPC.modelsDownload, async (_e, r: ModelRequest) => {
      try {
        await svc.downloads.start(r.kind, r.id)
        return { ok: svc.downloads.status(r.kind, r.id) === 'installed' }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    })
    ipcMain.handle(IPC.modelsCancel, (_e, r: ModelRequest) => {
      svc.downloads.cancel(r.kind, r.id)
      return { ok: true }
    })
    // P3 orchestration. Main is the only command-bus subscriber; in dev-task
    // mode the task is, so orchestrator and its IPC listeners are skipped there.
    if (!isDevTask) {
      hold = createHoldShortcut(log)
      const orch = createOrchestrator({
        services: svc,
        hold,
        windows,
        send,
        showOverlay: (id) => showOverlay(windows[id]),
        log,
        isOnline: () => net.isOnline(),
        onHoldStatus: (s) => {
          const win = windows.settings
          if (win && !win.isDestroyed()) win.webContents.send(IPC.holdStatus, s)
        },
      })
      orchestrator = orch
      ipcMain.on(IPC.sttPcm, (_e, pcm: Pcm) => orch.onSttPcm(pcm))
      ipcMain.on(IPC.sttMic, (_e, ev: SttMicEvent) => orch.onSttMic(ev))
      ipcMain.on(IPC.ttsControl, (_e, c: TtsControl) => orch.onTtsControl(c))
      ipcMain.on(IPC.ttsPlayback, (_e, ev: TtsPlaybackEvent) => orch.onTtsPlayback(ev))
      onCommand('toggle-stt', () => orch.command('toggle-stt'))
      onCommand('toggle-tts', () => orch.command('toggle-tts'))
      onCommand('stop', () => orch.command('stop'))
      void orch.start()
    }

    ready = true
    if (isDevTask) {
      pending.length = 0
      void runDevTask(taskName, process.argv)
      return
    }
    // Flush second-instance requests that arrived during startup, in order,
    // then the first-instance argv commands.
    const queued = pending.splice(0)
    const initial = parseCommandFlags(process.argv)
    const run = (id: CommandId | 'settings'): void => {
      if (id === 'settings') showSettings()
      else emitCommand(id)
    }
    for (const id of queued) run(id)
    for (const id of initial) run(id)
    // Started by the login entry: stay in the tray.
    if (queued.length === 0 && initial.length === 0 && !startedHidden(process.argv)) showSettings()
  })
}

main()
