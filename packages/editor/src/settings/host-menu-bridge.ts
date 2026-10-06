// Unit 26A: the desktop app menu item "Settings…" (`packages/desktop/src/
// main/app-menu.ts`) asks the page to open Settings through this bridge.
// The shape must match `window.xEditorHostMenu` in
// `packages/desktop/src/preload/index.ts`. In a plain browser tab the
// bridge is `undefined`, and the `Mod-,` key and the gear open Settings.
export interface HostMenuBridge {
  // Returns the unsubscribe function.
  onOpenSettings: (callback: () => void) => () => void
  // Unit 28D, D2: an item of the right-click menu that the page runs. An
  // older desktop build has no such function.
  onContextCommand?: (callback: (command: unknown) => void) => () => void
}

declare global {
  interface Window {
    xEditorHostMenu?: HostMenuBridge
  }
}

export function getHostMenuBridge(): HostMenuBridge | undefined {
  return window.xEditorHostMenu
}
