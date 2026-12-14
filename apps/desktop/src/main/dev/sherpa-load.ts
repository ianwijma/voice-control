// V3 risk spike: proves the native `sherpa-onnx-node` loads in Electron main. Run: pnpm task sherpa-load
import { createRequire } from 'node:module'
import type { DevTask } from './types'

export default (async (ctx) => {
  // createRequire keeps the bundler from touching the native package at all.
  const sherpa = createRequire(import.meta.url)('sherpa-onnx-node') as { version: string; onnxruntimeVersion: string }
  ctx.log(`sherpa-load electron=${process.versions.electron} sherpa-onnx-node=${sherpa.version} onnxruntime=${sherpa.onnxruntimeVersion}`)
}) satisfies DevTask
