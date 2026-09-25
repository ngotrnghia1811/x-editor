import { MIN_MAIN_WIDTH } from "../sidebar/sidebar-width"

// Round 22, read-only Markdown source pane: the parts with no DOM code, so
// `tests/source-pane-logic.test.ts` runs them under plain Node with fake
// timers. `source-pane.ts` applies them.

export const SOURCE_PANE_STORAGE_KEY = "x-editor.source-pane"

// The wait after the last edit before the pane serializes the document
// again. WHY 200 ms: a fast typist makes about 8 key presses a second, so a
// run of typing becomes one serialization, and the pane still reads as live.
export const SOURCE_PANE_DEBOUNCE_MS = 200

// The editor column keeps the minimum width that the sidebar resize
// promises (`sidebar/sidebar-width.ts`). The pane needs this much beside it.
export const MIN_EDITOR_COLUMN_WIDTH = MIN_MAIN_WIDTH
export const MIN_SOURCE_PANE_WIDTH = 280

export type SourcePaneLayout = "side" | "below"

// Where the pane goes in a main column of `mainWidth` pixels. Beside the
// editor column when both fit at their minimum widths, below it otherwise.
export function sourcePaneLayout(mainWidth: number): SourcePaneLayout {
  return mainWidth >= MIN_EDITOR_COLUMN_WIDTH + MIN_SOURCE_PANE_WIDTH ? "side" : "below"
}

export function parseStoredSourcePane(raw: string | null): boolean {
  return raw === "1"
}

export interface SourcePaneControllerOptions {
  // Paints the Markdown, or `null` for "no document", for example during a
  // document switch.
  render: (markdown: string | null) => void
  delayMs?: number
}

export interface SourcePaneController {
  isOpen(): boolean
  // `true` when the pane shows on screen: open, not hidden by focus mode,
  // and with a document to show.
  isVisible(): boolean
  setOpen(open: boolean): void
  // Focus mode hides the pane with no change to the open state.
  setSuppressed(suppressed: boolean): void
  // Binds the pane to one document. `read` returns the same text as File
  // export (`file-transfer/file-transfer-controls.ts`).
  attach(read: () => string): void
  detach(): void
  // A local or a remote edit changed the document.
  noteChange(): void
  // Serializes now. The Copy button calls this, so it never copies text
  // that a pending debounce has not painted yet.
  readNow(): string | null
}

// The pane serializes the document only while it shows. WHY: the Markdown
// serializer walks the whole document, and a closed pane has no use for
// the result. A change of state that makes the pane show paints it at
// once, so the pane never shows an old document.
export function createSourcePaneController(options: SourcePaneControllerOptions): SourcePaneController {
  const delayMs = options.delayMs ?? SOURCE_PANE_DEBOUNCE_MS
  let open = false
  let suppressed = false
  let read: (() => string) | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function visible(): boolean {
    return open && !suppressed && read !== null
  }

  function cancel(): void {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }

  function paintNow(): void {
    cancel()
    options.render(read ? read() : null)
  }

  // Runs a state change, then paints at once if the pane just began to show.
  function change(update: () => void): void {
    const wasVisible = visible()
    update()
    if (!visible()) {
      cancel()
      return
    }
    if (!wasVisible) paintNow()
  }

  return {
    isOpen: () => open,
    isVisible: visible,

    setOpen(next: boolean): void {
      change(() => {
        open = next
      })
    },

    setSuppressed(next: boolean): void {
      change(() => {
        suppressed = next
      })
    },

    attach(nextRead: () => string): void {
      cancel()
      read = nextRead
      if (visible()) paintNow()
    },

    detach(): void {
      cancel()
      read = null
      options.render(null)
    },

    noteChange(): void {
      if (!visible()) return
      cancel()
      timer = setTimeout(() => {
        timer = undefined
        if (visible() && read) options.render(read())
      }, delayMs)
    },

    readNow(): string | null {
      if (!read) return null
      cancel()
      const markdown = read()
      options.render(markdown)
      return markdown
    },
  }
}
