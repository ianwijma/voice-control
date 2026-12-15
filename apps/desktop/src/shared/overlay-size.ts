/**
 * Overlay window size and pill scale (scroll on the pill to resize it).
 * Pure: main and the overlay renderers both import it.
 */

/** Window size at scale 1: the 260x64 pill plus room for its shadow (40 px sides, 30 px top, 46 px bottom). */
export const OVERLAY_WIDTH = 340
export const OVERLAY_HEIGHT = 140

export const PILL_SCALE_MIN = 0.5
export const PILL_SCALE_MAX = 2

/** Clamp to the allowed range and round to 2 decimals. Non-numbers become 1. */
export function clampPillScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  const s = Math.min(PILL_SCALE_MAX, Math.max(PILL_SCALE_MIN, scale))
  return Math.round(s * 100) / 100
}

/** Overlay window size for a pill scale. */
export function overlaySize(scale: number): { width: number; height: number } {
  return { width: Math.round(OVERLAY_WIDTH * scale), height: Math.round(OVERLAY_HEIGHT * scale) }
}
