// Round 19, I1 and I2: the pure parts of the command palette and quick
// open. No DOM code and no `navigator` read, so `tests/palette-logic.test.ts`
// runs every rule under plain Node.

// A plain, case-insensitive substring match on the label. WHY not a fuzzy
// match: the lists hold about 40 commands and a few dozen documents, and a
// substring match never surprises a user with a result that does not
// contain the typed text. The order of `entries` stays as given.
export function filterByLabel<T extends { label: string }>(entries: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return [...entries]
  return entries.filter((entry) => entry.label.toLowerCase().includes(needle))
}

// Moves the active row by `delta` and wraps at both ends. Returns -1 for an
// empty list.
export function moveActiveIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1
  return (((current + delta) % count) + count) % count
}

// WHY the same test as `prosemirror-keymap`: Milkdown's keymaps read `Mod`
// through that package, so this palette and every editor shortcut agree on
// which key `Mod` means on this machine.
export function isMacPlatform(platform: string): boolean {
  return /Mac|iP(hone|[oa]d)/.test(platform)
}

interface ParsedShortcut {
  key: string
  mod: boolean
  shift: boolean
  alt: boolean
}

// Reads the "Mod-Shift-p" form that `editor/shortcuts.ts` and the Milkdown
// keymaps use. The last part is the key, every earlier part a modifier.
function parseShortcut(shortcut: string): ParsedShortcut {
  const parts = shortcut.split("-")
  const key = (parts.pop() ?? "").toLowerCase()
  return { key, mod: parts.includes("Mod"), shift: parts.includes("Shift"), alt: parts.includes("Alt") }
}

export interface ShortcutKeyEvent {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
}

// `true` when the key press is exactly `shortcut`: the named modifiers are
// down and no other modifier is. WHY exact: without it, `Mod-Shift-p` also
// matches `Mod-p`, and on macOS the Control key would also fire `Mod-p`,
// although CodeMirror binds `Ctrl-p` there (move up one line in a code
// block).
export function matchesShortcut(event: ShortcutKeyEvent, shortcut: string, isMac: boolean): boolean {
  const wanted = parseShortcut(shortcut)
  const wantMeta = isMac && wanted.mod
  const wantCtrl = !isMac && wanted.mod
  return (
    event.key.toLowerCase() === wanted.key &&
    event.metaKey === wantMeta &&
    event.ctrlKey === wantCtrl &&
    event.shiftKey === wanted.shift &&
    event.altKey === wanted.alt
  )
}

// Shows "Mod-Shift-p" the way the README writes shortcuts: "Ctrl+Shift+P"
// on Linux, and "Cmd+Shift+P" on macOS.
export function formatShortcut(shortcut: string, isMac: boolean): string {
  const parts = shortcut.split("-")
  const key = parts.pop() ?? ""
  const names = parts.map((part) => {
    if (part === "Mod") return isMac ? "Cmd" : "Ctrl"
    if (part === "Alt") return isMac ? "Option" : "Alt"
    return part
  })
  return [...names, key.length === 1 ? key.toUpperCase() : key].join("+")
}
