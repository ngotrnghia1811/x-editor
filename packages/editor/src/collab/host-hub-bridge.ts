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

export interface HubToggleState {
  enabled: boolean
  address: HubToggleAddress | null
  error: string | null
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
  // process (`packages/desktop/src/main/hub-room-delete.ts`). Resolves to
  // `true` when the hub answered with a 2xx status. Optional, so an editor
  // bundle served to a desktop build without this method still falls back
  // to a plain `fetch` (`workspace/hub-http.ts`).
  deleteRoom?: (hubUrl: string, room: string) => Promise<boolean>
}

declare global {
  interface Window {
    xEditorHostHub?: HostHubBridge
  }
}

export function getHostHubBridge(): HostHubBridge | undefined {
  return window.xEditorHostHub
}
