import type { DocumentIndexClient } from "../documents/document-index"
import { resolveTitleCommit, TITLE_PLACEHOLDER, titleFieldValue, titleKeyAction } from "./title-field-logic"

export interface TitleFieldOptions {
  documentIndex: DocumentIndexClient
  // The title that the open document gives itself now: its first level-1
  // heading, or "Untitled". An empty field stores this value.
  deriveTitle: () => string
  // Puts the caret at the start of the open document and focuses it.
  enterBody: () => void
}

export interface TitleField {
  element: HTMLElement
  // Round 22 (Unit 22D): a document switch starts. A text that is not saved
  // yet goes to the old document first. Then the field keeps its text and
  // takes no edit until `setDocument` binds the next document.
  beginSwitch(): void
  // Binds the field to one document, or to none after a switch that
  // failed. A text that is not saved yet goes to the old document first.
  setDocument(id: string | null): void
  // Unit 35B: binds the field to no document and shows `text`, read only.
  // An Opened row has no entry in the index. Its title is the name of its
  // file, and a rename of the file belongs to Finder.
  setFixedTitle(text: string): void
  // Unit 27A: puts the focus in the field with its text selected, for the
  // palette command "Rename this document". Enter saves, Escape keeps the
  // old title.
  focusForRename(): void
  destroy(): void
}

// Round 22, title above the editor. One field for the whole page, created
// once in `main.ts`, like the sidebar. It writes through the same index
// client as the sidebar rename, so a change here reaches the sidebar, the
// window title, and every other machine through the `__index` sync. A
// rename in the sidebar, here or on another machine, repaints the field.
//
// WHY a save on Enter and on blur, not on each key: each index write is a
// sync update to every machine, and a rename moves the document to the top
// of the list. `title-field-logic.ts` holds the rules.
export function createTitleField(options: TitleFieldOptions): TitleField {
  const { documentIndex } = options

  const root = document.createElement("div")
  root.className = "x-title"

  const input = document.createElement("input")
  input.type = "text"
  input.className = "x-title-input"
  input.placeholder = TITLE_PLACEHOLDER
  input.setAttribute("aria-label", "Document title")
  input.autocomplete = "off"
  input.spellcheck = true
  // WHY `readOnly` and not `disabled`: a disabled field turns grey and
  // loses the focus. The field was disabled for a moment on each document
  // switch, and that showed as a flash. A read-only field looks the same
  // and keeps the focus, and it still takes no typed text and no paste.
  input.readOnly = true
  root.appendChild(input)

  let currentId: string | null = null
  // `true` from the first key press until a save or an Escape.
  let dirty = false

  function facts() {
    return currentId === null ? null : documentIndex.snapshotDocument(currentId)
  }

  function paint(): void {
    const value = titleFieldValue(facts())
    // WHY only on a change: a write moves the caret to the end.
    if (input.value !== value) input.value = value
  }

  function commit(): void {
    if (!dirty) return
    dirty = false
    const id = currentId
    const result = resolveTitleCommit(facts(), input.value)
    if (id !== null && result.kind === "rename") documentIndex.renameDocument(id, result.title)
    if (id !== null && result.kind === "clear") documentIndex.clearExplicitTitle(id, options.deriveTitle())
    paint()
  }

  function revert(): void {
    dirty = false
    paint()
  }

  input.addEventListener("input", () => {
    dirty = true
  })

  input.addEventListener("keydown", (event) => {
    const caretAtEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length
    const action = titleKeyAction(event, { caretAtEnd, dirty })
    if (action === null) return
    event.preventDefault()
    // WHY: an Escape that reaches `window` also closes the find panel and
    // leaves focus mode. This Escape only put the saved title back.
    event.stopPropagation()
    if (action === "revert") {
      revert()
      return
    }
    commit()
    options.enterBody()
  })

  input.addEventListener("blur", commit)

  // WHY no repaint while the field holds text that is not saved: the
  // repaint replaces the text that the user typed so far. A rename from
  // the sidebar or from another machine shows after the save or the Escape.
  // WHY no repaint during a switch: with no document bound, the repaint
  // empties the field, and that shows as a flash too.
  const unsubscribe = documentIndex.subscribe(() => {
    if (!dirty && currentId !== null) paint()
  })

  return {
    element: root,

    beginSwitch(): void {
      commit()
      currentId = null
      dirty = false
      input.readOnly = true
    },

    setDocument(id: string | null): void {
      commit()
      currentId = id
      dirty = false
      input.readOnly = id === null
      paint()
    },

    setFixedTitle(text: string): void {
      commit()
      currentId = null
      dirty = false
      input.readOnly = true
      input.value = text
    },

    focusForRename(): void {
      if (currentId === null) return
      input.focus()
      input.select()
    },

    destroy(): void {
      unsubscribe()
      input.removeEventListener("blur", commit)
    },
  }
}
