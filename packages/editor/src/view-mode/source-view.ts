import { defaultKeymap, history, historyKeymap, redo, redoDepth, undo, undoDepth } from "@codemirror/commands"
import { html } from "@codemirror/lang-html"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { ensureSyntaxTree, HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { languages } from "@codemirror/language-data"
import { openSearchPanel, closeSearchPanel, search, searchKeymap, searchPanelOpen } from "@codemirror/search"
import { Annotation, Compartment, EditorSelection, EditorState, Transaction } from "@codemirror/state"
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import { copyText } from "../clipboard/copy-text"
import { remeasureExtension } from "../code-block/code-mirror-remeasure"
import { indentGuidesExtension } from "../indent-guides/indent-guides"
import type { SourceWriteOrigin } from "./source-sync"
import type { TextChange } from "./text-merge"

// Unit 28B: the editable Markdown source of the open document, a CodeMirror
// 6 editor. WHY CodeMirror: Crepe already ships it for the code blocks, so
// the page loads no new editor. The packages of the source
// (`@codemirror/commands`, `lang-markdown`, `language`, `search`, and
// `@lezer/highlight`) were in the lockfile already as packages of Crepe.
// `packages/editor/package.json` names them, because pnpm lets a package
// import only the packages that it names.
//
// The session (`workspace/document-session.ts`) creates one source for each
// document, and `source-sync.ts` links it to the document.

// Marks a change that the program made, not the user: the text of the
// document, or the standard form after a pause.
const programChange = Annotation.define<SourceWriteOrigin>()

// The colours come from the theme of the open document, so the source
// follows all 15 themes, the dark ones included.
const sourceTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--x-text-color)",
    backgroundColor: "var(--x-bg-color)",
    fontSize: "calc(var(--x-font-size) * 0.9)",
  },
  ".cm-scroller": {
    fontFamily: "var(--x-font-family-code)",
    lineHeight: "1.6",
  },
  ".cm-content": {
    padding: "0.75rem 0",
    caretColor: "var(--x-accent-color)",
  },
  ".cm-line": {
    padding: "0 0.9rem",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--x-accent-color)",
    borderLeftWidth: "2px",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--x-chrome-selected-color)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--x-bg-color)",
    color: "var(--x-chrome-muted-color)",
    borderRight: "1px solid var(--x-border-color)",
  },
  ".cm-panels": {
    backgroundColor: "var(--x-surface-color)",
    color: "var(--x-chrome-text-color)",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom: "1px solid var(--x-border-color)",
  },
  ".cm-textfield": {
    backgroundColor: "var(--x-bg-color)",
    color: "var(--x-text-color)",
    border: "1px solid var(--x-border-color)",
  },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--x-surface-color)",
    color: "var(--x-chrome-text-color)",
    border: "1px solid var(--x-border-color)",
  },
  ".cm-searchMatch": {
    backgroundColor: "var(--x-chrome-hover-color)",
    outline: "1px solid var(--x-accent-color)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "var(--x-chrome-selected-color)",
  },
})

// The Markdown marks ("#", "*", ">", the link brackets) take the muted
// colour of the chrome, and the text keeps the text colour.
const sourceHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--x-accent-color)", fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--x-accent-color)" },
  { tag: tags.monospace, backgroundColor: "var(--x-chrome-hover-color)" },
  { tag: tags.quote, fontStyle: "italic" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.labelName, tags.meta, tags.comment], color: "var(--x-chrome-muted-color)" },
  { tag: [tags.keyword, tags.atom, tags.bool], color: "var(--x-accent-color)" },
])

export interface SourceViewOptions {
  // Each change that the user typed, pasted, or undid.
  onUserEdit: () => void
  // Each change of the text or the selection, for example for the Undo
  // button of the toolbar.
  onUpdate?: () => void
  // The source lost the focus. It runs after the update that carried the
  // change, because CodeMirror allows no change inside an update.
  onBlur?: () => void
  // The text of the Copy button, the export text.
  readCopyText: () => string
  lineNumbers: boolean
}

