// WHY this bridge exists: section 2.1 of the brief (round 16) starts a
// hub INSIDE the Electron main process, which only a desktop shell can
// do at all (a browser tab cannot open a server socket). This type
// stays here so `connection-panel.ts` has a stable, desktop-only
// contract to call. In a plain browser tab, `window.xEditorHostHub` is
// simply never set, and `connection-panel.ts` hides the "Act as hub"
// toggle entirely in that case, the same pattern this file's sibling
// `host-discovery-bridge.ts` already uses for the discovered-hub list.
// The shape here must match `packages/desktop/src/main/in-process-
// hub.ts`'s `HubToggleState` exactly. The two are not shared through an
// import, because the editor package carries no runtime dependency on
// the desktop package.
export interface HubToggleAddress {
  host: string
  port: number
  lanAddresses: string[]
}

// Unit 26C-1: the iPad web app of the hub (`WebAppState` of
// `packages/desktop/src/main/in-process-hub.ts`).
export interface WebAppState {
  status: "off" | "on" | "error"
  url: string | null
  setupUrl: string | null
  certificateExpiresAt: string | null
  reason: string | null
}

export interface HubToggleState {
  enabled: boolean
  address: HubToggleAddress | null
  error: string | null
  webApp?: WebAppState
}

export interface HostHubBridge {
  getState: () => Promise<HubToggleState>
  setEnabled: (enabled: boolean) => Promise<HubToggleState>
  // Returns an unsubscribe function, the same shape
  // `connectionState.subscribe` already uses elsewhere in this file's
  // caller, so `connection-panel.ts`'s `destroy()` can clean this up the
  // same way it cleans up every other subscription.
  onStateChanged: (callback: (state: HubToggleState) => void) => () => void
  // Round 19, L1: sends `DELETE /rooms/<room>` from the desktop main
  // process (`packages/desktop/src/main/hub-room-delete.ts`). Optional, so an editor
  // bundle served to a desktop build without this method still falls back
  // to a plain `fetch` (`workspace/hub-http.ts`).
  // Unit 24B: the optional third value holds the index fields that the hub
  // keeps with the trash item.
  // Unit 25A: resolves to `{ status }`, the HTTP status of the hub, or null
  // when the request did not reach the hub. `workspace/hub-http.ts` checks
  // the value.
  deleteRoom?: (hubUrl: string, room: string, metadata?: unknown) => Promise<unknown>
  // Unit 24B, S2: `GET /trash` and `POST /trash/<id>/restore` from the
  // desktop main process (`packages/desktop/src/main/hub-trash.ts`). Each
  // resolves to `{ status, body }`, or null when the request did not run.
  // `workspace/hub-trash.ts` checks the value.
  listTrash?: (hubUrl: string) => Promise<unknown>
  restoreTrash?: (hubUrl: string, id: string) => Promise<unknown>
  // Unit 27B, S4: `GET /versions/<room>`, `GET /versions/<room>/<id>`, and
  // `POST /versions/<room>` from the desktop main process
  // (`packages/desktop/src/main/hub-versions.ts`). Each resolves to
  // `{ status, body }`, or null when the request did not run.
  // `workspace/hub-versions.ts` checks the value.
  listVersions?: (hubUrl: string, room: string) => Promise<unknown>
  readVersion?: (hubUrl: string, room: string, id: string) => Promise<unknown>
  saveVersion?: (hubUrl: string, room: string) => Promise<unknown>
  // Unit 34E: the visual issue reports of the hub, from the desktop main
  // process (`packages/desktop/src/main/hub-visual-issues.ts`). Each resolves
  // to `{ status, body }`, or null when the request did not run. A picture
  // read answers `{ dataUrl }`. `workspace/hub-visual-issues.ts` checks the
  // value.
  listVisualIssues?: (hubUrl: string, status: string | null) => Promise<unknown>
  sendVisualIssue?: (hubUrl: string, report: unknown) => Promise<unknown>
  resolveVisualIssue?: (hubUrl: string, id: string, note: string) => Promise<unknown>
  readVisualIssuePicture?: (hubUrl: string, id: string) => Promise<unknown>
}

declare global {
  interface Window {
    xEditorHostHub?: HostHubBridge
  }
}

export function getHostHubBridge(): HostHubBridge | undefined {
  return window.xEditorHostHub
}
