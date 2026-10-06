import type { Ctx } from "@milkdown/kit/ctx"
import { linkSchema } from "@milkdown/kit/preset/commonmark"
import type { Mark } from "@milkdown/kit/prose/model"
import { Plugin, PluginKey, TextSelection, type EditorState } from "@milkdown/kit/prose/state"
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view"
import { $prose } from "@milkdown/kit/utils"
import { ySyncPluginKey } from "y-prosemirror"
import { moveActiveIndex } from "../palette/palette-logic"
import { documentIdFromHref, documentLinkHref } from "./document-link"
import {
  brokenLinkRanges,
  documentLinkAt,
  endsWithTrigger,
  pickerQueryAt,
  pickerRows,
  PICKER_TRIGGER,
  restoreReplacedDocumentLinks,
  type PickerDocument,
} from "./link-logic"

// Unit 27C, W3: the document links inside one editor:
// - the "[[" picker at the cursor,
// - a click on a document link opens the document in this window,
// - a link to a document that is not in the list shows the broken style,
// - the edit form of the Crepe link tooltip does not drop a document link.
// `main.ts` gives the facts of the page through `DocumentLinkHost`, and each
// document session passes it to `editor/create-editor.ts`.

export interface DocumentLinkHost {
  // The documents for the picker, in the order of the sidebar.
  listDocuments(): readonly PickerDocument[]
  // The id of the document in this editor.
  openId(): string | null
  // The id that a link to `id` opens now (`documents/document-index.ts`,
  // `resolveDocumentId`), or null for a document that is not in the list.
  resolve(id: string): string | null
  // Opens the target of a link, or shows the message of a missing document.
  openLink(id: string): void
  // Calls `listener` after each change of the list of documents.
  subscribe(listener: () => void): () => void
}

interface PickerState {
  // The position of the "[[".
  from: number
  // True when the command "Insert link to a document" typed the "[[".
  byCommand: boolean
}

type PickerMeta = { type: "open"; from: number; byCommand: boolean } | { type: "close" }

export const linkPickerKey = new PluginKey<PickerState | null>("xDocumentLinkPicker")
const brokenLinksKey = new PluginKey<DecorationSet>("xBrokenDocumentLinks")
const linkClickKey = new PluginKey("xDocumentLinkClick")
const linkGuardKey = new PluginKey("xDocumentLinkGuard")

let pickerCount = 0

// True when the step of `tr` ended its new text at `head`, so the user (or
// a paste) put the "[[" there, not a cursor move.
function insertedEndingAt(tr: { mapping: { maps: readonly { forEach(f: (a: number, b: number, c: number, d: number) => void): void }[] } }, head: number): boolean {
  const last = tr.mapping.maps[tr.mapping.maps.length - 1]
  let found = false
  last?.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
    if (newEnd === head && newEnd > newStart) found = true
  })
  return found
}

// True when a link can go at the cursor: in the text of a block that is not
// a code block, outside inline code and outside a link.
export function canInsertDocumentLink(state: EditorState): boolean {
  const { $from } = state.selection
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false
  return !$from.marks().some((mark) => mark.type.spec.code === true || mark.type.name === "link")
}

// The command "Insert link to a document": types "[[" at the cursor and
// opens the picker. Returns false when no link can go at the cursor.
export function openLinkPicker(view: EditorView): boolean {
  const { state } = view
  if (!canInsertDocumentLink(state)) return false
  const { from, to } = state.selection
  const tr = state.tr.insertText(PICKER_TRIGGER, from, to)
  tr.setMeta(linkPickerKey, { type: "open", from, byCommand: true } satisfies PickerMeta)
  // WHY the focus first: the picker shows only while the editor has the
  // focus, and it draws itself in the update of this dispatch.
  view.focus()
  view.dispatch(tr.scrollIntoView())
  return true
}

// The id of the document link at the cursor, or null.
export function documentLinkAtCursor(ctx: Ctx, state: EditorState): string | null {
  if (!state.selection.empty) {
    const link = documentLinkAt(state.doc, linkSchema.type(ctx), state.selection.from)
    return link && link.to >= state.selection.to ? link.id : null
  }
  return documentLinkAt(state.doc, linkSchema.type(ctx), state.selection.head)?.id ?? null
}

