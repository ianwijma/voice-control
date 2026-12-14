// Lane C: run fn, then put the user's previous clipboard text back.
// Text only: images and rich formats on the clipboard are NOT preserved.
import { clipboard } from 'electron'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// Promise-chain mutex: each call saves, runs and restores before the next starts.
let queue: Promise<unknown> = Promise.resolve()

export function withClipboard<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(() => swap(fn))
  // A failing call must not block the queue.
  queue = run.catch(() => undefined)
  return run
}

async function swap<T>(fn: () => Promise<T>): Promise<T> {
  const old = await clipboard.readText()
  try {
    return await fn()
  } finally {
    await clipboard.writeText(old)
    await sleep(100)
    for (let i = 0; i < 3 && (await clipboard.readText()) !== old; i++) {
      await sleep(300)
      await clipboard.writeText(old)
      await sleep(100)
    }
  }
}
