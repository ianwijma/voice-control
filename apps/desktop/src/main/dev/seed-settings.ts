// V6: prepares a temp settings dir for a full-app smoke run. ALWAYS run with a temp --user-data-dir:
//   pnpm task seed-settings --user-data-dir=<tmp>   then start the app with the same --user-data-dir.
// Keys come from DEEPGRAM_API_KEY / CARTESIA_API_KEY / ELEVENLABS_API_KEY (never printed).
// VC_SEED_STT='{"mode":"hold","shortcut":"Ctrl+Alt+J"}' is merged into settings.stt,
// VC_SEED_TTS='{"shortcut":""}' into settings.tts (empty = no GNOME binding written during the smoke).
import type { KeyProvider } from '../../shared/contracts'
import type { DevTask } from './types'

const KEY_VARS: Record<KeyProvider, string> = {
  deepgram: 'DEEPGRAM_API_KEY',
  cartesia: 'CARTESIA_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
}

export default (async (ctx) => {
  if (!process.argv.some((a) => a.startsWith('--user-data-dir'))) {
    ctx.log('seed-settings: refusing to run without --user-data-dir (would touch the real settings)')
    return
  }
  const store = ctx.services.settings
  for (const p of Object.keys(KEY_VARS) as KeyProvider[]) {
    const v = process.env[KEY_VARS[p]]
    if (v) await store.setKey(p, v)
  }
  const s = await store.get()
  const stt = process.env['VC_SEED_STT']
  if (stt) Object.assign(s.stt, JSON.parse(stt) as Partial<typeof s.stt>)
  const tts = process.env['VC_SEED_TTS']
  if (tts) Object.assign(s.tts, JSON.parse(tts) as Partial<typeof s.tts>)
  await store.set(s)
  const k = await store.keyStatus()
  ctx.log(
    `seed-settings: stt.mode=${s.stt.mode} stt.shortcut=${s.stt.shortcut} tts.shortcut=${s.tts.shortcut || '(none)'} deepgram=${k.deepgram}`,
  )
}) satisfies DevTask