function pickerPlugin(ctx: Ctx, host: DocumentLinkHost): Plugin {
  const listId = `x-link-picker-${(pickerCount += 1)}`
  let rows: PickerDocument[] = []
  let activeIndex = 0
  let lastQuery: string | null = null
  let currentView: EditorView | null = null

  const element = document.createElement("div")
  element.className = "x-link-picker"
  element.hidden = true
  const heading = document.createElement("div")
  heading.className = "x-link-picker-heading"
  heading.textContent = "Link to a document"
  const list = document.createElement("ul")
  list.className = "x-link-picker-list"
  list.id = listId
  list.setAttribute("role", "listbox")
  list.setAttribute("aria-label", "Documents to link")
  const empty = document.createElement("p")
  empty.className = "x-link-picker-empty"
  empty.textContent = "No other document has this text in its title."
  element.append(heading, list, empty)
  // A click in the picker must not take the focus out of the editor.
  element.addEventListener("mousedown", (event) => event.preventDefault())

  function optionId(index: number): string {
    return `${listId}-option-${index}`
  }

  function close(view: EditorView, removeTrigger: boolean): void {
    const state = linkPickerKey.getState(view.state)
    const tr = view.state.tr.setMeta(linkPickerKey, { type: "close" } satisfies PickerMeta)
    if (state && removeTrigger) tr.delete(state.from, state.from + PICKER_TRIGGER.length)
    view.dispatch(tr)
  }

  function insert(view: EditorView, target: PickerDocument): void {
    const picker = linkPickerKey.getState(view.state)
    if (!picker) return
    const { state } = view
    const head = state.selection.head
    const linkType = linkSchema.type(ctx)
    const marks: Mark[] = state.doc.resolve(picker.from).marks().filter((mark) => mark.type !== linkType)
    const title = target.title
    const tr = state.tr.replaceWith(picker.from, head, state.schema.text(title, [...marks, linkType.create({ href: documentLinkHref(target.id), title: null })]))
    const end = picker.from + title.length
    // A plain space after the link, with no link mark. WHY: with the caret
    // at the end of the link, the next typed text went inside the link. No
    // space when a space or a line end follows already.
    const next = tr.doc.resolve(end).nodeAfter?.text?.charAt(0)
    const addSpace = next === undefined || !/\s/.test(next)
    if (addSpace) tr.insert(end, state.schema.text(" ", marks))
    tr.setSelection(TextSelection.create(tr.doc, end + (addSpace ? 1 : 0)))
    tr.setStoredMarks(marks)
    tr.setMeta(linkPickerKey, { type: "close" } satisfies PickerMeta)
    view.dispatch(tr.scrollIntoView())
    view.focus()
  }

  function paintActive(view: EditorView): void {
    const options = [...list.querySelectorAll<HTMLElement>("[role='option']")]
    options.forEach((option, index) => {
      const active = index === activeIndex
      option.classList.toggle("is-active", active)
      option.setAttribute("aria-selected", String(active))
      if (active) option.scrollIntoView({ block: "nearest" })
    })
    if (rows.length > 0) view.dom.setAttribute("aria-activedescendant", optionId(activeIndex))
    else view.dom.removeAttribute("aria-activedescendant")
  }

  function hide(view: EditorView | null): void {
    element.hidden = true
    lastQuery = null
    rows = []
    if (view) {
      view.dom.removeAttribute("aria-activedescendant")
      view.dom.removeAttribute("aria-controls")
      view.dom.removeAttribute("aria-expanded")
    }
  }

  function position(view: EditorView, from: number): void {
    const coords = view.coordsAtPos(from)
    element.style.left = `${Math.max(8, Math.min(coords.left, window.innerWidth - element.offsetWidth - 8))}px`
    const below = coords.bottom + 4
    const fitsBelow = below + element.offsetHeight <= window.innerHeight - 8
    element.style.top = `${fitsBelow ? below : Math.max(8, coords.top - element.offsetHeight - 4)}px`
  }

  function render(view: EditorView): void {
    const picker = linkPickerKey.getState(view.state)
    const query = picker ? pickerQueryAt(view.state.doc, picker.from, view.state.selection.head) : null
    if (!picker || query === null || !view.hasFocus()) {
      if (!element.hidden) hide(view)
      return
    }
    if (query !== lastQuery) activeIndex = 0
    lastQuery = query
    rows = pickerRows(host.listDocuments(), query, host.openId())
    activeIndex = rows.length === 0 ? 0 : Math.min(activeIndex, rows.length - 1)
    list.replaceChildren(
      ...rows.map((row, index) => {
        const option = document.createElement("li")
        option.className = "x-link-picker-option"
        option.id = optionId(index)
        option.setAttribute("role", "option")
        option.textContent = row.title
        option.addEventListener("mousemove", () => {
          if (activeIndex === index) return
          activeIndex = index
          paintActive(view)
        })
        option.addEventListener("click", () => insert(view, row))
        return option
      }),
    )
    empty.hidden = rows.length > 0
    element.hidden = false
    view.dom.setAttribute("aria-controls", listId)
    view.dom.setAttribute("aria-expanded", "true")
    paintActive(view)
    position(view, picker.from)
  }

  function onScroll(): void {
    if (!currentView || element.hidden) return
    const picker = linkPickerKey.getState(currentView.state)
    if (picker) position(currentView, picker.from)
  }

  return new Plugin<PickerState | null>({
    key: linkPickerKey,
    state: {
      init: () => null,
      apply(tr, value, _oldState, newState) {
        const meta = tr.getMeta(linkPickerKey) as PickerMeta | undefined
        if (meta?.type === "close") return null
        const { selection } = newState
        if (meta?.type === "open") {
          return selection.empty && pickerQueryAt(newState.doc, meta.from, selection.head) !== null ? { from: meta.from, byCommand: meta.byCommand } : null
        }
        if (value) {
          const from = tr.mapping.map(value.from, 1)
          if (!selection.empty || pickerQueryAt(newState.doc, from, selection.head) === null) return null
          return from === value.from ? value : { ...value, from }
        }
        // WHY not for a change from another machine: the picker opens for
        // the "[[" that this user typed.
        const sync = tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined
        if (!tr.docChanged || sync?.isChangeOrigin || !selection.empty) return null
        const head = selection.head
        if (!endsWithTrigger(newState, head) || !insertedEndingAt(tr, head)) return null
        return { from: head - PICKER_TRIGGER.length, byCommand: false }
      },
    },
    props: {
      handleDOMEvents: {
        // The picker belongs to the caret. It hides while the focus is
        // elsewhere, and shows again when the focus comes back.
        blur(view) {
          if (!element.hidden) hide(view)
          return false
        },
        focus(view) {
          requestAnimationFrame(() => {
            if (currentView === view) render(view)
          })
          return false
        },
      },
      handleKeyDown(view, event) {
        const picker = linkPickerKey.getState(view.state)
        if (!picker || element.hidden || event.isComposing) return false
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          if (rows.length === 0) return true
          activeIndex = moveActiveIndex(activeIndex, event.key === "ArrowDown" ? 1 : -1, rows.length)
          paintActive(view)
          return true
        }
        if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
          const row = rows[activeIndex]
          if (row) {
            insert(view, row)
            return true
          }
          close(view, false)
          return false
        }
        if (event.key === "Escape") {
          // The typed text stays. Only the "[[" that the command typed goes,
          // when the user typed nothing after it.
          const query = pickerQueryAt(view.state.doc, picker.from, view.state.selection.head)
          close(view, picker.byCommand && query === "")
          // WHY: the find panel closes on an Escape that reaches `window`.
          event.stopPropagation()
          return true
        }
        return false
      },
    },
    view(editorView) {
      currentView = editorView
      document.body.appendChild(element)
      window.addEventListener("scroll", onScroll, true)
      window.addEventListener("resize", onScroll)
      return {
        update: (view) => render(view),
        destroy: () => {
          hide(currentView)
          currentView = null
          window.removeEventListener("scroll", onScroll, true)
          window.removeEventListener("resize", onScroll)
          element.remove()
        },
      }
    },
  })
}

