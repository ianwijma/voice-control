// Favourites logic for the pickers. Pure (no DOM), so the main-process dev task can test it.
// Stored in `Settings.favourites` as a flat list of keys `kind:provider:id` (V5).

export type PickerKind = 'stt' | 'tts' | 'ai'

export const favKey = (kind: PickerKind, provider: string, id: string): string => `${kind}:${provider}:${id}`

/** Valid keys of one picker, as a Set (O(1) lookups for the ~1000 voices). Skips junk entries. */
export function favSet(list: readonly unknown[] | undefined, kind: PickerKind): Set<string> {
  const out = new Set<string>()
  const prefix = `${kind}:`
  for (const k of list ?? []) if (typeof k === 'string' && k.startsWith(prefix)) out.add(k)
  return out
}

/** Provider ids that have at least one favourite in this picker (only these lists need loading). */
export function favProviders(favs: ReadonlySet<string>, kind: PickerKind): Set<string> {
  const out = new Set<string>()
  const skip = kind.length + 1
  for (const k of favs) {
    const end = k.indexOf(':', skip)
    if (end > skip) out.add(k.slice(skip, end))
  }
  return out
}

/** New list with `key` added, or removed when present. Other pickers' keys are kept as they are. */
export function toggleFav(list: readonly string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key]
}