export interface SourceView {
  readonly element: HTMLElement
  readText(): string
  write(changes: readonly TextChange[], origin: SourceWriteOrigin): void
  isComposing(): boolean
  hasFocus(): boolean
  // True when the source had the focus after the editor last had it.
  wasLastFocused(): boolean
  noteEditorFocus(): void
  focus(): void
  focusAtStart(): void
  select(from: number, to: number): void
  // Unit 32B: the selection of the source, and a change of it with no focus
  // and no scroll. The change of the view mode uses both.
  selection(): { anchor: number; head: number }
  setSelection(anchor: number, head: number): void
  // The part of the screen where the text of the source shows, in pixels:
  // the scroll box without the part outside the window.
  paneRegion(): { top: number; bottom: number }
  // The top of the line of the caret in screen pixels, or null when that
  // line is out of the visible text.
  caretTop(): number | null
  // The character at the top of the visible text: its offset and the top of
  // its line in screen pixels.
  topLine(): { offset: number; top: number }
  // Scrolls so that the character at `offset` has its top at `top` screen
  // pixels. Returns the distance in pixels that it was off before the scroll,
  // or infinity while CodeMirror has not drawn that character.
  scrollPositionTo(offset: number, top: number): number
  insertAtCaret(text: string): void
  setLineNumbers(on: boolean): void
  undo(): boolean
  redo(): boolean
  canUndo(): boolean
  canRedo(): boolean
  openSearch(): void
  isSearchOpen(): boolean
  closeSearch(): void
  // The start of the heading line number `index`, counted from 0 in the
  // order of the document, or null.
  headingStart(index: number): number | null
  // Shows a short note above the source, for example dropped text.
  showStatus(message: string, kind: "info" | "error"): void
  // Runs the Copy button.
  copy(): Promise<boolean>
  destroy(): void
}

// How long a note stays above the source.
const STATUS_MS = 8000
const COPY_STATUS_MS = 2000

