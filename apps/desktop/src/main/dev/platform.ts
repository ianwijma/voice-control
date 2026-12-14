// Lane C: platform dev task. Stub from P1. Run: pnpm task platform --dev-lock
// Note: platform.init/dispose are not run for tasks; a task that registers shortcuts
// must unregister them itself.
// Receiving GNOME shortcuts (`voice-control --toggle-stt`): quit the real app first,
// then run with `--dev-lock`. The task then holds the single-instance lock, so the
// 2nd instance's flag reaches this process and is emitted on the command bus:
// subscribe with `onCommand('toggle-stt', ...)` from ../commands.
import type { DevTask } from './types'

export default (async (ctx) => {
  ctx.log('C dev task: stub')
}) satisfies DevTask
