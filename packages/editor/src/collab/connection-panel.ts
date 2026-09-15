import type { ConnectionState, SyncClient } from "@x-editor/sync"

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

  root.append(dot, label, peers, input, connectButton, disconnectButton, errorText)

  return {
    element: root,
    destroy(): void {
      unsubscribeState()
      client.awareness.off("change", onAwarenessChange)
    },
  }
}
