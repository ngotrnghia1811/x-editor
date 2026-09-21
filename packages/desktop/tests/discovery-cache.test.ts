import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DISCOVERY_CACHE_EXPIRY_MS, HubDiscoveryCache } from "../src/main/discovery-cache"

// Part 4, test 3 of the brief: "Assert an entry expires after 90 seconds
// and a refresh resets the timer."
describe("discovered-hub cache", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("expires an entry after 90 seconds with no further sighting", () => {
    const cache = new HubDiscoveryCache()
    cache.upsert({ hubId: "a", wsPort: 17017, addresses: ["192.0.2.5"] })

    expect(cache.list()).toHaveLength(1)

    vi.advanceTimersByTime(DISCOVERY_CACHE_EXPIRY_MS - 1)
    expect(cache.list()).toHaveLength(1)

    vi.advanceTimersByTime(1)
    expect(cache.list()).toHaveLength(0)
  })

  it("resets the timer when the same hub is seen again before it expires", () => {
    const cache = new HubDiscoveryCache()
    cache.upsert({ hubId: "a", wsPort: 17017, addresses: ["192.0.2.5"] })

    vi.advanceTimersByTime(DISCOVERY_CACHE_EXPIRY_MS - 1000)
    cache.upsert({ hubId: "a", wsPort: 17017, addresses: ["192.0.2.5"] })

    // The refresh reset the timer, so the entry must still be present 89
    // seconds after the refresh, 179 seconds after the very first
    // sighting, well past the original 90 second window on its own.
    vi.advanceTimersByTime(DISCOVERY_CACHE_EXPIRY_MS - 1000)
    expect(cache.list()).toHaveLength(1)

    vi.advanceTimersByTime(1000)
    expect(cache.list()).toHaveLength(0)
  })

  it("notifies onChange with the current list on every upsert and every expiry", () => {
    const seen: number[] = []
    const cache = new HubDiscoveryCache({ onChange: (hubs) => seen.push(hubs.length) })

    cache.upsert({ hubId: "a", wsPort: 17017, addresses: ["192.0.2.5"] })
    expect(seen).toEqual([1])

    vi.advanceTimersByTime(DISCOVERY_CACHE_EXPIRY_MS)
    expect(seen).toEqual([1, 0])
  })

  it("keeps two different hubs' expiry independent of each other", () => {
    const cache = new HubDiscoveryCache()
    cache.upsert({ hubId: "a", wsPort: 17017, addresses: ["192.0.2.5"] })
    vi.advanceTimersByTime(45000)
    cache.upsert({ hubId: "b", wsPort: 17017, addresses: ["192.0.2.6"] })

    vi.advanceTimersByTime(45000)
    // "a" is now 90 seconds old and must be gone. "b" is only 45 seconds
    // old and must still be present.
    const remaining = cache.list().map((hub) => hub.hubId)
    expect(remaining).toEqual(["b"])
  })
})
