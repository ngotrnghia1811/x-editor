// Unit 26A: the desktop app menu item "Settings…" (`packages/desktop/src/
// main/app-menu.ts`) asks the page to open Settings through this bridge.
// The shape must match `window.xEditorHostMenu` in
// `packages/desktop/src/preload/index.ts`. In a plain browser tab the
// bridge is `undefined`, and the `Mod-,` key and the gear open Settings.
export interface HostMenuBridge {
  // Returns the unsubscribe function.
  onOpenSettings: (callback: () => void) => () => void
}

declare global {
  interface Window {
    xEditorHostMenu?: HostMenuBridge
  }
}

export function getHostMenuBridge(): HostMenuBridge | undefined {
  return window.xEditorHostMenu
}
