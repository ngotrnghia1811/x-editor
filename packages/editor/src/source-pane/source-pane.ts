import { copyText } from "../clipboard/copy-text"
import { splitSourceLines } from "../line-numbers/line-numbers-logic"
import { createSourcePaneController, parseStoredSourcePane, SOURCE_PANE_STORAGE_KEY } from "./source-pane-logic"

export interface SourcePane {
  isOpen(): boolean
  toggle(): void
  setOpen(open: boolean): void
  // Focus mode calls this. The pane hides, and its open state stays.
  setSuppressed(suppressed: boolean): void
  // The open document session binds itself here after its mount, and
  // unbinds itself in its teardown. Unit 27C: `readCopy` gives the text of
  // the Copy button, the export text, in which a document link is its text
  // only. With no `readCopy`, Copy takes the text that the pane shows.
  attach(read: () => string, readCopy?: () => string): void
  detach(): void
  noteChange(): void
  // Calls `listener` after each change of the open state, for example to
  // repaint the `aria-pressed` state of the toolbar button.
  subscribe(listener: () => void): () => void
  // Round 22 (Unit 22C): shows a number beside each Markdown line while
  // the "Line numbers" toggle is on.
  setLineNumbers(on: boolean): void
  destroy(): void
}

// A browser in private mode can throw on `localStorage` access. The same
// rule as the collapsed sidebar: a blocked storage API only means that the
// pane starts closed, never a crash.
function readStored(): boolean {
  try {
    return parseStoredSourcePane(window.localStorage.getItem(SOURCE_PANE_STORAGE_KEY))
  } catch {
    return false
  }
}

function writeStored(open: boolean): void {
  try {
    if (open) window.localStorage.setItem(SOURCE_PANE_STORAGE_KEY, "1")
    else window.localStorage.removeItem(SOURCE_PANE_STORAGE_KEY)
  } catch {
    // See `readStored` above.
  }
}

// How long "Copied" or the failure text stays next to the Copy button.
const COPY_STATUS_MS = 2000

// Round 22, read-only Markdown source pane. One pane for the whole page,
// created once in `main.ts` inside `#source-pane-root`, to the right of the
// editor column. It shows the text that File export writes, so the two
// always match. The pane never writes to the document.
// `source-pane-logic.ts` holds the debounce and the rule that a closed
// pane never serializes.
export function createSourcePane(root: HTMLElement): SourcePane {
  const region = document.createElement("section")
  region.className = "x-source-pane"
  region.id = "x-source-pane"
  region.setAttribute("role", "region")
  region.setAttribute("aria-label", "Markdown source")

  const header = document.createElement("div")
  header.className = "x-source-pane-header"

  const heading = document.createElement("h2")
  heading.className = "x-source-pane-title"
  heading.textContent = "Markdown source"

  // Announces the result of a copy. The element exists before the first
  // copy, so a screen reader reads the text that arrives later.
  const status = document.createElement("span")
  status.className = "x-source-pane-status"
  status.setAttribute("role", "status")

  const copyButton = document.createElement("button")
  copyButton.type = "button"
  copyButton.className = "x-source-pane-copy"
  copyButton.textContent = "Copy"
  copyButton.setAttribute("aria-label", "Copy the Markdown source")

  header.append(heading, status, copyButton)

  // `tabindex="0"`: a keyboard user can reach the text and scroll it with
  // the arrow keys. The element is not editable.
  const text = document.createElement("pre")
  text.className = "x-source-pane-text"
  text.tabIndex = 0
  text.setAttribute("aria-label", "Markdown of the open document, read only")

  region.append(header, text)
  root.appendChild(region)

  const listeners = new Set<() => void>()
  let readCopy: (() => string) | null = null
  let statusTimer: ReturnType<typeof setTimeout> | undefined

  let lineNumbers = false
  let shown: string | null = null

  // With line numbers, each Markdown line is its own element, and
  // `line-numbers.css` draws its number. Each element keeps the line break
  // at its end, so the text content of the pane stays the exact Markdown.
  function paint(): void {
    const markdown = shown ?? ""
    text.classList.toggle("has-line-numbers", lineNumbers)
    if (!lineNumbers) {
      text.textContent = markdown
      return
    }
    text.replaceChildren(
      ...splitSourceLines(markdown).map((line) => {
        const element = document.createElement("span")
        element.className = "x-source-line"
        element.textContent = line.text
        return element
      })
    )
  }

  const controller = createSourcePaneController({
    render: (markdown) => {
      shown = markdown
      paint()
    },
  })

  function applyOpen(open: boolean): void {
    controller.setOpen(open)
    root.hidden = !open
    writeStored(open)
    for (const listener of listeners) listener()
  }

  function showStatus(message: string, failed: boolean): void {
    clearTimeout(statusTimer)
    status.textContent = message
    status.classList.toggle("is-error", failed)
    statusTimer = setTimeout(() => {
      status.textContent = ""
    }, COPY_STATUS_MS)
  }

  // `copyText` tries the desktop clipboard bridge first, then
  // `navigator.clipboard`, then `execCommand`.
  copyButton.addEventListener("click", () => {
    const shown = controller.readNow()
    if (shown === null) return
    const markdown = readCopy ? readCopy() : shown
    void copyText(markdown).then((copied) => {
      // Unit 27C: the copy differs from the pane only in the document links.
      if (copied) showStatus(markdown === shown ? "Copied" : "Copied. Links to documents became plain titles.", false)
      else showStatus("Copy failed. Select the text and copy it with the keyboard.", true)
    })
  })

  applyOpen(readStored())

  return {
    isOpen: () => controller.isOpen(),
    toggle: () => applyOpen(!controller.isOpen()),
    setOpen: applyOpen,
    setSuppressed: (suppressed) => controller.setSuppressed(suppressed),
    attach: (read, copy) => {
      readCopy = copy ?? null
      controller.attach(read)
    },
    detach: () => {
      readCopy = null
      controller.detach()
    },
    noteChange: () => controller.noteChange(),
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setLineNumbers(on: boolean): void {
      if (on === lineNumbers) return
      lineNumbers = on
      paint()
    },
    destroy(): void {
      clearTimeout(statusTimer)
      controller.detach()
      listeners.clear()
      region.remove()
    },
  }
}
