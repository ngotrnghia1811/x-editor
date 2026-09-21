import type { ConnectionState, SyncClient } from "@x-editor/sync"
import { formatDiscoveredHubAddress, resolveManualFieldValue } from "./discovered-hubs"
import { getHostDiscoveryBridge, type DiscoveredHub } from "./host-discovery-bridge"

export interface ConnectionPanel {
  element: HTMLElement
  destroy(): void
}

const STATE_LABELS: Record<ConnectionState, string> = {
  offline: "Offline",
  connecting: "Connecting",
  connected: "Connected",
  synced: "Synced",
  error: "Error",
}

function countOtherPeers(client: SyncClient): number {
  return Math.max(0, client.awareness.getStates().size - 1)
}

function formatPeerCount(count: number): string {
  return count === 1 ? "1 other" : `${count} others`
}

// The small connection panel section 2.3 of the brief requires: a coloured
// dot plus a word for state, the hub address field, Connect and
// Disconnect, and the count of other connected users. `main.ts` appends
// this panel's element into the existing toolbar row, at the right end.
export function createConnectionPanel(client: SyncClient): ConnectionPanel {
  const root = document.createElement("div")
  root.className = "x-connection-panel"

  const dot = document.createElement("span")
  dot.className = "x-connection-dot"
  dot.setAttribute("aria-hidden", "true")

  const label = document.createElement("span")
  label.className = "x-connection-label"

  const peers = document.createElement("span")
  peers.className = "x-connection-peers"

  const input = document.createElement("input")
  input.type = "text"
  input.className = "x-connection-input"
  input.placeholder = "ws://host:port"
  input.value = client.getHubUrl() ?? ""
  input.setAttribute("aria-label", "Hub address")

  // WHY this list is desktop-only by nature: a browser has no UDP API at
  // all, so `getHostDiscoveryBridge()` returns `undefined` in a plain
  // browser tab, and the dropdown below is never created or attached. No
  // CSS, no empty state, nothing for a browser user to see.
  const discoveryBridge = getHostDiscoveryBridge()
  const discoveredHubsSelect = document.createElement("select")
  const DISCOVERY_PLACEHOLDER_VALUE = ""
  let latestDiscoveredHubs: DiscoveredHub[] = []

  if (discoveryBridge) {
    discoveredHubsSelect.className = "x-discovered-hubs"
    discoveredHubsSelect.setAttribute("aria-label", "Discovered hubs")
  }

  function renderDiscoveredHubs(hubs: DiscoveredHub[]): void {
    latestDiscoveredHubs = hubs
    discoveredHubsSelect.textContent = ""
    const placeholder = document.createElement("option")
    placeholder.value = DISCOVERY_PLACEHOLDER_VALUE
    placeholder.textContent = hubs.length === 0 ? "No hubs found yet" : "Discovered hubs…"
    discoveredHubsSelect.appendChild(placeholder)
    for (const hub of hubs) {
      const option = document.createElement("option")
      option.value = hub.hubId
      option.textContent = formatDiscoveredHubAddress(hub)
      discoveredHubsSelect.appendChild(option)
    }
  }

  discoveredHubsSelect.addEventListener("change", () => {
    const selected = latestDiscoveredHubs.find((hub) => hub.hubId === discoveredHubsSelect.value)
    // Resets to the placeholder immediately: this control is a one-shot
    // picker, not a persistent selection. The manual field below is the
    // only value that ever carries meaning past this click.
    discoveredHubsSelect.value = DISCOVERY_PLACEHOLDER_VALUE
    if (!selected) return
    errorText.textContent = ""
    // Fills the manual field only, per ADR Decision 3 and section 2.6 of
    // the brief: the manual address always wins, and a discovered
    // address never silently replaces it. The user still presses
    // Connect; this click never calls `client.setHubUrl` on its own.
    input.value = resolveManualFieldValue(input.value, { type: "hub-clicked", hub: selected })
  })

  const errorText = document.createElement("span")
  errorText.className = "x-connection-error"

  const connectButton = document.createElement("button")
  connectButton.type = "button"
  connectButton.className = "x-connection-button"
  connectButton.textContent = "Connect"

  const disconnectButton = document.createElement("button")
  disconnectButton.type = "button"
  disconnectButton.className = "x-connection-button"
  disconnectButton.textContent = "Disconnect"

  function renderState(state: ConnectionState): void {
    dot.setAttribute("data-state", state)
    label.textContent = STATE_LABELS[state]
  }

  function renderPeers(): void {
    peers.textContent = formatPeerCount(countOtherPeers(client))
  }

  connectButton.addEventListener("click", () => {
    errorText.textContent = ""
    // The manual address always wins, per section 2.2 of the brief:
    // typing a new address and pressing Connect both saves it and moves
    // the client onto it, replacing any address read from storage.
    try {
      client.setHubUrl(input.value)
    } catch (caught) {
      errorText.textContent = caught instanceof Error ? caught.message : "Invalid hub address."
    }
  })

  disconnectButton.addEventListener("click", () => {
    client.disconnect()
  })

  const unsubscribeState = client.connectionState.subscribe(renderState)
  const onAwarenessChange = (): void => renderPeers()
  client.awareness.on("change", onAwarenessChange)

  renderState(client.connectionState.getState())
  renderPeers()

  let unsubscribeDiscovery: (() => void) | undefined
  if (discoveryBridge) {
    renderDiscoveredHubs([])
    void discoveryBridge.listDiscoveredHubs().then(renderDiscoveredHubs)
    unsubscribeDiscovery = discoveryBridge.onDiscoveredHubsChanged(renderDiscoveredHubs)
  }

  const children: HTMLElement[] = [dot, label, peers]
  if (discoveryBridge) children.push(discoveredHubsSelect)
  children.push(input, connectButton, disconnectButton, errorText)
  root.append(...children)

  return {
    element: root,
    destroy(): void {
      unsubscribeState()
      client.awareness.off("change", onAwarenessChange)
      unsubscribeDiscovery?.()
    },
  }
}
