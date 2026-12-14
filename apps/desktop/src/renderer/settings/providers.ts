// Provider labels and catalog helpers shared by the three pickers.
import type { CatalogQuery } from '../../shared/contracts'
import { isKeyProvider, keyStatus, keysLoaded } from './keys'
import type { Notice, Row } from './picker'

const INFO: Record<string, readonly [badge: string, name: string]> = {
  deepgram: ['Dg', 'Deepgram'],
  sherpa: ['PC', 'On this machine'],
  macos: ['Mac', 'macOS voice'],
  cartesia: ['Ca', 'Cartesia'],
  elevenlabs: ['EL', 'ElevenLabs'],
  claude: ['Cl', 'Claude'],
  codex: ['Cx', 'Codex'],
}

export function providerBadge(id: string): string {
  return INFO[id]?.[0] ?? id.slice(0, 2)
}

export function providerName(id: string): string {
  return INFO[id]?.[1] ?? id
}

/** `base` first, then any other provider seen in the catalog. */
export function railOrder(base: string[], seen: Iterable<string>): string[] {
  const out = [...base]
  for (const p of seen) if (!out.includes(p)) out.push(p)
  return out
}

export function groupByProvider(items: Row[]): Record<string, Row[]> {
  const out: Record<string, Row[]> = {}
  for (const item of items) (out[item.provider] ??= []).push(item)
  return out
}

export function catalog(query: CatalogQuery, refresh: boolean): Promise<Row[]> {
  return window.vc.invoke('catalog:list', refresh ? { ...query, refresh: true } : query)
}

/** "No key yet" notice for key-based providers; null when usable. `keysId` = the keys box to open. */
export function missingKeyNotice(provider: string, keysId: string): Notice | null {
  if (!isKeyProvider(provider) || !keysLoaded() || keyStatus()[provider]) return null
  return {
    title: `No ${providerName(provider)} key yet`,
    body: `Add a ${providerName(provider)} API key to use this provider.`,
    link: 'Open Provider keys >',
    go: keysId,
  }
}

export function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