function brokenLinksPlugin(ctx: Ctx, host: DocumentLinkHost): Plugin {
  function decorate(state: EditorState): DecorationSet {
    const ranges = brokenLinkRanges(state.doc, linkSchema.type(ctx), (id) => host.resolve(id))
    if (ranges.length === 0) return DecorationSet.empty
    return DecorationSet.create(
      state.doc,
      ranges.map((range) => Decoration.inline(range.from, range.to, { class: "x-doc-link-broken", title: "The linked document was deleted." })),
    )
  }
  return new Plugin<DecorationSet>({
    key: brokenLinksKey,
    state: {
      init: (_config, state) => decorate(state),
      apply: (tr, value, _oldState, newState) => (tr.docChanged || tr.getMeta(brokenLinksKey) ? decorate(newState) : value),
    },
    props: {
      decorations: (state) => brokenLinksKey.getState(state),
    },
    view(editorView) {
      let frame: number | null = null
      let destroyed = false
      // The list of documents changed, for example a delete on another
      // machine, so a link can turn broken or whole again.
      const unsubscribe = host.subscribe(() => {
        if (frame !== null) return
        frame = requestAnimationFrame(() => {
          frame = null
          if (!destroyed) editorView.dispatch(editorView.state.tr.setMeta(brokenLinksKey, true))
        })
      })
      return {
        destroy: () => {
          destroyed = true
          if (frame !== null) cancelAnimationFrame(frame)
          unsubscribe()
        },
      }
    },
  })
}

