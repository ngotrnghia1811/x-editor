import type { DiscoveredHub } from "./discovery-packet"

// Syncthing-style cache life, per ADR Decision 3: 3 times the 30 second
// announce interval `packages/hub/src/discovery.ts` uses.
export const DISCOVERY_CACHE_EXPIRY_MS = 90000

export interface HubDiscoveryCacheOptions {
  // Fires with the current full list every time an entry is added,
  // refreshed, or expires. `hub-discovery.ts` wires this straight to an
  // IPC push, so the renderer's discovered-hub list stays live with no
  // polling of its own.
  onChange?: (hubs: DiscoveredHub[]) => void
}

// One entry, one timer. A hub that keeps announcing every 30 seconds
// never expires, because each `upsert` for the same `hubId` clears the
// previous timer before it starts a fresh 90 second one. Real `setTimeout`
// and `clearTimeout`, not a periodic sweep, so a test can drive this with
// `vi.useFakeTimers()` and assert the exact expiry boundary with no real
// waiting.
export class HubDiscoveryCache {
  private readonly entries = new Map<string, DiscoveredHub>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly onChange: (hubs: DiscoveredHub[]) => void

  constructor(options: HubDiscoveryCacheOptions = {}) {
    this.onChange = options.onChange ?? ((): void => {})
  }

  upsert(hub: DiscoveredHub): void {
    const existingTimer = this.timers.get(hub.hubId)
    if (existingTimer) clearTimeout(existingTimer)

    this.entries.set(hub.hubId, hub)
    const timer = setTimeout(() => {
      this.entries.delete(hub.hubId)
      this.timers.delete(hub.hubId)
      this.onChange(this.list())
    }, DISCOVERY_CACHE_EXPIRY_MS)
    this.timers.set(hub.hubId, timer)

    this.onChange(this.list())
  }

  list(): DiscoveredHub[] {
    return Array.from(this.entries.values())
  }

  // Releases every pending timer. `hub-discovery.ts` calls this when the
  // app quits, so a stale timer never fires against a cache nobody reads
  // from any more.
  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.entries.clear()
  }
}
