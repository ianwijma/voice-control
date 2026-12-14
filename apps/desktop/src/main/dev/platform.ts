// Lane C: platform dev task. Stub from P1. Run: pnpm task platform
// Note: platform.init/dispose are not run for tasks; a task that registers shortcuts
// must unregister them itself.
import type { DevTask } from './types'

export default (async (ctx) => {
  ctx.log('C dev task: stub')
}) satisfies DevTask
