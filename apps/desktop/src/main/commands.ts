// Lane P1: tiny command bus (CLI flags / shortcuts -> handlers). Stub from P1.
import { COMMAND_FLAGS, type CommandId } from '../shared/contracts'

const handlers = new Map<CommandId, Set<() => void>>()

export function onCommand(id: CommandId, cb: () => void): () => void {
  let set = handlers.get(id)
  if (!set) {
    set = new Set()
    handlers.set(id, set)
  }
  set.add(cb)
  return () => {
    set.delete(cb)
  }
}

export function emitCommand(id: CommandId): void {
  for (const cb of handlers.get(id) ?? []) cb()
}

export function parseCommandFlags(argv: string[]): CommandId[] {
  const ids = Object.keys(COMMAND_FLAGS) as CommandId[]
  const found: CommandId[] = []
  for (const arg of argv) {
    const id = ids.find((i) => COMMAND_FLAGS[i] === arg)
    if (id) found.push(id)
  }
  return found
}
