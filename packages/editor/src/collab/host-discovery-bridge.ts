// WHY this bridge exists: a browser has no UDP API at all, so LAN hub
// discovery (ADR Decision 3) can only ever run in a desktop shell. This
// type stays here so `connection-panel.ts` has a stable, desktop-only
// contract to call. In a plain browser tab, `window.xEditorHostDiscovery`
// is simply never set, and `connection-panel.ts` hides the discovered-hub
// list entirely in that case. The shape here must match
// `packages/desktop/src/preload/index.ts`'s `contextBridge.exposeInMainWorld`
// call exactly. The two are not shared through an import, because the
// editor package carries no runtime dependency on the desktop package.
export interface DiscoveredHub {
  hubId: string
  wsPort: number
  addresses: string[]
}

export interface HostDiscoveryBridge {
  listDiscoveredHubs: () => Promise<DiscoveredHub[]>
  // Returns an unsubscribe function, the same shape
  // `connectionState.subscribe` already uses elsewhere in this file's
  // caller, so `connection-panel.ts`'s `destroy()` can clean this up the
  // same way it cleans up every other subscription.
  onDiscoveredHubsChanged: (callback: (hubs: DiscoveredHub[]) => void) => () => void
}

declare global {
  interface Window {
    xEditorHostDiscovery?: HostDiscoveryBridge
  }
}

export function getHostDiscoveryBridge(): HostDiscoveryBridge | undefined {
  return window.xEditorHostDiscovery
}
