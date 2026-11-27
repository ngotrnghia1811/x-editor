import type { ConnectionState, SyncClient } from "@x-editor/sync"
import { hasDiagnosticsFlag, withDiagnosticsFlag } from "../diagnostics/diagnostics-flag"
import { describeError } from "../workspace/describe-error"
import { APP_VERSION } from "../about/about"
import { describeConnectionStatus, focusTargetWhenRetryRepaints, versionBadgeText, versionBadgeTitle } from "./connection-status"
import { describeDiscoveredHub, resolveManualFieldValue } from "./discovered-hubs"
import { getHostDiscoveryBridge, type DiscoveredHub } from "./host-discovery-bridge"
import { getHostHubBridge, type HubToggleAddress, type HubToggleState } from "./host-hub-bridge"
import { webAppStatusLines } from "./web-app-status"
import { isHubWebApp } from "../web-app/web-app-mode"

export interface ConnectionPanel {
  // The connection status for the status row: the coloured dot and the
  // state word on one button. A click opens Settings at the hub section.
  element: HTMLElement
  // Unit 26A: the hub controls, for the "Hub connection" section of
  // Settings (`settings/hub-section.ts`).
  settingsElement: HTMLElement
  destroy(): void
}

export interface ConnectionPanelOptions {
  // Unit 26A: opens Settings at the "Hub connection" section.
  openSettings?: () => void
}

// How often the waiting time repaints while the state stays `connecting`.
const ELAPSED_REPAINT_MS = 1000

function countOtherPeers(client: SyncClient): number {
  return Math.max(0, client.awareness.getStates().size - 1)
}

function formatPeerCount(count: number): string {
  return count === 1 ? "1 other" : `${count} others`
}

