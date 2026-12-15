import { describe, expect, it } from 'vitest'
import { clampPillScale, overlaySize, PILL_SCALE_MAX, PILL_SCALE_MIN } from './overlay-size'

describe('pill scale', () => {
  it('clamps to the range and rounds to 2 decimals', () => {
    expect(clampPillScale(0.1)).toBe(PILL_SCALE_MIN)
    expect(clampPillScale(9)).toBe(PILL_SCALE_MAX)
    expect(clampPillScale(0.8349)).toBe(0.83)
    expect(clampPillScale(Number.NaN)).toBe(1)
  })
  it('scales the overlay window', () => {
    expect(overlaySize(1)).toEqual({ width: 340, height: 140 })
    expect(overlaySize(0.5)).toEqual({ width: 170, height: 70 })
  })
})
