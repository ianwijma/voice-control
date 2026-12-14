// V3: one service for the local sherpa models (STT recogniser, TTS voices): status, download, cancel.
// The core (createDownloadsService) is Electron-free: modelsRoot, fetch and emit are injected, so it is unit-testable.
import { downloadPreset as downloadSttPreset, isInstalled as sttInstalled } from '@pva/stt-sherpa'
import {
  downloadPreset as downloadTtsPreset,
  isInstalled as ttsInstalled,
  presets as ttsPresets,
} from '@pva/tts-sherpa'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { ModelKind, ModelProgress, ModelStatus } from '../../shared/contracts'

/**
 * Where local models live: `VC_MODELS_DIR` (dev/test override) or `<userData>/models`, then `/stt` or `/tts`.
 * Electron is loaded lazily so the module stays importable from plain Node (tests).
 */
export function localModelsRoot(): string {
  return (
    process.env['VC_MODELS_DIR'] ||
    join((createRequire(import.meta.url)('electron') as typeof import('electron')).app.getPath('userData'), 'models')
  )
}

export function localModelDir(kind: ModelKind): string {
  return join(localModelsRoot(), kind)
}

/** The archive a model belongs to: Kokoro voices share one, everything else is its own. */
export function archiveOf(kind: ModelKind, id: string): string {
  if (kind === 'stt') return id
  return ttsPresets[id]?.dir ?? id
}
const archiveKey = (kind: ModelKind, id: string): string => `${kind}:${archiveOf(kind, id)}`

export interface DownloadsDeps {
  /** Models root; the service uses `<root>/stt` and `<root>/tts`. */
  modelsRoot: () => string
  fetch?: typeof globalThis.fetch
  emit: (progress: ModelProgress) => void
  /** Minimum ms between progress events of one download. Default 100 (10/s). */
  throttleMs?: number
  /** For tests: free bytes check. */
  freeBytes?: (dir: string) => Promise<number>
  stallMs?: number
}

export interface DownloadsService {
  status(kind: ModelKind, id: string): ModelStatus
  start(kind: ModelKind, id: string): Promise<void>
  cancel(kind: ModelKind, id: string): void
  modelDir(kind: ModelKind): string
}

interface Job {
  controller: AbortController
  pct: number
  /** Every model id that asked for this archive. */
  done: Promise<void>
}

export function createDownloadsService(deps: DownloadsDeps): DownloadsService {
  const jobs = new Map<string, Job>()
  const throttleMs = deps.throttleMs ?? 100
  const dir = (kind: ModelKind): string => {
    if (kind !== 'stt' && kind !== 'tts') throw new Error(`Unknown model kind "${String(kind)}"`)
    return join(deps.modelsRoot(), kind)
  }

  const installed = (kind: ModelKind, id: string): boolean =>
    kind === 'stt'
      ? isSttPreset(id) && sttInstalled(id, dir('stt'))
      : Object.hasOwn(ttsPresets, id) && ttsInstalled(id, dir('tts'))

  function status(kind: ModelKind, id: string): ModelStatus {
    const job = jobs.get(archiveKey(kind, id))
    if (job) return { downloading: true, pct: job.pct }
    return installed(kind, id) ? 'installed' : 'absent'
  }

  function start(kind: ModelKind, id: string): Promise<void> {
    try {
      dir(kind)
    } catch (e) {
      return Promise.reject(e)
    }
    const key = archiveKey(kind, id)
    const archive = archiveOf(kind, id)
    const running = jobs.get(key)
    if (running) return running.done // join the existing download
    if (kind === 'stt' ? !isSttPreset(id) : !Object.hasOwn(ttsPresets, id)) {
      return Promise.reject(new Error(`Unknown ${kind} model "${id}"`))
    }
    const controller = new AbortController()
    const job: Job = { controller, pct: 0, done: Promise.resolve() }
    let lastEmit = 0
    const emit = (phase: ModelProgress['phase'], archive_: string, state: ModelProgress['state'], force: boolean): void => {
      const now = Date.now()
      if (!force && now - lastEmit < throttleMs) return
      lastEmit = now
      deps.emit({ kind, id, archive: archive_, phase, pct: job.pct, state })
    }
    // Progress over all archives of the call: done/total of the current phase; unpack counts as the last 5 percent.
    const onProgress = (p: { phase: string; done: number; total?: number; archive: string }): void => {
      if (p.phase === 'check') return
      const frac = p.total && p.total > 0 ? Math.min(1, p.done / p.total) : 0
      const pct = p.phase === 'unpack' ? 95 + Math.round(frac * 5) : Math.round(frac * 95)
      job.pct = Math.max(job.pct, Math.min(100, pct))
      emit(p.phase === 'unpack' ? 'unpack' : 'download', archive, 'downloading', false)
    }
    const opts = {
      modelDir: dir(kind),
      signal: controller.signal,
      onProgress,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      ...(deps.freeBytes ? { freeBytes: deps.freeBytes } : {}),
      ...(deps.stallMs ? { stallMs: deps.stallMs } : {}),
    }
    emit('download', archive, 'downloading', true)
    job.done = (async () => {
      try {
        if (kind === 'stt') await downloadSttPreset(id, opts)
        else await downloadTtsPreset(id, opts)
        if (!installed(kind, id)) throw new Error('Download finished but the model files are missing')
        job.pct = 100
        jobs.delete(key)
        deps.emit({ kind, id, archive, phase: 'unpack', pct: 100, state: 'installed' })
      } catch (e) {
        jobs.delete(key)
        const cancelled = controller.signal.aborted
        deps.emit({
          kind,
          id,
          archive,
          phase: 'download',
          pct: 0,
          state: cancelled ? 'absent' : 'error',
          ...(cancelled ? {} : { error: e instanceof Error ? e.message : String(e) }),
        })
        if (!cancelled) throw e
      }
    })()
    jobs.set(key, job)
    return job.done
  }

  function cancel(kind: ModelKind, id: string): void {
    jobs.get(archiveKey(kind, id))?.controller.abort()
  }

  return { status, start, cancel, modelDir: dir }
}

function isSttPreset(id: string): id is 'parakeet-v2' {
  return id === 'parakeet-v2'
}
