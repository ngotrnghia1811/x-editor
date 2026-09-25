// WHY: this round ships no desktop shell, so no host bridge exists yet.
// A later round adds Electron or Tauri and fills `window.xEditorHostClipboard`
// with a real implementation. The type stays here now so `copy-text.ts` has
// a stable tier 1 contract to call, and the later round changes zero call sites.
export interface HostClipboardBridge {
  writeText: (text: string) => Promise<boolean>
  // Round 22, paste as plain text. Optional, because an older desktop
  // build has only `writeText`.
  readText?: () => Promise<string>
}

declare global {
  interface Window {
    xEditorHostClipboard?: HostClipboardBridge
  }
}

export function getHostClipboardBridge(): HostClipboardBridge | undefined {
  return window.xEditorHostClipboard
}
