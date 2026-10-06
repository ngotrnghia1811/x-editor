import { editorViewCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import { TextSelection } from "@milkdown/kit/prose/state"
import { applyReplacements } from "./find-logic"
import { findReplacePluginKey, type FindReplaceMeta, type FindReplaceState } from "./find-replace-plugin"

export interface FindReplacePanelOptions {
  ctx: Ctx
  // Unit 28B: runs before the panel opens with `Mod-f`. A true result means
  // that another search took the key, for example the search of the
  // Markdown source in Source mode, and the panel stays closed.
  openElsewhere?: () => boolean
}

export interface FindReplacePanel {
  element: HTMLElement
  // Re-reads plugin state and repaints the match count and the toggle
  // controls. `document-session.ts` calls this from the same
  // `listenerApi.updated()` hook that already refreshes the toolbar, so
  // a remote peer's edit updates the match count here too, not only a
  // local one.
  refresh(): void
  // Opens the panel and focuses the search field, the same as `Mod-f`.
  // The command palette (round 19, I1) calls this.
  open(): void
  destroy(): void
}

function iconButton(label: string, glyph: string): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "x-find-replace-button"
  button.textContent = glyph
  button.setAttribute("aria-label", label)
  button.title = label
  return button
}

// Section 2.1 of the brief: `Mod-f` opens the panel, `Escape` closes it.
// `packages/editor/src/toolbar/toolbar-items.ts` and `extra-keymap.ts`
// define no shortcut on the letter `f` in any modifier combination (a
// direct grep found no `Mod-f` anywhere in `packages/editor/src`), so
// this claims it outright. This runs as a plain `window` keydown
// listener, the same pattern `file-transfer-controls.ts` already uses
// for `Mod-s`/`Mod-o`: both open/close a PANEL rather than running a
// ProseMirror command through `commandsCtx`, so a window-level listener
// is the smaller change here too, and it works whether the editor's own
// contenteditable currently holds focus or not.
export function createFindReplacePanel(options: FindReplacePanelOptions): FindReplacePanel {
  const { ctx } = options

  const root = document.createElement("div")
  root.className = "x-find-replace"
  root.setAttribute("role", "region")
  root.setAttribute("aria-label", "Find and replace")
  root.hidden = true

  const searchRow = document.createElement("div")
  searchRow.className = "x-find-replace-row"

  const searchInput = document.createElement("input")
  searchInput.type = "text"
  searchInput.className = "x-find-replace-input"
  searchInput.setAttribute("aria-label", "Find")
  searchInput.placeholder = "Find"

  const matchCount = document.createElement("span")
  matchCount.className = "x-find-replace-count"
  matchCount.setAttribute("aria-live", "polite")

  const previousButton = iconButton("Previous match (Shift+Enter)", "\u2191")
  const nextButton = iconButton("Next match (Enter)", "\u2193")
  const closeButton = iconButton("Close find and replace (Escape)", "\u2715")

  searchRow.append(searchInput, matchCount, previousButton, nextButton, closeButton)

  const optionsRow = document.createElement("div")
  optionsRow.className = "x-find-replace-row"

  const caseSensitiveLabel = document.createElement("label")
  caseSensitiveLabel.className = "x-find-replace-toggle"
  const caseSensitiveCheckbox = document.createElement("input")
  caseSensitiveCheckbox.type = "checkbox"
  caseSensitiveCheckbox.setAttribute("aria-label", "Case sensitive")
  caseSensitiveLabel.append(caseSensitiveCheckbox, document.createTextNode("Case sensitive"))

  const wholeWordLabel = document.createElement("label")
  wholeWordLabel.className = "x-find-replace-toggle"
  const wholeWordCheckbox = document.createElement("input")
  wholeWordCheckbox.type = "checkbox"
  wholeWordCheckbox.setAttribute("aria-label", "Whole word")
  wholeWordLabel.append(wholeWordCheckbox, document.createTextNode("Whole word"))

  optionsRow.append(caseSensitiveLabel, wholeWordLabel)

  const replaceRow = document.createElement("div")
  replaceRow.className = "x-find-replace-row"

  const replaceInput = document.createElement("input")
  replaceInput.type = "text"
  replaceInput.className = "x-find-replace-input"
  replaceInput.setAttribute("aria-label", "Replace with")
  replaceInput.placeholder = "Replace"

  const replaceButton = document.createElement("button")
  replaceButton.type = "button"
  replaceButton.className = "x-find-replace-button x-find-replace-text-button"
  replaceButton.textContent = "Replace"
  replaceButton.setAttribute("aria-label", "Replace this match")

  const replaceAllButton = document.createElement("button")
  replaceAllButton.type = "button"
  replaceAllButton.className = "x-find-replace-button x-find-replace-text-button"
  replaceAllButton.textContent = "Replace all"
  replaceAllButton.setAttribute("aria-label", "Replace every match")

  replaceRow.append(replaceInput, replaceButton, replaceAllButton)

  root.append(searchRow, optionsRow, replaceRow)

  function getView() {
    return ctx.get(editorViewCtx)
  }

  function currentState(): FindReplaceState | undefined {
    return findReplacePluginKey.getState(getView().state)
  }

  function dispatchMeta(meta: FindReplaceMeta): void {
    const view = getView()
    view.dispatch(view.state.tr.setMeta(findReplacePluginKey, meta))
  }

  function scrollToActiveMatch(): void {
    const state = currentState()
    if (!state || state.matches.length === 0) return
    const match = state.matches[state.activeIndex]
    if (!match) return
    const view = getView()
    const selection = TextSelection.near(view.state.doc.resolve(match.from))
    view.dispatch(view.state.tr.setSelection(selection).scrollIntoView())
  }

  function render(): void {
    const state = currentState()
    if (!state) return
    root.hidden = !state.open
    if (searchInput.value !== state.query) searchInput.value = state.query
    caseSensitiveCheckbox.checked = state.caseSensitive
    wholeWordCheckbox.checked = state.wholeWord
    if (state.query.length === 0) matchCount.textContent = ""
    else if (state.matches.length === 0) matchCount.textContent = "0 of 0"
    else matchCount.textContent = `${state.activeIndex + 1} of ${state.matches.length}`
  }

  function open(): void {
    dispatchMeta({ type: "open" })
    render()
    searchInput.focus()
    searchInput.select()
  }

  function close(): void {
    dispatchMeta({ type: "close" })
    render()
    getView().focus()
  }

  function runSearch(): void {
    dispatchMeta({
      type: "search",
      query: searchInput.value,
      caseSensitive: caseSensitiveCheckbox.checked,
      wholeWord: wholeWordCheckbox.checked,
    })
    render()
    scrollToActiveMatch()
  }

  function stepMatch(direction: 1 | -1): void {
    const state = currentState()
    if (!state || state.matches.length === 0) return
    const nextIndex = (state.activeIndex + direction + state.matches.length) % state.matches.length
    dispatchMeta({ type: "setActiveIndex", index: nextIndex })
    render()
    scrollToActiveMatch()
  }

  function replaceOne(): void {
    const state = currentState()
    if (!state || state.matches.length === 0) return
    const match = state.matches[state.activeIndex]
    if (!match) return
    const view = getView()
    // A normal ProseMirror transaction, so `ySyncPlugin` mirrors this
    // edit into the shared `Y.Doc` exactly like a typed keystroke would
    // (section 2.1 of the brief), and `yUndoPlugin` records it on the
    // normal undo stack.
    view.dispatch(applyReplacements(view.state.tr, [match], replaceInput.value))
    render()
  }

  function replaceAllMatches(): void {
    const state = currentState()
    if (!state || state.matches.length === 0) return
    const view = getView()
    view.dispatch(applyReplacements(view.state.tr, state.matches, replaceInput.value))
    render()
  }

  searchInput.addEventListener("input", runSearch)
  searchInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    stepMatch(event.shiftKey ? -1 : 1)
  })
  caseSensitiveCheckbox.addEventListener("change", runSearch)
  wholeWordCheckbox.addEventListener("change", runSearch)
  previousButton.addEventListener("click", () => stepMatch(-1))
  nextButton.addEventListener("click", () => stepMatch(1))
  closeButton.addEventListener("click", close)
  replaceButton.addEventListener("click", replaceOne)
  replaceAllButton.addEventListener("click", replaceAllMatches)

  function onWindowKeydown(event: KeyboardEvent): void {
    const modifierPressed = event.metaKey || event.ctrlKey
    if (modifierPressed && event.key.toLowerCase() === "f") {
      // Unit 28B: the search panel of the Markdown source took the key in
      // the source already.
      if (event.defaultPrevented) return
      event.preventDefault()
      if (options.openElsewhere?.()) return
      open()
      return
    }
    if (event.key === "Escape" && currentState()?.open) {
      event.preventDefault()
      close()
    }
  }
  window.addEventListener("keydown", onWindowKeydown)

  render()

  return {
    element: root,
    refresh: render,
    open,
    destroy(): void {
      window.removeEventListener("keydown", onWindowKeydown)
    },
  }
}
