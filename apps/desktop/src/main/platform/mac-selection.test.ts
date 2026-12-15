import { describe, expect, it } from 'vitest'
import { copySelection, MODIFIER_MASK, WAIT_MODIFIERS_JXA, type SelectionDeps } from './mac-selection'

const CMD = 1 << 20

function fake(wait: () => Promise<string>, copied = 'selected text') {
  const calls: string[] = []
  const logs: string[] = []
  let board = 'user clipboard'
  const deps: SelectionDeps = {
    runModifierWait: async () => {
      calls.push('wait')
      return wait()
    },
    writeClipboard: async (t) => {
      calls.push(`write ${t}`)
      board = t
    },
    readClipboard: async () => board,
    sendCopy: async () => {
      calls.push('cmd+c')
      board = copied
    },
    sleep: async () => {},
    newSentinel: () => 'SENTINEL',
    log: (m) => logs.push(m),
  }
  return { deps, calls, logs }
}

describe('copySelection (macOS)', () => {
  it('waits for the keys, then sets the sentinel and sends Cmd+C', async () => {
    const f = fake(async () => 'clear\n')
    await expect(copySelection(f.deps)).resolves.toBe('selected text')
    expect(f.calls).toEqual(['wait', 'write SENTINEL', 'cmd+c'])
  })

  it('keys still held after the timeout: no sentinel, no Cmd+C, clear error', async () => {
    const f = fake(async () => 'held\n')
    await expect(copySelection(f.deps)).rejects.toThrow(/still held after 1 s/)
    expect(f.calls).toEqual(['wait'])
    expect(f.logs.join('\n')).toMatch(/still held/)
  })

  it('helper error (osascript fails or times out): no sentinel, no Cmd+C', async () => {
    const f = fake(async () => {
      throw new Error('osascript: timed out')
    })
    await expect(copySelection(f.deps)).rejects.toThrow(/cannot check the shortcut keys.*timed out.*no copy sent/)
    expect(f.calls).toEqual(['wait'])
  })

  it('unexpected helper output: no Cmd+C', async () => {
    const f = fake(async () => '')
    await expect(copySelection(f.deps)).rejects.toThrow(/unexpected key check result/)
    expect(f.calls).toEqual(['wait'])
  })

  it('nothing copied (no selection): returns empty text', async () => {
    const f = fake(async () => 'clear', 'SENTINEL')
    let t = 0
    f.deps.now = () => (t += 100)
    await expect(copySelection(f.deps)).resolves.toBe('')
  })
})

describe('WAIT_MODIFIERS_JXA', () => {
  it('Cmd held counts as held (Command bit in the mask), with Shift, Control and Option', () => {
    expect(MODIFIER_MASK & CMD).toBe(CMD)
    for (const bit of [17, 18, 19]) expect(MODIFIER_MASK & (1 << bit)).toBe(1 << bit)
    expect(WAIT_MODIFIERS_JXA).toContain(`const mask = ${MODIFIER_MASK};`)
  })

  it('ends with the clear/held result that osascript prints', () => {
    expect(WAIT_MODIFIERS_JXA.trim().split('\n').at(-1)).toBe("($.NSEvent.modifierFlags & mask) === 0 ? 'clear' : 'held'")
  })
})
