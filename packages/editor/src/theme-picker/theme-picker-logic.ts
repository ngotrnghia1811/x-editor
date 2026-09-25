import type { ThemeName } from "../themes"

// Round 22 (Unit 22C), theme preview picker: the parts with no DOM code, so
// `tests/theme-picker-logic.test.ts` runs them under plain Node.
// `theme-picker.ts` applies them.

// The theme that the page shows. Two inputs decide it:
// - the committed theme: the one stored in the `meta` map of the open
//   document (`collab/theme-sync.ts`), local or remote;
// - the preview theme: the card under the pointer or with the keyboard
//   focus while the picker is open.
// The page shows the preview when one is set, and the committed theme
// otherwise. WHY one place for this rule: a remote theme change during a
// preview must update the committed theme with no change to the page, and
// the end of the preview must show the newest committed theme.
export interface ThemeDisplay {
  setCommitted(theme: ThemeName): void
  setPreview(theme: ThemeName | null): void
  committed(): ThemeName
  displayed(): ThemeName
}

export function createThemeDisplay(apply: (theme: ThemeName) => void, initial: ThemeName = "default"): ThemeDisplay {
  let committed = initial
  let preview: ThemeName | null = null
  let shown: ThemeName | null = null

  function paint(): void {
    const next = preview ?? committed
    if (next === shown) return
    shown = next
    apply(next)
  }

  return {
    setCommitted(theme: ThemeName): void {
      committed = theme
      paint()
    },
    setPreview(theme: ThemeName | null): void {
      preview = theme
      paint()
    },
    committed: () => committed,
    displayed: () => preview ?? committed,
  }
}

export interface ThemePickerControllerOptions {
  display: ThemeDisplay
  // Writes the chosen theme for the open document. The session passes
  // `themeState.set`, which writes the `meta` map through `bindThemeMeta`.
  // Only `choose` calls this. A preview never does.
  commit: (theme: ThemeName) => void
}

export interface ThemePickerController {
  isOpen(): boolean
  open(): void
  // The pointer is over a card, or a card has the keyboard focus. The page
  // shows that theme. Nothing is written.
  preview(theme: ThemeName): void
  // Enter or a click: write the theme, end the preview, close.
  choose(theme: ThemeName): void
  // Escape, a click outside, or a document switch: end the preview, which
  // shows the committed theme again, and close. Nothing is written.
  cancel(): void
}

export function createThemePickerController(options: ThemePickerControllerOptions): ThemePickerController {
  let open = false

  return {
    isOpen: () => open,

    open(): void {
      open = true
    },

    preview(theme: ThemeName): void {
      if (!open) return
      options.display.setPreview(theme)
    },

    choose(theme: ThemeName): void {
      if (!open) return
      open = false
      // The write first: the page then goes from the preview straight to
      // the new committed theme, with no step back to the old one.
      options.commit(theme)
      options.display.setPreview(null)
    },

    cancel(): void {
      if (!open) return
      open = false
      options.display.setPreview(null)
    },
  }
}

export type PickerKeyAction = { kind: "move"; index: number } | { kind: "choose" } | { kind: "cancel" } | null

// The keyboard of the card grid. `columns` is the number of cards in one
// row on screen now. Arrow keys move one card left or right, or one row up
// or down, and stop at the edges. Home and End go to the first and the
// last card. Down from a row above a short last row, with no card right
// below, goes to the last card.
export function pickerKeyAction(key: string, index: number, count: number, columns: number): PickerKeyAction {
  if (count <= 0) return key === "Escape" ? { kind: "cancel" } : null
  const last = count - 1
  const width = Math.max(1, columns)
  const current = Math.min(Math.max(index, 0), last)
  switch (key) {
    case "ArrowRight":
      return { kind: "move", index: Math.min(current + 1, last) }
    case "ArrowLeft":
      return { kind: "move", index: Math.max(current - 1, 0) }
    case "ArrowDown": {
      if (current + width <= last) return { kind: "move", index: current + width }
      const onLastRow = Math.floor(current / width) === Math.floor(last / width)
      return { kind: "move", index: onLastRow ? current : last }
    }
    case "ArrowUp":
      return { kind: "move", index: current - width >= 0 ? current - width : current }
    case "Home":
      return { kind: "move", index: 0 }
    case "End":
      return { kind: "move", index: last }
    case "Enter":
    case " ":
      return { kind: "choose" }
    case "Escape":
      return { kind: "cancel" }
    default:
      return null
  }
}

// The number of cards in the first row, from the top edge of each card.
export function columnsFromTops(tops: readonly number[]): number {
  const first = tops[0]
  if (first === undefined) return 1
  let columns = 0
  for (const top of tops) {
    if (Math.abs(top - first) > 1) break
    columns += 1
  }
  return columns
}
