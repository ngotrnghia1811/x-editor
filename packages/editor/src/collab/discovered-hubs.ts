import type { DiscoveredHub } from "./host-discovery-bridge"

// Builds the exact string the manual hub-address field receives when a
// user clicks a discovered entry. The hub can advertise more than one LAN
// address (a multi-homed machine); the first one is the one the hub's own
// startup banner also prints first (`packages/hub/src/banner.ts`).
export function formatDiscoveredHubAddress(hub: DiscoveredHub): string {
  const address = hub.addresses[0]
  if (!address) {
    throw new Error(`discovered hub "${hub.hubId}" advertised no LAN address`)
  }
  return `ws://${address}:${hub.wsPort}`
}

// The text of one row in the discovered-hub dropdown. WHY this never
// throws, unlike `formatDiscoveredHubAddress`: the desktop listener
// (`packages/desktop/src/main/discovery-packet.ts`) accepts a packet with
// an empty `addresses` list, for example from a hub machine with no LAN
// address at that moment. One such hub must not stop the whole list from
// rendering. The row still shows, so a click on it can explain the
// problem through `formatDiscoveredHubAddress`'s own message.
export function describeDiscoveredHub(hub: DiscoveredHub): string {
  const address = hub.addresses[0]
  return address ? `ws://${address}:${hub.wsPort}` : `Hub ${hub.hubId} (no LAN address)`
}

// The one rule ADR Decision 3 and section 2.6 of the brief both state: a
// discovered address must never SILENTLY replace a manual one. This type
// makes the two cases that can reach the manual field explicit, so
// `resolveManualFieldValue` is the one place that rule is decided, and a
// test can prove it directly with no DOM involved.
export type ManualAddressEvent =
  // Fires every time the discovered-hub list itself changes (a new hub
  // appears, one expires, `host-discovery-bridge.ts` pushes a fresh
  // list). Carries the hubs only so a caller can log or ignore them; this
  // function itself never reads `hubs`, on purpose, because a background
  // refresh has no business changing what the user already typed.
  | { type: "discovered-hubs-changed"; hubs: DiscoveredHub[] }
  // Fires only from a user's own click on one discovered-hub row.
  | { type: "hub-clicked"; hub: DiscoveredHub }

export function resolveManualFieldValue(current: string, event: ManualAddressEvent): string {
  if (event.type === "hub-clicked") {
    return formatDiscoveredHubAddress(event.hub)
  }
  return current
}
