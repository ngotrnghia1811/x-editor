// Round 20, C1 item 1. The Electron renderer has no `window.prompt`: a call
// throws "prompt() is not supported." So the sidebar rename and the link
// and image insertion now edit in place, inside the page. This module
// holds the parts of that editing that need no DOM, so
// `tests/inline-edit-logic.test.ts` checks them under plain Node.

export type InlineEditKeyAction = "submit" | "cancel" | null

// Maps one key press inside an inline edit field to an action.
// `isComposing` is true while an input method editor (IME) builds a
// character. WHY it wins over the key: Enter then confirms the character,
// and Escape closes the IME candidate list. Neither key must end the edit.
export function inlineEditKeyAction(key: string, isComposing: boolean): InlineEditKeyAction {
  if (isComposing) return null
  if (key === "Enter") return "submit"
  if (key === "Escape") return "cancel"
  return null
}

export type InlineEditBlurAction = "commit" | "keep" | "refocus"

export interface InlineEditBlurFacts {
  // `true` when the blur moves the focus to another element of the page
  // (`relatedTarget` is not null), for example after Tab.
  focusMovedToElement: boolean
  // `true` after a pointer press outside the field since the edit began.
  pointerDownOutside: boolean
  // `document.hasFocus()` during the blur event.
  documentHasFocus: boolean
}

// Maps a blur of an inline edit field to an action.
// - A focus move to another element, or a click elsewhere, saves the edit.
// - A switch to another window or app keeps the field open. The page keeps
//   the field as its focused element, so the focus comes back with the
//   window.
// - A focus loss with no user action in the page puts the focus back in
//   the field. WHY (Unit 23A, my-mini verify-desktop flake): such a loss
//   saved the text typed so far and closed the field. The keys typed next
//   then reached a sidebar button, and a typed space clicked it.
export function inlineEditBlurAction(facts: InlineEditBlurFacts): InlineEditBlurAction {
  if (facts.focusMovedToElement || facts.pointerDownOutside) return "commit"
  if (!facts.documentHasFocus) return "keep"
  return "refocus"
}

export interface InlineEditSession<T> {
  commit(value: T): void
  cancel(): void
  isSettled(): boolean
}

export interface InlineEditHandlers<T> {
  onCommit(value: T): void
  onCancel(): void
}

// One edit ends exactly once: the first `commit` or `cancel` call wins, and
// every later call does nothing. WHY: one edit can end through two events.
// Enter commits and removes the field, and the removal can fire `blur`,
// which commits again. A second rename write bumps the document to the top
// of the list again and sends a second sync update.
export function createInlineEditSession<T>(handlers: InlineEditHandlers<T>): InlineEditSession<T> {
  let settled = false
  return {
    commit(value: T): void {
      if (settled) return
      settled = true
      handlers.onCommit(value)
    },
    cancel(): void {
      if (settled) return
      settled = true
      handlers.onCancel()
    },
    isSettled(): boolean {
      return settled
    },
  }
}

// Returns the title to save, or `null` when the rename must write nothing.
// - Empty or whitespace-only text cancels, the same as Escape.
// - The unchanged title writes nothing. WHY: a rename write marks the title
//   as explicit, which stops the title from following the first heading,
//   and it moves the document to the top of the list. A blur with no edit,
//   for example a click elsewhere, must not do either.
export function resolveRenameTitle(currentTitle: string, draft: string): string | null {
  const trimmed = draft.trim()
  if (trimmed.length === 0) return null
  if (trimmed === currentTitle) return null
  return trimmed
}

export interface LinkFormValues {
  href: string
}

// The link form has one field, `url`. Returns `null` when it holds no text.
export function readLinkFormValues(values: Readonly<Record<string, string | undefined>>): LinkFormValues | null {
  const href = (values["url"] ?? "").trim()
  return href.length > 0 ? { href } : null
}

export interface ImageFormValues {
  src: string
  alt: string
}

// The image form has a required `src` field and an optional `alt` field.
// Returns `null` when `src` holds no text.
export function readImageFormValues(values: Readonly<Record<string, string | undefined>>): ImageFormValues | null {
  const src = (values["src"] ?? "").trim()
  if (src.length === 0) return null
  return { src, alt: (values["alt"] ?? "").trim() }
}

export interface InlineFormPlacementInput {
  // The selection start, in viewport pixels.
  anchorLeft: number
  anchorBottom: number
  // The positioned element that holds the form, in viewport pixels.
  containerLeft: number
  containerTop: number
  containerWidth: number
  formWidth: number
  // The space between the selection line and the form.
  gap: number
}

// Places the form under the selection start, in the coordinates of its
// positioned container. The form never sticks out past the right edge of
// the container, and never past its left edge either.
export function placeInlineForm(input: InlineFormPlacementInput): { left: number; top: number } {
  const maxLeft = Math.max(0, input.containerWidth - input.formWidth)
  const left = Math.min(Math.max(0, input.anchorLeft - input.containerLeft), maxLeft)
  return { left: Math.round(left), top: Math.round(input.anchorBottom - input.containerTop + input.gap) }
}
