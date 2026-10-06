import { editorViewCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import { TextSelection } from "@milkdown/kit/prose/state"
import { extractOutline, findNearestEntryIndex, type OutlineEntry } from "./outline-logic"

const COLLAPSE_STORAGE_KEY = "x-editor.outline-collapsed"

// Mirrors `sidebar.ts`'s own `readCollapsed`/`writeCollapsed` pair: a
// blocked `localStorage` (private browsing) must degrade to "always
// expanded", never throw.
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) window.localStorage.setItem(COLLAPSE_STORAGE_KEY, "1")
    else window.localStorage.removeItem(COLLAPSE_STORAGE_KEY)
  } catch {
    // See `readCollapsed` above.
  }
}

export interface OutlinePanel {
  element: HTMLElement
  // Binds the panel to the current document session's `ctx` and paints
  // the first list. `document-session.ts` calls this once, right after
  // the editor for the newly opened document is ready.
  attach(ctx: Ctx): void
  // Re-reads the heading list and repaints. `document-session.ts` calls
  // this from the same `listenerApi.updated()`/`selectionUpdated()`
  // hooks that already refresh the toolbar, so the outline reacts to a
  // heading added, removed, renamed, or re-levelled (`updated`), and to
  // the cursor moving into a new section (`selectionUpdated`), including
  // a change that arrived from a remote peer, not only a local edit.
  refresh(): void
  // Unbinds from the just-closed session and clears the list, so the
  // previous document's headings never flash on screen during the brief
  // gap before the next session's own `attach` call runs.
  detach(): void
  // Unit 27A: the headings of the open document, for the palette rows
  // "Go to heading: ...", and the jump of one row.
  entries(): readonly OutlineEntry[]
  jumpTo(entry: OutlineEntry): void
  // Unit 28B: the open session handles the jump in its own way, for
  // example in the Markdown source in Source mode. The handler gets the
  // index of the heading in the order of the document, and returns true
  // when it did the jump. `null` removes the handler.
  setJumpHandler(handler: ((entry: OutlineEntry, index: number) => boolean) | null): void
  // Unit 27A: the same action as the "Outline" button.
  toggleCollapsed(): void
}

// Section 2.3 (document outline). `main.ts` creates this panel ONCE and
// appends its `element` into `#sidebar-root`, right after
// `createSidebar(...)`'s own element, so both share the same
// `.x-sidebar` root `sidebar.ts` already builds. That sharing is
// deliberate: the `.x-sidebar.is-collapsed .x-outline-panel` rule in
// `sidebar.css` hides this panel with no extra JavaScript whenever the
// OUTER sidebar itself is collapsed, because there is no room left to
// show it in the 2.8rem collapsed width. This panel's OWN collapse
// toggle, below, is a second, independent state, for hiding only the
// heading list while keeping the rest of the sidebar open.
export function createOutlinePanel(): OutlinePanel {
  const root = document.createElement("section")
  root.className = "x-outline-panel"
  root.setAttribute("aria-label", "Document outline")
  // Section 2.3: "Hide the panel when the document has no heading."
  // Starts hidden; the first `attach()` call reveals it once real
  // headings exist.
  root.hidden = true

  const header = document.createElement("div")
  header.className = "x-outline-header"

  const collapseButton = document.createElement("button")
  collapseButton.type = "button"
  collapseButton.className = "x-outline-collapse-button"
  // Round 19, A5: the accessible name starts with the visible word
  // "Outline", so a speech-input user can say what they see.
  collapseButton.setAttribute("aria-label", "Outline, collapse or expand")
  collapseButton.textContent = "Outline"

  header.appendChild(collapseButton)

  const list = document.createElement("ul")
  list.className = "x-outline-list"
  list.id = "x-outline-heading-list"
  list.setAttribute("aria-label", "Headings")

  // Round 19, A5: a disclosure button, for the same reason as the sidebar
  // collapse button in `sidebar.ts`.
  collapseButton.setAttribute("aria-controls", list.id)

  root.append(header, list)

  let collapsed = readCollapsed()
  function applyCollapsed(): void {
    root.classList.toggle("is-collapsed", collapsed)
    collapseButton.setAttribute("aria-expanded", String(!collapsed))
  }
  applyCollapsed()

  function toggleCollapsed(): void {
    collapsed = !collapsed
    applyCollapsed()
    writeCollapsed(collapsed)
  }
  collapseButton.addEventListener("click", toggleCollapsed)

  let currentCtx: Ctx | null = null
  let entries: OutlineEntry[] = []

  let jumpHandler: ((entry: OutlineEntry, index: number) => boolean) | null = null

  function jumpTo(entry: OutlineEntry): void {
    if (!currentCtx) return
    const view = currentCtx.get(editorViewCtx)
    if (jumpHandler) {
      const index = extractOutline(view.state.doc).findIndex((candidate) => candidate.pos === entry.pos)
      if (index >= 0 && jumpHandler(entry, index)) return
    }
    // `entry.pos` is the position right BEFORE the heading node's own
    // opening token. One step further in lands inside its text content,
    // which is where a reader expects the cursor to land.
    const target = Math.min(entry.pos + 1, view.state.doc.content.size)
    const selection = TextSelection.near(view.state.doc.resolve(target))
    view.dispatch(view.state.tr.setSelection(selection).scrollIntoView())
    view.focus()
  }

  function render(): void {
    const view = currentCtx?.get(editorViewCtx)
    const cursorPos = view ? view.state.selection.from : -1
    const nearestIndex = findNearestEntryIndex(entries, cursorPos)

    root.hidden = entries.length === 0
    list.replaceChildren(
      ...entries.map((entry, index) => {
        const item = document.createElement("li")
        item.className = "x-outline-item"
        item.dataset["level"] = String(entry.level)
        if (index === nearestIndex) item.classList.add("is-current")

        const label = entry.text.length > 0 ? entry.text : "(empty heading)"
        const button = document.createElement("button")
        button.type = "button"
        button.className = "x-outline-item-button"
        button.textContent = label
        button.setAttribute("aria-label", `Jump to heading: ${label}`)
        button.addEventListener("click", () => jumpTo(entry))

        item.appendChild(button)
        return item
      }),
    )
  }

  return {
    element: root,

    attach(ctx: Ctx): void {
      currentCtx = ctx
      entries = extractOutline(ctx.get(editorViewCtx).state.doc)
      render()
    },

    refresh(): void {
      if (!currentCtx) return
      entries = extractOutline(currentCtx.get(editorViewCtx).state.doc)
      render()
    },

    detach(): void {
      currentCtx = null
      entries = []
      root.hidden = true
      list.replaceChildren()
    },

    entries(): readonly OutlineEntry[] {
      return currentCtx ? extractOutline(currentCtx.get(editorViewCtx).state.doc) : []
    },

    jumpTo,

    setJumpHandler(handler): void {
      jumpHandler = handler
    },

    toggleCollapsed,
  }
}