export function createSourceView(options: SourceViewOptions): SourceView {
  const region = document.createElement("section")
  region.className = "x-source"
  region.setAttribute("role", "region")
  region.setAttribute("aria-label", "Markdown source")

  const header = document.createElement("div")
  header.className = "x-source-header"

  const heading = document.createElement("h2")
  heading.className = "x-source-title"
  heading.textContent = "Markdown"

  // Announces a note or the result of a copy. The element exists before the
  // first note, so a screen reader reads the text that arrives later.
  const status = document.createElement("span")
  status.className = "x-source-status"
  status.setAttribute("role", "status")

  const copyButton = document.createElement("button")
  copyButton.type = "button"
  copyButton.className = "x-source-copy"
  copyButton.textContent = "Copy"
  copyButton.setAttribute("aria-label", "Copy the Markdown for use outside x-editor")
  copyButton.title = "Copy the Markdown. Links to documents become plain titles."

  header.append(heading, status, copyButton)

  const host = document.createElement("div")
  host.className = "x-source-editor"
  region.append(header, host)

  const gutter = new Compartment()
  let lastFocused: "source" | "editor" = "editor"
  let statusTimer: ReturnType<typeof setTimeout> | undefined

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: "",
      extensions: [
        gutter.of(options.lineNumbers ? lineNumbers() : []),
        history(),
        drawSelection(),
        EditorView.lineWrapping,
        // WHY no Markdown keymap and no HTML tag help: the source is a plain
        // text editor. Enter makes a new line and nothing more, and a typed
        // "<div>" gets no "</div>" that the user did not type. A fenced code
        // block still gets the colours of its language.
        markdown({
          base: markdownLanguage,
          codeLanguages: languages,
          addKeymap: false,
          completeHTMLTags: false,
          htmlTagLanguage: html({ matchClosingTags: false, autoCloseTags: false }),
        }),
        syntaxHighlighting(sourceHighlight),
        // Unit 28C: the indent guides of the page, at every step of spaces.
        indentGuidesExtension(),
        // Unit 32C: the line numbers follow a change of the font or the line height.
        remeasureExtension(),
        search({ top: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        sourceTheme,
        EditorView.contentAttributes.of({ "aria-label": "Markdown source of the open document", spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
        EditorView.updateListener.of((update) => {
          if (update.focusChanged && update.view.hasFocus) lastFocused = "source"
          if (update.focusChanged && !update.view.hasFocus && options.onBlur) {
            const onBlur = options.onBlur
            const owner = update.view
            // A focus that came back at once (a click inside the source)
            // is no blur.
            queueMicrotask(() => {
              if (!owner.hasFocus) onBlur()
            })
          }
          if (update.docChanged && update.transactions.some((tr) => tr.docChanged && tr.annotation(programChange) === undefined)) options.onUserEdit()
          if (update.docChanged || update.selectionSet) options.onUpdate?.()
        }),
      ],
    }),
  })

  function showStatus(message: string, kind: "info" | "error", ms = STATUS_MS): void {
    clearTimeout(statusTimer)
    status.textContent = message
    status.classList.toggle("is-error", kind === "error")
    statusTimer = setTimeout(() => {
      status.textContent = ""
    }, ms)
  }

  async function copy(): Promise<boolean> {
    const markdownText = options.readCopyText()
    const copied = await copyText(markdownText)
    if (copied) showStatus(markdownText === view.state.doc.toString() ? "Copied" : "Copied. Links to documents became plain titles.", "info", COPY_STATUS_MS)
    else showStatus("Copy failed. Select the text and copy it with the keyboard.", "error", COPY_STATUS_MS)
    return copied
  }

  copyButton.addEventListener("click", () => void copy())

  function paneRegion(): { top: number; bottom: number } {
    const rect = view.scrollDOM.getBoundingClientRect()
    return { top: Math.max(rect.top, 0), bottom: Math.min(rect.bottom, window.innerHeight) }
  }

  return {
    element: region,
    readText: () => view.state.doc.toString(),

    // WHY `addToHistory: false`: an undo in the source must undo only what
    // the user typed there, never an edit that came from the editor or from
    // another machine. CodeMirror maps the typed changes of its history
    // through these changes.
    write(changes, origin) {
      view.dispatch({
        changes: changes as TextChange[],
        // The standard form can remove a line above the visible text (for
        // example three new lines become two). The snapshot keeps the line at
        // the top where it was (Unit 32B).
        ...(origin === "rewrite" ? { effects: view.scrollSnapshot() } : {}),
        annotations: [programChange.of(origin), Transaction.addToHistory.of(false), Transaction.remote.of(true)],
      })
    },

    isComposing: () => view.composing,
    hasFocus: () => view.hasFocus,
    wasLastFocused: () => lastFocused === "source",
    noteEditorFocus: () => {
      lastFocused = "editor"
    },
    focus: () => view.focus(),
    focusAtStart() {
      view.dispatch({ selection: EditorSelection.cursor(0), scrollIntoView: true })
      view.focus()
    },
    select(from, to) {
      const length = view.state.doc.length
      view.dispatch({ selection: EditorSelection.range(Math.min(from, length), Math.min(to, length)), scrollIntoView: true })
      view.focus()
    },
    selection() {
      const main = view.state.selection.main
      return { anchor: main.anchor, head: main.head }
    },
    setSelection(anchor, head) {
      const length = view.state.doc.length
      view.dispatch({ selection: EditorSelection.single(Math.min(anchor, length), Math.min(head, length)) })
    },
    paneRegion,
    caretTop() {
      const coords = view.coordsAtPos(view.state.selection.main.head)
      const region = paneRegion()
      if (!coords || coords.bottom < region.top || coords.top > region.bottom) return null
      return coords.top
    },
    topLine() {
      // The character at the top of the visible text, in the middle of the
      // line. WHY a character and not the start of the line: a line of
      // Markdown is a whole paragraph, and its start can be far above the
      // screen.
      const rect = view.scrollDOM.getBoundingClientRect()
      const region = paneRegion()
      let offset = view.posAtCoords({ x: rect.left + rect.width / 2, y: region.top + 12 }, false)
      // A blank line between two blocks has no text to keep: the next line
      // with text is the line to keep.
      const doc = view.state.doc
      let line = doc.lineAt(offset)
      const found = line
      while (line.text.trim() === "" && line.number < doc.lines) line = doc.line(line.number + 1)
      if (line.number !== found.number && line.text.trim() !== "") offset = line.from
      const top = view.coordsAtPos(offset)?.top ?? region.top
      return { offset, top }
    },
    scrollPositionTo(offset, top) {
      const at = Math.min(offset, view.state.doc.length)
      const coords = view.coordsAtPos(at)
      if (coords) {
        const error = coords.top - top
        if (Math.abs(error) >= 1) view.scrollDOM.scrollTop += error
        return error
      }
      // CodeMirror has not drawn that character: the scroll uses the
      // estimated height of its line, measured from the top of the scroll
      // box, and CodeMirror draws the line after the scroll. The result says
      // that the place is still off, so the caller measures again.
      view.requestMeasure()
      const box = view.scrollDOM.getBoundingClientRect()
      view.scrollDOM.scrollTop = Math.max(0, view.lineBlockAt(at).top + view.documentPadding.top - (top - box.top))
      return Number.POSITIVE_INFINITY
    },
    insertAtCaret(text) {
      view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.paste" })
      view.focus()
    },
    setLineNumbers(on) {
      view.dispatch({ effects: gutter.reconfigure(on ? lineNumbers() : []) })
    },
    undo: () => undo(view),
    redo: () => redo(view),
    canUndo: () => undoDepth(view.state) > 0,
    canRedo: () => redoDepth(view.state) > 0,
    openSearch: () => {
      openSearchPanel(view)
    },
    isSearchOpen: () => searchPanelOpen(view.state),
    closeSearch: () => {
      closeSearchPanel(view)
    },
    headingStart(index) {
      // WHY the syntax tree: a "#" line inside a fenced code block is no
      // heading. The parse of a long text can stop at its time limit, so a
      // heading past that point is not found, and the jump does nothing.
      const tree = ensureSyntaxTree(view.state, view.state.doc.length, 200)
      if (!tree) return null
      let count = 0
      let found: number | null = null
      tree.iterate({
        enter: (node) => {
          if (found !== null) return false
          if (/^(ATXHeading|SetextHeading)\d$/.test(node.name)) {
            if (count === index) found = node.from
            count += 1
            return false
          }
          return undefined
        },
      })
      return found
    },
    showStatus: (message, kind) => showStatus(message, kind),
    copy,
    destroy() {
      clearTimeout(statusTimer)
      view.destroy()
      region.remove()
    },
  }
}