function linkClickPlugin(host: DocumentLinkHost): Plugin {
  // The preview of the link tooltip of Crepe shows the address as a link
  // with `target="_blank"`. Its sanitizer turns a document address into an
  // empty one, and a click on it opened this page again in a new tab. A
  // click there opens the document in this window instead.
  function onPreviewClick(event: MouseEvent): void {
    const anchor = event.target instanceof Element ? event.target.closest(".milkdown-link-preview a.link-display") : null
    const id = anchor ? documentIdFromHref(anchor.textContent?.trim() ?? "") : null
    if (id === null) return
    event.preventDefault()
    event.stopPropagation()
    if (event.type === "click") host.openLink(id)
  }
  return new Plugin({
    key: linkClickKey,
    props: {
      handleDOMEvents: {
        // A plain click opens the document. WHY no modifier key: a document
        // link never leaves the app, so every click opens the document in
        // this window. A drag that selects text in the link opens nothing.
        click(view, event) {
          const anchor = event.target instanceof Element ? event.target.closest("a.x-doc-link") : null
          if (!anchor || !view.dom.contains(anchor) || event.button !== 0) return false
          event.preventDefault()
          if (!view.state.selection.empty) return true
          const id = anchor.getAttribute("data-x-doc-id")
          if (id) host.openLink(id)
          return true
        },
        // A middle click must not open the address in a new tab.
        auxclick(_view, event) {
          const anchor = event.target instanceof Element ? event.target.closest("a.x-doc-link") : null
          if (!anchor) return false
          event.preventDefault()
          return true
        },
      },
    },
    view() {
      document.addEventListener("click", onPreviewClick, true)
      document.addEventListener("auxclick", onPreviewClick, true)
      return {
        destroy: () => {
          document.removeEventListener("click", onPreviewClick, true)
          document.removeEventListener("auxclick", onPreviewClick, true)
        },
      }
    },
  })
}

function linkGuardPlugin(ctx: Ctx): Plugin {
  return new Plugin({
    key: linkGuardKey,
    appendTransaction: (transactions, oldState, newState) => restoreReplacedDocumentLinks(transactions, oldState, newState, linkSchema.type(ctx)),
  })
}

// The four plugins of the document links, for `editor.use`.
export function documentLinkPlugins(host: DocumentLinkHost) {
  return [
    $prose((ctx) => pickerPlugin(ctx, host)),
    $prose((ctx) => brokenLinksPlugin(ctx, host)),
    $prose(() => linkClickPlugin(host)),
    $prose((ctx) => linkGuardPlugin(ctx)),
  ]
}
