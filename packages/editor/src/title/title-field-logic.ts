import { UNTITLED } from "../documents/derive-title"

// Round 22, title above the editor: the pure rules of the title field. No
// DOM code here, so `tests/title-field-logic.test.ts` runs them under plain
// Node. `title-field.ts` applies them.
//
// The field edits the same index entry as the sidebar rename
// (`documents/document-index.ts`), so the two stay one title:
// - A typed title becomes an explicit title. The first heading no longer
//   changes it (section 2.6).
// - An empty field gives the title back to the document. The index then
//   stores the derived title: the first level-1 heading, or "Untitled".

export const TITLE_PLACEHOLDER = UNTITLED

export interface TitleFacts {
  readonly title: string
  readonly titleIsExplicit: boolean
}

// The text the field shows for one index entry. A derived "Untitled" shows
// as an empty field with the placeholder, so the first key press does not
// have to delete a word first. An explicit "Untitled" stays text, because
// the user typed it.
export function titleFieldValue(facts: TitleFacts | null): string {
  if (!facts) return ""
  if (!facts.titleIsExplicit && facts.title === UNTITLED) return ""
  return facts.title
}

export type TitleCommit = { kind: "none" } | { kind: "rename"; title: string } | { kind: "clear" }

// What one commit of the field writes to the index.
// - The unchanged text writes nothing. WHY: a rename marks the title as
//   explicit and moves the document to the top of the list. A blur with no
//   edit must do neither. `resolveRenameTitle` has the same rule.
// - An empty field clears an explicit title. A title that follows the
//   document already needs no write.
// - Every other text is an explicit rename, trimmed.
export function resolveTitleCommit(facts: TitleFacts | null, draft: string): TitleCommit {
  if (!facts) return { kind: "none" }
  const trimmed = draft.trim()
  if (trimmed.length === 0) return facts.titleIsExplicit ? { kind: "clear" } : { kind: "none" }
  if (trimmed === titleFieldValue(facts)) return { kind: "none" }
  return { kind: "rename", title: trimmed }
}

export interface TitleKeyEvent {
  readonly key: string
  readonly isComposing: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

export interface TitleKeyFacts {
  // The caret sits after the last character, with no text selected.
  readonly caretAtEnd: boolean
  // The field holds text that is not saved yet.
  readonly dirty: boolean
}

export type TitleKeyAction = "commit-and-enter-body" | "revert" | null

// - Enter saves the title and moves the caret into the first line of the
//   document. ArrowDown does the same when the caret is at the end.
//   `body-entry.ts` decides where that first line is.
// - Escape puts the saved title back. With nothing to put back, Escape is
//   left alone, so focus mode can still use it.
// - A key with a modifier, or a key that an input method editor (IME) uses
//   to build a character, does nothing here.
export function titleKeyAction(event: TitleKeyEvent, facts: TitleKeyFacts): TitleKeyAction {
  if (event.isComposing) return null
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return null
  if (event.key === "Enter") return "commit-and-enter-body"
  if (event.key === "ArrowDown" && facts.caretAtEnd) return "commit-and-enter-body"
  if (event.key === "Escape" && facts.dirty) return "revert"
  return null
}

export const APP_NAME = "x-editor"

// The window title: the document title first, so a task switcher shows the
// part that differs between two windows.
export function windowTitleFor(title: string | null): string {
  const trimmed = title?.trim() ?? ""
  return trimmed.length > 0 ? `${trimmed} - ${APP_NAME}` : APP_NAME
}
