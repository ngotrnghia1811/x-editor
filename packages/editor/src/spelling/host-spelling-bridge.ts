// Unit 28D, D2: the spellchecker of the desktop app
// (`packages/desktop/src/main/spelling-electron.ts`). The shape must match
// `window.xEditorHostSpelling` in `packages/desktop/src/preload/index.ts`.
// In a browser tab and in the iPad web app the bridge is `undefined`: the
// browser keeps its own spellcheck, and Settings shows no Spelling section.

export interface SpellingState {
  enabled: boolean
  language: string | null
  // The languages with a dictionary, on Linux. Empty on macOS.
  languages: string[]
  // The languages that the spellchecker uses now, on Linux.
  active: string[]
  platform: string
}

export interface HostSpellingBridge {
  getState: () => Promise<unknown>
  setEnabled: (enabled: boolean) => Promise<unknown>
  setLanguage: (language: string | null) => Promise<unknown>
}

declare global {
  interface Window {
    xEditorHostSpelling?: HostSpellingBridge
  }
}

export function getHostSpellingBridge(): HostSpellingBridge | undefined {
  return window.xEditorHostSpelling
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])

// The state of the main process, checked field by field. Null for a value
// that is not a state.
export function readSpellingState(value: unknown): SpellingState | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (typeof record["enabled"] !== "boolean") return null
  return {
    enabled: record["enabled"],
    language: typeof record["language"] === "string" ? record["language"] : null,
    languages: strings(record["languages"]),
    active: strings(record["active"]),
    platform: typeof record["platform"] === "string" ? record["platform"] : "",
  }
}

// The command of an item of the right-click menu that the page runs.
export type ContextMenuCommand = { kind: "paste-plain-text" } | { kind: "open-document-link"; id: string }

export function readContextMenuCommand(value: unknown): ContextMenuCommand | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (record["kind"] === "paste-plain-text") return { kind: "paste-plain-text" }
  if (record["kind"] === "open-document-link" && typeof record["id"] === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(record["id"])) {
    return { kind: "open-document-link", id: record["id"] }
  }
  return null
}
