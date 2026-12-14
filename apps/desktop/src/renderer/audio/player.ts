// Lane E: streaming PCM playback. Stub from P1.
import type { CreatePlayer } from '../boot/types'

export const createPlayer: CreatePlayer = (h) => {
  void h
  return { push: () => {}, control: () => {} }
}
