import type { EditorView } from "@milkdown/kit/prose/view"
import { createInlineEditSession, inlineEditKeyAction, placeInlineForm } from "./inline-edit-logic"

export interface InlineFormField {
  // The key of this field in the values that `onSubmit` receives.
  name: string
  // The visible label, which is also the accessible name of the field.
  label: string
  placeholder: string
  required: boolean
}

export interface InlineFormOptions {
  view: EditorView
  // The accessible name of the form, for example "Insert link".
  title: string
  fields: readonly InlineFormField[]
  submitLabel: string
  // Runs once, after the form closes and the editor has focus again.
  onSubmit: (values: Record<string, string>) => void
}

// The space between the selection line and the form, in pixels.
const FORM_GAP_PX = 6

// Only one inline form is open at a time, across every editor.
let closeActiveForm: (() => void) | null = null

// Closes the open inline form, if one is open, and changes nothing.
export function closeInlineForm(): void {
  closeActiveForm?.()
}

// Round 20, C1 item 1: a small form under the selection, in place of
// `window.prompt`, which the Electron renderer does not support.
// - Enter submits. The browser submits the form on Enter in a field.
// - Escape and the Cancel button close the form and put focus back into
//   the editor, so the user can keep writing.
// - A click elsewhere in the page closes the form and leaves focus there.
// - A switch to another application keeps the form open, so the user can
//   copy a URL from a browser and paste it here.
// WHY the form lives inside the editor container (`view.dom.parentElement`):
// Milkdown removes that container when the editor view is destroyed, so a
// document switch takes an open form away with it.
export function openInlineForm(options: InlineFormOptions): void {
  closeInlineForm()
  const { view } = options
  const container = view.dom.parentElement
  if (!container) {
    console.error("[x-editor] the inline form did not open: the editor has no container element")
    return
  }

  const form = document.createElement("form")
  form.className = "x-inline-form"
  form.setAttribute("aria-label", options.title)

  const inputs = options.fields.map((field) => {
    const label = document.createElement("label")
    label.className = "x-inline-form-label"
    const text = document.createElement("span")
    text.className = "x-inline-form-label-text"
    text.textContent = field.label
    const input = document.createElement("input")
    // WHY `text`, not `url`: a relative link, for example `#usage` or
    // `notes.md`, is valid Markdown, and the `url` type refuses it.
    input.type = "text"
    input.name = field.name
    input.className = "x-inline-form-input"
    input.placeholder = field.placeholder
    input.required = field.required
    input.autocomplete = "off"
    input.spellcheck = false
    label.append(text, input)
    form.appendChild(label)
    return input
  })

  const submitButton = document.createElement("button")
  submitButton.type = "submit"
  submitButton.className = "x-inline-form-button x-inline-form-submit"
  submitButton.textContent = options.submitLabel

  const cancelButton = document.createElement("button")
  cancelButton.type = "button"
  cancelButton.className = "x-inline-form-button"
  cancelButton.textContent = "Cancel"
  form.append(submitButton, cancelButton)

  function readValues(): Record<string, string> {
    return Object.fromEntries(inputs.map((input) => [input.name, input.value]))
  }

  function teardown(): void {
    form.remove()
    if (closeActiveForm === closeWithoutFocus) closeActiveForm = null
  }

  const session = createInlineEditSession<Record<string, string>>({
    onCommit: (values) => {
      teardown()
      // A document switch destroys the view. The command must not run
      // against the next document instead.
      if (view.isDestroyed) return
      view.focus()
      options.onSubmit(values)
    },
    onCancel: teardown,
  })

  function closeWithoutFocus(): void {
    session.cancel()
  }

  function cancelAndFocusEditor(): void {
    if (session.isSettled()) return
    session.cancel()
    if (!view.isDestroyed) view.focus()
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault()
    session.commit(readValues())
  })

  form.addEventListener("keydown", (event) => {
    if (inlineEditKeyAction(event.key, event.isComposing) !== "cancel") return
    event.preventDefault()
    // WHY: `find-replace-panel.ts` closes the find panel on an Escape that
    // reaches `window`. An Escape meant for this form must not close it.
    event.stopPropagation()
    cancelAndFocusEditor()
  })

  cancelButton.addEventListener("click", cancelAndFocusEditor)

  form.addEventListener("focusout", (event) => {
    const next = event.relatedTarget
    if (next instanceof Node && form.contains(next)) return
    // WHY one task later: focus has settled by then. `document.hasFocus()`
    // is false when the whole window lost focus, which keeps the form.
    window.setTimeout(() => {
      if (session.isSettled() || !document.hasFocus()) return
      if (form.contains(document.activeElement)) return
      session.cancel()
    }, 0)
  })

  container.appendChild(form)
  const anchor = view.coordsAtPos(view.state.selection.from)
  const box = container.getBoundingClientRect()
  const place = placeInlineForm({
    anchorLeft: anchor.left,
    anchorBottom: anchor.bottom,
    containerLeft: box.left,
    containerTop: box.top,
    containerWidth: box.width,
    formWidth: form.offsetWidth,
    gap: FORM_GAP_PX,
  })
  form.style.left = `${place.left}px`
  form.style.top = `${place.top}px`
  closeActiveForm = closeWithoutFocus

  // WHY a microtask: a toolbar button focuses the editor right after its
  // command runs (`toolbar.ts`). Focus moves to the field after that.
  queueMicrotask(() => {
    if (!session.isSettled()) inputs[0]?.focus()
  })
}
