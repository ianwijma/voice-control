// Lane P1: proves @pva/* are bundled and third-party deps stay external. Run: pnpm task bundle-check
import { createRequire } from 'node:module'
import { loadClaudeSdk } from '@pva/agent-claude-code'
import { chunkClauses } from '@pva/core'
import { layer as sttLayer } from '@pva/stt-deepgram'
import { layer as ttsLayer } from '@pva/tts-cartesia'
import type { DevTask } from './types'

export default (async (ctx) => {
  ctx.log(`bundle-check @pva/core chunkClauses: ${typeof chunkClauses}`)
  ctx.log(`bundle-check @pva/stt-deepgram layer: ${typeof sttLayer}`)
  ctx.log(`bundle-check @pva/tts-cartesia layer: ${typeof ttsLayer}`)
  ctx.log(`bundle-check @pva/agent-claude-code loadClaudeSdk: ${typeof loadClaudeSdk}`)
  ctx.log(`bundle-check uiohook-napi uIOhook: ${typeof (createRequire(import.meta.url)('uiohook-napi') as { uIOhook: unknown }).uIOhook}`)
}) satisfies DevTask