// The small connection panel section 2.3 of the brief requires: a coloured
// dot plus a word for state, the hub address field, Connect and
// Disconnect, and the count of other connected users.
//
// Round 22 (V3 and A2): the panel left the toolbar, which now holds only
// editing and document controls. `element` is a compact control for the
// status row (`document-session.ts` appends it to the word count row): the
// coloured dot and the state word on one button.
//
// Unit 26A: the button opens the Settings dialog at the "Hub connection"
// section, in place of the popover of round 22. `settingsElement` holds
// the hub controls for that section.
export function createConnectionPanel(client: SyncClient, options: ConnectionPanelOptions = {}): ConnectionPanel {
  const root = document.createElement("div")
  root.className = "x-connection-status"

  const dot = document.createElement("span")
  dot.className = "x-connection-dot"
  dot.setAttribute("aria-hidden", "true")

  // The visible state word on the button. The dot is never the only sign
  // of the state.
  const summary = document.createElement("span")
  summary.className = "x-connection-summary"

  const togglePrefix = document.createElement("span")
  togglePrefix.className = "x-visually-hidden"
  togglePrefix.textContent = "Connection: "

  // WHY the class name of round 22 stays: the checks in `scripts/` click
  // `.x-connection-toggle` to reach the hub controls.
  const toggleButton = document.createElement("button")
  toggleButton.type = "button"
  toggleButton.className = "x-connection-toggle"
  toggleButton.setAttribute("aria-haspopup", "dialog")
  toggleButton.title = "Open the hub connection settings"
  toggleButton.append(dot, togglePrefix, summary)

  const label = document.createElement("span")
  label.className = "x-connection-label"

  // Round 19, I4: one plain sentence under the state word, so "Connecting"
  // no longer shows alone for as long as the hub is away.
  const detail = document.createElement("span")
  detail.className = "x-connection-detail"

  // Round 19, A3: a screen reader announces a change of connection state,
  // for example "Synced" after "Connecting", with no need to move focus.
  // The peer count stays outside this live region, because it changes each
  // time another user joins or leaves, which is noise, not a state change.
  // Round 22: the region sits beside the button, not in the hub controls.
  // WHY: the controls of a closed Settings dialog are hidden, and a hidden
  // live region announces nothing.
  // WHY not inside the button: a button shows its content to a screen
  // reader as its name only, so a live region there can stay silent. The
  // region is visually hidden, because the button and the hub controls
  // show the same words.
  const stateElement = document.createElement("span")
  stateElement.className = "x-connection-state x-visually-hidden"
  stateElement.setAttribute("role", "status")
  stateElement.append(label, " ", detail)

  // Unit 26A: the state word and the sentence at the top of the hub
  // controls in Settings. WHY plain text and not a second live region: the
  // live region above announces each change already, and two regions read
  // each change twice.
  const settingsDot = document.createElement("span")
  settingsDot.className = "x-connection-dot"
  settingsDot.setAttribute("aria-hidden", "true")
  const settingsState = document.createElement("span")
  settingsState.className = "x-connection-settings-state"
  const detailCopy = document.createElement("p")
  detailCopy.className = "x-connection-settings-detail"

  // Outside the live region on purpose: this text changes every second
  // while the hub is away, and a live region reads each change aloud.
  const elapsedElement = document.createElement("span")
  elapsedElement.className = "x-connection-elapsed"

  const retryButton = document.createElement("button")
  retryButton.type = "button"
  retryButton.className = "x-connection-button x-connection-retry"
  retryButton.textContent = "Retry now"

  const peers = document.createElement("span")
  peers.className = "x-connection-peers"

  const input = document.createElement("input")
  input.type = "text"
  input.className = "x-connection-input"
  input.placeholder = "ws://host:port"
  input.value = client.getHubUrl() ?? ""
  input.setAttribute("aria-label", "Hub address")
  // Unit 26C-1: the iPad web app always uses the hub that served it, so the
  // address stays fixed. Connect and Disconnect still work.
  const webAppPage = isHubWebApp()
  const webAppNote = document.createElement("p")
  webAppNote.className = "x-settings-note x-connection-web-app-note"
  if (webAppPage) {
    input.readOnly = true
    webAppNote.textContent = "This web app uses the hub that serves it. It works with no hub too, and your changes sync when the hub is back."
  }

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
      option.textContent = describeDiscoveredHub(hub)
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
    //
    // Round 18 audit minor fix: `formatDiscoveredHubAddress` throws, on
    // purpose, for a hub that advertised no LAN address. The throw used to
    // escape this event handler with no visible sign. The message now
    // shows in the panel's own error text, and the manual field keeps its
    // value.
    try {
      input.value = resolveManualFieldValue(input.value, { type: "hub-clicked", hub: selected })
    } catch (caught) {
      errorText.textContent = describeError(caught)
    }
  })

  // Section 2.4 of the brief (round 16): the "Act as hub" toggle sits
  // beside the discovered-hub dropdown above. `getHostHubBridge()` is
  // `undefined` in a plain browser tab, the same way
  // `getHostDiscoveryBridge()` is above, because a browser cannot open
  // a server socket at all. Hidden entirely in that case: no checkbox,
  // no warning text, nothing for a browser user to see.
  const hubBridge = getHostHubBridge()
  const hubToggleWrap = document.createElement("span")
  const hubToggleCheckbox = document.createElement("input")
  const hubToggleLabelText = document.createElement("span")
  const hubToggleWarning = document.createElement("span")
  const hubToggleAddress = document.createElement("span")
  const hubToggleError = document.createElement("span")
  // Unit 26C-1: the state of the iPad web app, its setup page, and the end
  // of its certificate.
  const hubWebApp = document.createElement("span")

  if (hubBridge) {
    hubToggleWrap.className = "x-hub-toggle"
    hubToggleCheckbox.type = "checkbox"
    hubToggleCheckbox.className = "x-hub-toggle-checkbox"
    hubToggleCheckbox.setAttribute("aria-label", "Act as hub")
    hubToggleLabelText.className = "x-hub-toggle-label"
    hubToggleLabelText.textContent = "Act as hub"
    // The checkbox's own `aria-label` above already carries the
    // accessible name. Hiding this visible text copy from assistive
    // tech avoids announcing "Act as hub" twice for the same control.
    hubToggleLabelText.setAttribute("aria-hidden", "true")
    hubToggleWarning.className = "x-hub-toggle-warning"
    // Section 2.2 of the brief: "Closing the application stops sync for
    // every other machine... in plain words, whenever the toggle is on.
    // Do not use a modal dialog." `renderHubState` below shows or hides
    // this text; it is never a dialog the user must dismiss.
    hubToggleWarning.textContent = "Closing this application stops sync for every other machine."
    hubToggleAddress.className = "x-hub-toggle-address"
    hubToggleError.className = "x-hub-toggle-error"
    // Round 19, A3: a failed hub start, for example a busy port, must reach
    // a screen reader user at once. The element exists before any error,
    // so the text that arrives later is what the screen reader announces.
    hubToggleError.setAttribute("role", "alert")
    hubWebApp.className = "x-hub-webapp"
    hubToggleWrap.append(hubToggleCheckbox, hubToggleLabelText, hubToggleWarning, hubToggleAddress, hubToggleError, hubWebApp)
  }

  function formatHubAddress(address: HubToggleAddress): string {
    const hosts = address.lanAddresses.length > 0 ? address.lanAddresses : ["127.0.0.1"]
    return hosts.map((host) => `ws://${host}:${address.port}`).join(", ")
  }

  function renderHubState(state: HubToggleState): void {
    hubToggleCheckbox.checked = state.enabled
    hubToggleWarning.style.display = state.enabled ? "" : "none"
    hubToggleAddress.style.display = state.address ? "" : "none"
    hubToggleAddress.textContent = state.address ? `Other machines connect at: ${formatHubAddress(state.address)}` : ""
    hubToggleError.style.display = state.error ? "" : "none"
    hubToggleError.textContent = state.error ?? ""
    const webAppLines = state.enabled ? webAppStatusLines(state.webApp) : []
    hubWebApp.replaceChildren(
      ...webAppLines.map((line) => {
        const element = document.createElement("span")
        element.className = `x-hub-webapp-line x-hub-webapp-${line.kind}`
        if (line.kind === "state") element.dataset["status"] = state.webApp?.status ?? ""
        element.textContent = line.text
        return element
      }),
    )
    hubWebApp.style.display = webAppLines.length > 0 ? "" : "none"
  }

  // Audit Major 3 (round 18): a rejected IPC call, for example a main
  // process handler that throws, used to leave the checkbox in whatever
  // state the click gave it, with no message. This shows the failure in
  // the toggle's own error element. When `rereadState` is true, it also
  // reads the real hub state back, so the checkbox never shows "on" while
  // the hub is off.
  function reportHubToggleFailure(message: string, rereadState: boolean): void {
    console.error(`[x-editor] ${message}`)
    const shownOff: HubToggleState = { enabled: false, address: null, error: message }
    // WHY "off" until the real state arrives: the real state is not known
    // yet. An unchecked box with an error message cannot mislead the user
    // into leaving the app open for a hub that does not run.
    renderHubState(shownOff)
    if (!hubBridge || !rereadState) return
    hubBridge.getState().then(
      (state) => renderHubState({ ...state, error: state.error ?? message }),
      (readError: unknown) => {
        const readMessage = `${message} Reading the hub state failed too. ${describeError(readError)}`
        console.error(`[x-editor] ${readMessage}`)
        renderHubState({ ...shownOff, error: readMessage })
      }
    )
  }

  hubToggleCheckbox.addEventListener("change", () => {
    if (!hubBridge) return
    // Reads the checkbox's own new value back, rather than trusting it
    // to stay checked: section 2.3 of the brief requires a failed start
    // (for example the port is already in use) to leave the toggle off,
    // and `renderHubState` corrects the checkbox to match whatever the
    // main process actually reports back.
    const requested = hubToggleCheckbox.checked
    hubBridge.setEnabled(requested).then(renderHubState, (error: unknown) => {
      reportHubToggleFailure(`The hub did not turn ${requested ? "on" : "off"}. ${describeError(error)}`, true)
    })
  })

  let unsubscribeHub: (() => void) | undefined
  if (hubBridge) {
    renderHubState({ enabled: false, address: null, error: null })
    hubBridge.getState().then(renderHubState, (error: unknown) => {
      reportHubToggleFailure(`Reading the hub state failed. ${describeError(error)}`, false)
    })
    unsubscribeHub = hubBridge.onStateChanged(renderHubState)
  }

  const errorText = document.createElement("span")
  errorText.className = "x-connection-error"
  // Round 19, A3: the same reason as `hubToggleError` above. An invalid hub
  // address must reach a screen reader user at once.
  errorText.setAttribute("role", "alert")

  const connectButton = document.createElement("button")
  connectButton.type = "button"
  connectButton.className = "x-connection-button"
  connectButton.textContent = "Connect"

  const disconnectButton = document.createElement("button")
  disconnectButton.type = "button"
  disconnectButton.className = "x-connection-button"
  disconnectButton.textContent = "Disconnect"

  let currentState: ConnectionState = client.connectionState.getState()
  let stateSince = Date.now()
  let elapsedTimer: number | undefined

  function paintStatus(): void {
    const view = describeConnectionStatus(currentState, Date.now() - stateSince)
    dot.setAttribute("data-state", currentState)
    settingsDot.setAttribute("data-state", currentState)
    // Each write happens only on a real change, so the live region above
    // announces a new state or a new sentence, never the same text twice.
    if (label.textContent !== view.label) label.textContent = view.label
    if (detail.textContent !== view.detail) detail.textContent = view.detail
    summary.textContent = view.label
    settingsState.textContent = view.label
    detailCopy.textContent = view.detail
    elapsedElement.textContent = view.elapsed ?? ""
    elapsedElement.hidden = view.elapsed === null
    const retryWasShown = !retryButton.hidden
    const retryHadFocus = document.activeElement === retryButton
    retryButton.hidden = !view.showRetry
    if (focusTargetWhenRetryRepaints(retryWasShown, view.showRetry, retryHadFocus) === "connect") connectButton.focus()
  }

  function renderState(state: ConnectionState): void {
    currentState = state
    stateSince = Date.now()
    window.clearInterval(elapsedTimer)
    elapsedTimer = undefined
    // Only `connecting` shows a waiting time, so only `connecting` needs a
    // clock. Every other state paints once per change.
    if (state === "connecting") elapsedTimer = window.setInterval(paintStatus, ELAPSED_REPAINT_MS)
    paintStatus()
  }

  // Round 19, I4. `client.connect()` (`@x-editor/sync`,
  // `create-sync-client.ts`) calls `WebsocketProvider.connect()`. In the
  // installed y-websocket 3.1.0 (`src/y-websocket.js`), that method sets
  // `shouldConnect` and, when no socket exists, opens one at once. So:
  // - While the provider waits out its retry backoff (up to 30 seconds
  //   here), this click starts the next attempt now. The pending retry
  //   timer then finds a socket and does nothing.
  // - While an attempt is still open, the click does nothing, and that
  //   attempt decides the state.
  // - After a permanent close (`error`), the provider stopped retrying,
  //   and this click starts it again.
  retryButton.addEventListener("click", () => {
    errorText.textContent = ""
    client.connect()
  })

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

  renderState(currentState)
  renderPeers()

  let unsubscribeDiscovery: (() => void) | undefined
  if (discoveryBridge) {
    renderDiscoveredHubs([])
    // Round 19, L3: a rejected IPC call used to reach no handler. The
    // dropdown keeps the empty list rendered just above, and the next
    // `onDiscoveredHubsChanged` push still fills it.
    discoveryBridge.listDiscoveredHubs().then(renderDiscoveredHubs, (error: unknown) => {
      console.error(`[x-editor] reading the discovered hubs failed: ${describeError(error)}`)
    })
    unsubscribeDiscovery = discoveryBridge.onDiscoveredHubsChanged(renderDiscoveredHubs)
  }

  // Round 22: the diagnostics link. It loads the same page again, with the
  // same document, and with the diagnostics panel on or off. WHY a refresh
  // on focus, hover, and click: a document switch changes the address of
  // the page after this panel was built.
  const diagnosticsLink = document.createElement("a")
  diagnosticsLink.className = "x-connection-diagnostics"
  function refreshDiagnosticsLink(): void {
    const on = hasDiagnosticsFlag(window.location.href)
    diagnosticsLink.textContent = on ? "Hide diagnostics" : "Show diagnostics"
    diagnosticsLink.href = withDiagnosticsFlag(window.location.href, !on)
  }
  refreshDiagnosticsLink()
  diagnosticsLink.addEventListener("focus", refreshDiagnosticsLink)
  diagnosticsLink.addEventListener("pointerenter", refreshDiagnosticsLink)
  diagnosticsLink.addEventListener("click", refreshDiagnosticsLink)

  const settingsRoot = document.createElement("div")
  settingsRoot.className = "x-connection-settings"

  const settingsStateRow = document.createElement("div")
  settingsStateRow.className = "x-connection-row"
  settingsStateRow.append(settingsDot, settingsState, peers)

  const stateRow = document.createElement("div")
  stateRow.className = "x-connection-row"
  stateRow.append(elapsedElement, retryButton)

  const addressRow = document.createElement("div")
  addressRow.className = "x-connection-row"
  if (discoveryBridge) addressRow.append(discoveredHubsSelect)
  addressRow.append(input, connectButton, disconnectButton)

  settingsRoot.append(settingsStateRow, detailCopy, stateRow, addressRow, errorText)
  if (webAppPage) settingsRoot.append(webAppNote)
  if (hubBridge) settingsRoot.append(hubToggleWrap)
  settingsRoot.append(diagnosticsLink)
  // Unit 38F (Q-A 34.4 a): the version of this build, right of the state word.
  // WHY a span beside the button and not inside it: the text of the button is
  // the state word, and the Settings checks and the state word tests read it.
  const versionElement = document.createElement("span")
  versionElement.className = "x-connection-version"
  versionElement.textContent = versionBadgeText(APP_VERSION)
  versionElement.title = versionBadgeTitle(APP_VERSION)

  root.append(toggleButton, versionElement, stateElement)

  toggleButton.addEventListener("click", () => options.openSettings?.())

  return {
    element: root,
    settingsElement: settingsRoot,
    destroy(): void {
      settingsRoot.remove()
      window.clearInterval(elapsedTimer)
      unsubscribeState()
      client.awareness.off("change", onAwarenessChange)
      unsubscribeDiscovery?.()
      unsubscribeHub?.()
    },
  }
}
