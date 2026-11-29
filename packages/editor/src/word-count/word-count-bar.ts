import { editorViewCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import type { StatusPathSource } from "./status-path-source"
import { createStatusPathView } from "./status-path-view"
import { countWords } from "./word-count-logic"

export interface WordCountBarOptions {
  ctx: Ctx
  // Unit 38J: the path of the document, after the count. No source, no path.
  statusPath?: StatusPathSource
}

export interface WordCountBar {
  element: HTMLElement
  // Recomputes and repaints the count, debounced internally, so a caller
  // can call this from every keystroke's own update hook with no
  // per-keystroke cost of its own.
  scheduleUpdate(): void
  destroy(): void
}

// Section 2.2 of the brief: "it must update as the user types, and it
// must not run on every keystroke. Debounce it. Name the interval in a
// comment." 400ms reads as live to a typing user, while still
// collapsing a fast run of keystrokes into one recount instead of one
// recount per character.
const WORD_COUNT_DEBOUNCE_MS = 400

function pluralize(count: number, singular: string): string {
  return count === 1 ? singular : `${singular}s`
}

function formatReadingTime(minutes: number): string {
  if (minutes === 0) return "0 min read"
  return `${minutes} min read`
}

// Section 2.2: a live word, character, and reading-time count in the
// editor chrome, in its own status area rather than the toolbar button
// row. Appended as a sibling of `.x-toolbar` inside `#toolbar-root`
// (`document-session.ts`), the same way `find-replace-panel.ts`'s panel
// is, so neither one joins the toolbar's own `role="toolbar"` roving
// tabindex group.
export function createWordCountBar(options: WordCountBarOptions): WordCountBar {
  const { ctx } = options

  const root = document.createElement("div")
  root.className = "x-word-count-bar"
  // WHY not a live region (round 19, A3): this bar repaints after every
  // pause in typing, so a live region made a screen reader read the count
  // aloud again and again while the user wrote. The count is still in the
  // page, where a screen reader user can read it on demand. The old
  // `aria-label` went with the old `role="status"`, because a label on an
  // element with no role is not announced.
  root.setAttribute("aria-live", "off")

  // The count has its own element, because the row also holds the local
  // save indicator (`save-indicator/save-indicator.ts`), which
  // `document-session.ts` appends after this element. A write to the row's
  // own `textContent` deletes that indicator.
  const countText = document.createElement("span")
  countText.className = "x-word-count-text"
  root.appendChild(countText)

  // Unit 38J (Q-A 38.2): the path of the document follows the count. The area
  // is in the bar even with no path, so the items at the right keep their place.
  const pathView = createStatusPathView(options.statusPath)
  root.appendChild(pathView.element)

  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  function render(): void {
    const view = ctx.get(editorViewCtx)
    const { selection } = view.state
    const hasSelection = !selection.empty
    const result = countWords(view.state.doc, hasSelection ? { from: selection.from, to: selection.to } : undefined)
    const prefix = hasSelection ? "Selection: " : ""
    countText.textContent =
      `${prefix}${result.words} ${pluralize(result.words, "word")}, ` +
      `${result.characters} ${pluralize(result.characters, "character")}, ` +
      formatReadingTime(result.readingTimeMinutes)
  }

  // The first paint runs immediately, not debounced, so opening or
  // switching to a document shows a correct count right away instead of
  // a blank bar for the first `WORD_COUNT_DEBOUNCE_MS`.
  render()

  return {
    element: root,

    scheduleUpdate(): void {
      window.clearTimeout(debounceTimer)
      debounceTimer = setTimeout(render, WORD_COUNT_DEBOUNCE_MS)
    },

    destroy(): void {
      window.clearTimeout(debounceTimer)
      pathView.destroy()
    },
  }
}
