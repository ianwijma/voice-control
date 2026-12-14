// Lane P1: Electron main entry (windows, tray, IPC, single instance). P3 replaces the command handlers.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, Tray } from 'electron'
import {
  IPC,
  type KeySetRequest,
  type CatalogQuery,
  type Settings,
  type SttOverlayState,
  type TtsControl,
  type TtsOverlayState,
  type WindowId,
} from '../shared/contracts'
import { emitCommand, onCommand, parseCommandFlags } from './commands'
import { createPlatform } from './platform'
import { createCatalogService } from './services/catalog'
import { createClaudeCleanup } from './services/cleanup-claude'
import { createCodexCleanup } from './services/cleanup-codex'
import { createSettingsStore } from './services/settings'
import { createSttService } from './services/stt'
import { createTtsService } from './services/tts'

const log = (msg: string): void => {
  console.log(`[vc] ${msg}`)
}

const here = dirname(fileURLToPath(import.meta.url))

// Tiny solid-colour PNG, resized to 16x16 for the tray (no icon file shipped yet).
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const webPreferences = {
  preload: join(here, '../preload/index.cjs'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
}

const windows = {} as Record<WindowId, BrowserWindow>
let tray: Tray | null = null

function loadPage(win: BrowserWindow, page: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(`${devUrl}/${page}/index.html`)
  else void win.loadFile(join(here, `../renderer/${page}/index.html`))
}

function createOverlay(page: string, fromBottom: number): BrowserWindow {
  const width = 320
  const height = 80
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
    webPreferences,
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true)
  const area = screen.getPrimaryDisplay().workArea
  win.setPosition(
    Math.round(area.x + (area.width - width) / 2),
    Math.round(area.y + area.height - height - fromBottom),
  )
  loadPage(win, page)
  return win
}

function showOverlay(win: BrowserWindow): void {
  win.showInactive()
  setTimeout(() => {
    if (!win.isDestroyed()) win.setAlwaysOnTop(true, 'screen-saver')
  }, 100)
}

function createSettingsWindow(): BrowserWindow {
  const win = new BrowserWindow({ width: 960, height: 680, show: false, webPreferences })
  win.on('close', (e) => {
    if (isQuitting) return
    e.preventDefault()
    win.hide()
  })
  loadPage(win, 'settings')
  return win
}

function showSettings(): void {
  const win = windows.settings
  win.show()
  win.focus()
}

let isQuitting = false

function createTray(): void {
  const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL).resize({ width: 16, height: 16 })
  tray = new Tray(icon)
  tray.setToolTip('voice-control')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Settings', click: showSettings },
      { label: 'Quit', click: () => app.quit() },
    ]),
  )
  tray.on('click', showSettings)
}

function main(): void {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  app.on('second-instance', (_event, argv) => {
    const cmds = parseCommandFlags(argv)
    log(`second-instance: ${cmds.length > 0 ? cmds.join(',') : 'settings'}`)
    if (cmds.length === 0) showSettings()
    else for (const id of cmds) emitCommand(id)
  })

  // Tray-style app: stay alive with every window hidden.
  app.on('window-all-closed', () => {})

  // Lane C will hook Esc / shortcut cleanup here later.
  app.on('before-quit', () => {
    isQuitting = true
  })
  process.on('SIGTERM', () => app.quit())
  process.on('SIGINT', () => app.quit())

  void app.whenReady().then(() => {
    // Services built once, held for P3 wiring.
    const settings = createSettingsStore()
    const engines = { claude: createClaudeCleanup(), codex: createCodexCleanup() }
    const services = {
      platform: createPlatform(),
      stt: createSttService(),
      engines,
      tts: createTtsService(),
      settings,
      catalog: createCatalogService({ settings, engines }),
    }
    void services.platform
    void services.stt
    void services.tts

    windows['stt-overlay'] = createOverlay('overlay-stt', 48)
    windows['tts-overlay'] = createOverlay('overlay-tts', 140)
    windows.settings = createSettingsWindow()
    createTray()

    ipcMain.handle(IPC.settingsGet, () => services.settings.get())
    ipcMain.handle(IPC.settingsSet, (_e, s: Settings) => services.settings.set(s))
    ipcMain.handle(IPC.catalogList, (_e, q: CatalogQuery) => services.catalog.list(q))
    ipcMain.handle(IPC.keysSet, (_e, r: KeySetRequest) => services.settings.setKey(r.provider, r.key))
    ipcMain.handle(IPC.keysStatus, () => services.settings.keyStatus())
    ipcMain.on(IPC.sttPcm, () => {
      // P3
    })
    ipcMain.on(IPC.ttsControl, (_e, _c: TtsControl) => {
      // P3
    })

    // P1 command handlers (P3 replaces them).
    const toggle = (id: WindowId, channel: string, shown: unknown, hidden: unknown): void => {
      const win = windows[id]
      const show = !win.isVisible()
      if (show) showOverlay(win)
      else win.hide()
      // First-instance commands can arrive before the page has loaded.
      const send = (): void => win.webContents.send(channel, show ? shown : hidden)
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
      else send()
      log(`command ${id === 'stt-overlay' ? 'toggle-stt' : 'toggle-tts'} -> ${id} visible=${show}`)
    }
    onCommand('toggle-stt', () => {
      const listening: SttOverlayState = { state: 'listening', level: 0 }
      const hidden: SttOverlayState = { state: 'hidden', level: 0 }
      toggle('stt-overlay', IPC.sttState, listening, hidden)
    })
    onCommand('toggle-tts', () => {
      const speaking: TtsOverlayState = { state: 'speaking', level: 0, progress: 0 }
      const hidden: TtsOverlayState = { state: 'hidden', level: 0, progress: 0 }
      toggle('tts-overlay', IPC.ttsState, speaking, hidden)
    })
    onCommand('stop', () => {
      windows['stt-overlay'].hide()
      windows['tts-overlay'].hide()
      log('command stop -> stt-overlay visible=false')
    })

    const initial = parseCommandFlags(process.argv)
    if (initial.length > 0) for (const id of initial) emitCommand(id)
    else showSettings()
  })
}

main()
