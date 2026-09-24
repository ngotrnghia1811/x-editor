import { describe, expect, it } from "vitest"
import { describeDiscoveredHub, formatDiscoveredHubAddress, resolveManualFieldValue } from "../src/collab/discovered-hubs"
import type { DiscoveredHub } from "../src/collab/host-discovery-bridge"

// Part 4, test 4 of the brief: "The manual-address-wins rule. Assert a
// discovered address never overwrites a manual one."
describe("manual address wins over a discovered address", () => {
  const hub: DiscoveredHub = { hubId: "abc", wsPort: 17017, addresses: ["192.0.2.20"] }

  it("formats a discovered hub into a ws:// address using its first LAN address", () => {
    expect(formatDiscoveredHubAddress(hub)).toBe("ws://192.0.2.20:17017")
  })

  it("throws for a discovered hub with no LAN address, instead of silently returning an unusable URL", () => {
    expect(() => formatDiscoveredHubAddress({ hubId: "abc", wsPort: 17017, addresses: [] })).toThrow(/no LAN address/)
  })

  it("never changes the manual field when the discovered-hub list itself changes", () => {
    const manual = "ws://my-own-laptop:17017"
    const next = resolveManualFieldValue(manual, { type: "discovered-hubs-changed", hubs: [hub] })
    expect(next).toBe(manual)
  })

  it("leaves an EMPTY manual field untouched on a background list refresh too", () => {
    // The empty case matters on its own: a naive implementation might
    // treat "the field is empty" as license to auto-fill it. The rule is
    // unconditional. Only an explicit click may write to this field.
    const next = resolveManualFieldValue("", { type: "discovered-hubs-changed", hubs: [hub] })
    expect(next).toBe("")
  })

  it("only changes the manual field in response to an explicit hub click, and overwrites whatever was there", () => {
    const manual = "ws://old-address:17017"
    const next = resolveManualFieldValue(manual, { type: "hub-clicked", hub })
    expect(next).toBe("ws://192.0.2.20:17017")
  })
})

// Round 18 audit minor fix: one hub with no LAN address must not stop the
// dropdown from rendering every other hub.
describe("describeDiscoveredHub, the dropdown row text", () => {
  it("shows the same ws:// address a click writes into the manual field", () => {
    const hub: DiscoveredHub = { hubId: "abc", wsPort: 17017, addresses: ["192.0.2.20"] }
    expect(describeDiscoveredHub(hub)).toBe(formatDiscoveredHubAddress(hub))
  })

  it("names a hub with no LAN address instead of throwing", () => {
    expect(describeDiscoveredHub({ hubId: "abc", wsPort: 17017, addresses: [] })).toBe("Hub abc (no LAN address)")
  })
})
