import { copyText } from "../clipboard/copy-text"
import { anchorOfContextMenu, createRowMenu, type RowMenu } from "../sidebar/row-menu"
import { copiedMessage, splitStatusPath } from "./status-path-logic"
import type { StatusPathSource } from "./status-path-source"

// Unit 38J (Q-A 38.2): the path of the open document, in the status line after
// the word count. The DOM is thin. The rules are in `status-path-logic.ts`.
//
//   <span class="x-status-path-area">
//     <span class="x-status-path-sep">·</span>
//     <button class="x-status-path" title="<full path>">
//       <span class="x-status-path-head">/Users/me/Documents</span>
//       <span class="x-status-path-tail">/Notes.md</span>
//     </button>
//     <span class="x-status-path-note" role="status">Path copied</span>
//   </span>
//
// The area is always in the bar, so the save indicator and the connection row
// keep their place at the right end when no path is known.

// WHY 2 s: long enough to read two words, short enough that the note is gone
// before the next look at the bar.
const NOTE_MS = 2000

// A path can change after the index changed: the sync folder writes the new
// file name 300 ms later (`LAYOUT_DELAY_MS`), and the main process moves the
// file in that call. The first read follows the change, the second one covers a
// slow disk.
const REREAD_DELAYS_MS: readonly number[] = [700, 2500]

export interface StatusPathView {
  element: HTMLElement
  // Reads the path again now.
  refresh(): Promise<void>
  destroy(): void
}

export function createStatusPathView(source: StatusPathSource | undefined): StatusPathView {
  const area = document.createElement("span")
  area.className = "x-status-path-area"

  let current: string | null = null
  let disposed = false
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  const rereadTimers: ReturnType<typeof setTimeout>[] = []
  let menu: RowMenu | null = null

  const separator = document.createElement("span")
  separator.className = "x-status-path-sep"
  separator.setAttribute("aria-hidden", "true")
  separator.textContent = "\u00b7"

  const button = document.createElement("button")
  button.type = "button"
  button.className = "x-status-path"
  const head = document.createElement("span")
  head.className = "x-status-path-head"
  const tail = document.createElement("span")
  tail.className = "x-status-path-tail"
  button.append(head, tail)

  const note = document.createElement("span")
  note.className = "x-status-path-note"
  note.setAttribute("role", "status")

  function showNote(text: string): void {
    note.textContent = text
    window.clearTimeout(noteTimer)
    noteTimer = setTimeout(() => {
      note.textContent = ""
    }, NOTE_MS)
  }

  function paint(path: string | null): void {
    if (path === current) return
    current = path
    if (path === null) {
      area.replaceChildren()
      return
    }
    const parts = splitStatusPath(path)
    head.textContent = parts.head
    tail.textContent = parts.tail
    // WHY the full text in the title and in the label: the visible text can
    // show "..." in the middle.
    button.title = path
    button.setAttribute("aria-label", `File path: ${path}. Press to copy.`)
    area.replaceChildren(separator, button, note)
  }

  async function refresh(): Promise<void> {
    if (!source || disposed) return
    let path: string | null
    try {
      path = await source.read()
    } catch {
      path = null
    }
    if (!disposed) paint(path)
  }

  button.addEventListener("click", () => {
    if (current === null) return
    void copyText(current).then((copied) => {
      if (!disposed) showNote(copiedMessage(copied))
    })
  })

  const reveal = source?.reveal
  if (reveal) {
    button.addEventListener("contextmenu", (event) => {
      if (current === null) return
      event.preventDefault()
      menu ??= createRowMenu()
      menu.open({
        label: "Actions for the file path",
        items: [{ action: "reveal", label: reveal.label }],
        currentColor: null,
        anchor: anchorOfContextMenu(event, button),
        opener: null,
        onAction: () => reveal.run(),
        onColor: () => undefined,
        onClose: () => undefined,
      })
    })
  }

  function scheduleReread(): void {
    for (const timer of rereadTimers) window.clearTimeout(timer)
    rereadTimers.length = 0
    for (const delay of REREAD_DELAYS_MS) rereadTimers.push(setTimeout(() => void refresh(), delay))
  }
  const unsubscribe = source?.subscribe(scheduleReread)

  void refresh()

  return {
    element: area,
    refresh,
    destroy(): void {
      disposed = true
      unsubscribe?.()
      window.clearTimeout(noteTimer)
      for (const timer of rereadTimers) window.clearTimeout(timer)
      menu?.close()
    },
  }
}
