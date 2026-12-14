// V5: favourites logic + persistence check. Run: pnpm task favourites
// Pure picker logic, then a save -> "restart" (new store on the same temp dir) -> read round trip.
// Uses a temp settings dir; the real settings file is never touched.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS } from '../../shared/contracts'
import { favKey, favProviders, favSet, toggleFav } from '../../renderer/settings/picker-favourites'
import { createSettingsStore } from '../services/settings'
import type { DevTask } from './types'

function check(name: string, ok: boolean): void {
  if (!ok) throw new Error(`FAIL ${name}`)
}

export default (async (ctx) => {
  // logic
  const v = favKey('tts', 'cartesia', 'voice:1')
  const m = favKey('ai', 'claude', 'haiku')
  let list = toggleFav([], v)
  list = toggleFav(list, m)
  check('toggle adds', list.length === 2)
  check('toggle removes', toggleFav(list, v).join() === m)
  check('toggle keeps other kinds', toggleFav(list, v).includes(m))
  check('set is per kind', favSet(list, 'tts').size === 1 && favSet(list, 'ai').has(m) && favSet(list, 'stt').size === 0)
  check('junk skipped', favSet([1, null, 'x', v] as unknown[], 'tts').size === 1)
  check('providers (id with colon)', [...favProviders(favSet(list, 'tts'), 'tts')].join() === 'cartesia')
  const big = Array.from({ length: 1000 }, (_, i) => favKey('tts', 'cartesia', `v${i}`))
  const t0 = performance.now()
  const bigSet = favSet(big, 'tts')
  for (const k of big) bigSet.has(k)
  check('1000 voices fast', performance.now() - t0 < 50)
  ctx.log('favourites logic ok')

  // persistence
  const dir = await mkdtemp(join(tmpdir(), 'vc-fav-'))
  try {
    const a = createSettingsStore({ dir })
    check('default empty', (await a.get()).favourites.length === 0)
    await a.set({ ...DEFAULT_SETTINGS, favourites: list })
    const b = createSettingsStore({ dir }) // new store = app restart
    const back = (await b.get()).favourites
    check('survives restart', back.length === 2 && back.includes(v) && back.includes(m))
    ctx.log('favourites persistence ok')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}) satisfies DevTask
