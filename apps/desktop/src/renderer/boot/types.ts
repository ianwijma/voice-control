// P1: renderer-side contract between the overlay boot files (P1), the UI (lane A),
// the mic (lane D) and the player (lane E). Frozen with shared/contracts.ts.
//
// Data flow (all inside one overlay renderer; main only sees IPC):
//   STT: main --stt:state--> boot -> view.setState; 'listening' -> startMic()
//        mic.onChunk -> boot --stt:pcm--> main;  mic.onLevel -> view.setLevel
//        other state -> handle.stop() (resolves after the last onChunk) -> --stt:mic stopped-->
//   TTS: main --tts:pcm--> boot -> player.push;  main --tts:control--> player.control
//        player.onState -> boot --tts:playback--> main and view.setProgress
//        player.onLevel -> view.setLevel;  view.onControl (unused: the pill has no click action) --tts:control--> main
//   Both: accent from settings:get and settings:changed -> view.setAccent
//         view.onScale (scroll on the pill) --pill:scale--> main, which resizes both windows
import type {
  Accent,
  Pcm,
  SttOverlayState,
  TtsControl,
  TtsOverlayState,
  TtsPcmChunk,
  TtsPlaybackEvent,
} from '../../shared/contracts'

/* ------------------------------------------------------------ lane D: mic */

export interface MicHandlers {
  /** 16 kHz s16le mono PCM, roughly 20-100 ms per chunk. */
  onChunk(pcm: Pcm): void
  /** Input level 0..1, ~30-60 times per second. Drives the STT wave. */
  onLevel(level: number): void
  /** Capture failed after start (device lost, permission revoked). */
  onError(err: Error): void
}

export interface MicHandle {
  /** Stops capture; resolves after the final onChunk call. */
  stop(): Promise<void>
}

/** Rejects if the mic cannot start (no device, permission denied). */
export type StartMic = (handlers: MicHandlers) => Promise<MicHandle>

/* --------------------------------------------------------- lane E: player */

export interface PlayerHandlers {
  /**
   * Playback state + progress. 'playing' is re-sent as progress moves (a few
   * times per second); 'ended' after the last sample of a chunk marked `end`
   * has played; 'stopped' after control('stop').
   */
  onState(ev: TtsPlaybackEvent): void
  /** Output level 0..1, ~30-60 times per second. Drives the TTS wave. */
  onLevel(level: number): void
}

export interface Player {
  /** Queue PCM. A chunk after 'ended'/'stopped' starts a new utterance. */
  push(chunk: TtsPcmChunk): void
  control(c: TtsControl): void
}

export type CreatePlayer = (handlers: PlayerHandlers) => Player

/* ------------------------------------------------------------- lane A: UI */

export interface SttOverlayView {
  setState(s: SttOverlayState): void
  setLevel(level: number): void
  setAccent(accent: Accent): void
  /** Scroll on the pill: the new pill scale. Boot forwards it to main (pill:scale). */
  onScale(cb: (scale: number) => void): void
}

export interface TtsOverlayView {
  setState(s: TtsOverlayState): void
  setLevel(level: number): void
  /** 0..1 */
  setProgress(progress: number): void
  setAccent(accent: Accent): void
  /** Pill clicks (pause / resume / stop). Boot forwards them to main. */
  onControl(cb: (c: TtsControl) => void): void
  /** Scroll on the pill: the new pill scale. Boot forwards it to main (pill:scale). */
  onScale(cb: (scale: number) => void): void
}

/** `root` is document.body; the view owns everything inside it. */
export type MountSttOverlay = (root: HTMLElement) => SttOverlayView
export type MountTtsOverlay = (root: HTMLElement) => TtsOverlayView
