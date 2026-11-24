import type { ConnectionState } from "@x-editor/sync"
import type { HostImagesBridge } from "./host-images-bridge"
import type { ImageVisibility } from "./image-visibility"

// Unit 35A: what the page tells the desktop app about the images.
// - The hub address, while the page is connected to the hub, so the main
//   process can copy the images with the hub (`useHub`). With no
//   connection the address is null and the main process stops the copy.
// - The state of "Show images", so the check mark of the View menu follows
//   the page, and a click on the menu item flips the state of the page.
// No DOM here, so `tests/image-host-sync.test.ts` runs it with a fake bridge.

export interface ImageHostSyncDeps {
  connection: { getState(): ConnectionState; subscribe(listener: (state: ConnectionState) => void): () => void }
  getHubUrl(): string | null
  visibility: ImageVisibility
}

// Returns the function that stops it.
export function startImageHostSync(bridge: HostImagesBridge | undefined, deps: ImageHostSyncDeps): () => void {
  if (!bridge) return () => undefined
  let lastHub: string | null | undefined
  const sendHub = (): void => {
    const hubUrl = deps.connection.getState() === "synced" ? deps.getHubUrl() : null
    if (hubUrl === lastHub) return
    lastHub = hubUrl
    void bridge.useHub(hubUrl).catch(() => undefined)
  }
  const sendShown = (): void => {
    void bridge.setShown(deps.visibility.showAll()).catch(() => undefined)
  }
  sendHub()
  sendShown()
  const stops = [
    deps.connection.subscribe(sendHub),
    deps.visibility.subscribe(sendShown),
    bridge.onToggleShown(() => deps.visibility.setShowAll(!deps.visibility.showAll())),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}
