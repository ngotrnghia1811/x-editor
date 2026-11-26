import { editorViewCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import { linkSchema } from "@milkdown/kit/preset/commonmark"
import { getMarkdown } from "@milkdown/kit/utils"
import { yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import type * as Y from "yjs"
import { readFrontmatterExtrasFromMeta } from "../collab/frontmatter-sync"
import { getMetaMap, readThemeFromMeta } from "../collab/theme-sync"
import { PROSEMIRROR_FRAGMENT_NAME } from "../search/plain-text"
import type { DocumentIndexClient } from "../documents/document-index"
import { EXPORT_MARKDOWN_SHORTCUT, IMPORT_MARKDOWN_SHORTCUT } from "../editor/shortcuts"
import { withoutDocumentLinks } from "../links/link-logic"
import type { FrontmatterExtras } from "../markdown/frontmatter"
import type { ThemeName, ThemeState } from "../themes"
import { buildExportContent, downloadMarkdownFile } from "./export-content"
import { buildExportFilename } from "./filename"
import {
  deriveImportTitle,
  parseImportedMarkdown,
  validateImportFilename,
  validateImportFileSize,
} from "./import-content"
import { createStatusLine } from "./status-line"

export interface ImportedDocumentSeed {
  title: string
  markdown: string
  theme: ThemeName
  // Every frontmatter key the source file carried besides `theme`. Carried
  // through to `document-session.ts` so the new room's `meta` map starts
  // with the same shape the file had, and export can write it back.
  frontmatterExtras: FrontmatterExtras
}

export interface FileTransferControlsOptions {
  ctx: Ctx
  themeState: ThemeState
  // The same synced `meta` `Y.Map` `document-session.ts` already reads
  // the theme from, so Export reads back whatever this room's own import
  // wrote (`frontmatter-sync.ts`), even in a session opened long after
  // that import, on any of the three machines.
  meta: Y.Map<unknown>
  documentIndex: DocumentIndexClient
  room: string
  editorRoot: HTMLElement
  // Owned by `main.ts`, because only that module can create the new
  // document's index entry and drive the session switch. Section 2.2
  // forbids overwriting the open document, so this callback always lands
  // on a document this component never touches directly.
  onImportFile: (seed: ImportedDocumentSeed) => Promise<void>
  // Unit 28B: runs before Export reads the document, so the text typed in
  // the Markdown source that waits for its pause goes into the file too.
  beforeExport?: () => void
  // Unit 35A: the desktop app takes a drop with a file that is not Markdown
  // (an image or any file). With no value, such a drop gets the refusal of
  // the Markdown import, as before.
  onDropFiles?: (files: File[], point: { x: number; y: number }) => void
}

export interface FileTransferControls {
  element: HTMLElement
  // The same actions as the Export button and the Import button. The
  // command palette (round 19, I1) calls these.
  exportDocument(): void
  chooseImportFile(): void
  destroy(): void
}

// The whole text of one File export: the frontmatter block, when the
// document has one, then the Markdown body. Unit 27C, W3: a link to another
// document becomes its text only, as the user chose, because its
// `x-editor://doc/` address works only inside x-editor. Web links and Drive
// file links stay. The Copy button of the Markdown source (Unit 28B) copies
// this text too.
export function readExportMarkdown(ctx: Ctx, themeState: ThemeState, meta: Y.Map<unknown>): string {
  const doc = withoutDocumentLinks(ctx.get(editorViewCtx).state.doc, linkSchema.type(ctx))
  return buildExportContent(themeState.get(), ctx.get(serializerCtx)(doc), readFrontmatterExtrasFromMeta(meta))
}

// Unit 34C-1: the same text as `readExportMarkdown`, for a document that is
// not open (`folder-link/folder-writer.ts`). `ctx` is the context of any
// open editor: it gives the schema and the serializer, which are the same
// for every document. The Yjs document gives the body and the `meta` map.
// WHY `yXmlFragmentToProseMirrorRootNode`: it is the read of `ySyncPlugin`,
// so the node equals the node that the editor shows for the same document.
export function readExportMarkdownOfDoc(ctx: Ctx, ydoc: Y.Doc): string {
  const schema = ctx.get(schemaCtx)
  const read = yXmlFragmentToProseMirrorRootNode(ydoc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), schema)
  // WHY the fill: an empty fragment gives a root with no block, which the
  // serializer cannot write. The editor shows such a document with one
  // empty paragraph, and `createAndFill` makes the same node.
  const root = read.childCount > 0 ? read : (schema.topNodeType.createAndFill() ?? read)
  const doc = withoutDocumentLinks(root, linkSchema.type(ctx))
  const meta = getMetaMap(ydoc)
  return buildExportContent(readThemeFromMeta(meta), ctx.get(serializerCtx)(doc), readFrontmatterExtrasFromMeta(meta))
}

// The text of the Markdown source (Unit 28B, `view-mode/source-view.ts`, the
// read-only source pane of round 22 before). It is the export text with
// one difference (Unit 27C): a document link keeps its address, so the
// source shows the stored form of the document.
export function readSourceMarkdown(ctx: Ctx, themeState: ThemeState, meta: Y.Map<unknown>): string {
  return buildExportContent(themeState.get(), getMarkdown()(ctx), readFrontmatterExtrasFromMeta(meta))
}

// Unit 38A: the two buttons of the bar. The main bar and the floating bar
// each build their own copy with `createFileActionButton`. The ids are the
// ids of `toolbar/toolbar-layout.ts`.
export const FILE_ACTION_BUTTONS = {
  export: { label: "Export Markdown", shortcut: EXPORT_MARKDOWN_SHORTCUT, glyph: "\u2B07" },
  import: { label: "Import Markdown", shortcut: IMPORT_MARKDOWN_SHORTCUT, glyph: "\u2B06" },
} as const

export function createFileActionButton(id: keyof typeof FILE_ACTION_BUTTONS): HTMLButtonElement {
  const spec = FILE_ACTION_BUTTONS[id]
  const button = createActionButton(spec.label, spec.shortcut, spec.glyph)
  button.dataset.toolbarId = id
  return button
}

function createActionButton(label: string, shortcut: string, glyph: string): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  // Matches `toolbar.ts`'s own button rendering exactly: the same class,
  // the same "label (shortcut)" aria-label and title convention. This
  // component stays separate from `toolbar-items.ts`'s `ToolbarItem` list
  // for the same reason `connection-panel.ts` already does: Export and
  // Import need `documentIndex` and a cross-document switch, which the
  // generic `ToolbarContext` does not carry.
  button.className = "x-toolbar-button"
  button.textContent = glyph
  const accessibleLabel = `${label} (${shortcut})`
  button.setAttribute("aria-label", accessibleLabel)
  button.title = accessibleLabel
  return button
}

async function readFileAsText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  // `fatal: true` makes an invalid UTF-8 byte sequence throw instead of
  // silently substituting the Unicode replacement character, so a binary
  // file is caught here instead of importing as corrupted text.
  const decoder = new TextDecoder("utf-8", { fatal: true })
  return decoder.decode(buffer)
}

function isFileDrag(event: DragEvent): boolean {
  const types = event.dataTransfer?.types
  return types ? Array.from(types).includes("Files") : false
}

// Section 2.2 and 2.3: the toolbar Import and Export buttons, the hidden
// file input, drag-and-drop onto the editor area, the `Mod-s`/`Mod-o`
// shortcuts, and the one visible status line both features share.
export function createFileTransferControls(options: FileTransferControlsOptions): FileTransferControls {
  const { ctx, themeState, meta, documentIndex, room, editorRoot } = options

  const statusLine = createStatusLine()

  const exportButton = createFileActionButton("export")
  const importButton = createFileActionButton("import")

  const fileInput = document.createElement("input")
  fileInput.type = "file"
  fileInput.accept = ".md,text/markdown"
  fileInput.className = "x-file-transfer-input"
  fileInput.tabIndex = -1
  fileInput.setAttribute("aria-hidden", "true")

  const root = document.createElement("div")
  root.className = "x-file-transfer-controls"
  root.append(exportButton, importButton, fileInput, statusLine.element)

  function handleExport(): void {
    try {
      options.beforeExport?.()
      const content = readExportMarkdown(ctx, themeState, meta)
      const currentTitle = documentIndex.list().find((entry) => entry.id === room)?.title ?? ""
      const filename = buildExportFilename(currentTitle)
      downloadMarkdownFile(filename, content)
    } catch (caught) {
      statusLine.showError(caught instanceof Error ? caught.message : "Export failed for an unknown reason.")
    }
  }

  async function handleImportFile(file: File): Promise<void> {
    const filenameError = validateImportFilename(file.name)
    if (filenameError) {
      statusLine.showError(filenameError)
      return
    }

    const sizeError = validateImportFileSize(file.size, file.name)
    if (sizeError) {
      statusLine.showError(sizeError)
      return
    }

    let source: string
    try {
      source = await readFileAsText(file)
    } catch {
      statusLine.showError(`The file "${file.name}" is not valid UTF-8 text. x-editor cannot import a binary file.`)
      return
    }

    const { theme, body, frontmatterExtras } = parseImportedMarkdown(source)
    const title = deriveImportTitle(file.name)

    try {
      await options.onImportFile({ title, markdown: body, theme, frontmatterExtras })
    } catch (caught) {
      statusLine.showError(caught instanceof Error ? caught.message : "Import failed for an unknown reason.")
    }
  }

  exportButton.addEventListener("click", handleExport)

  importButton.addEventListener("click", () => {
    fileInput.click()
  })

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0]
    // Reset now, not only after a successful read, so choosing the exact
    // same file again after fixing it still fires a `change` event.
    fileInput.value = ""
    if (!file) return
    void handleImportFile(file)
  })

  // These two operate outside the ProseMirror transaction model: Export
  // only reads the current document, and Import creates a document
  // elsewhere. `extra-keymap.ts`'s `$useKeymap` is built for a command
  // that runs through `commandsCtx` against the current document, so a
  // plain window-level listener is the smaller change here.
  function onWindowKeydown(event: KeyboardEvent): void {
    const modifierPressed = event.metaKey || event.ctrlKey
    if (!modifierPressed) return
    const key = event.key.toLowerCase()
    if (key === "s") {
      event.preventDefault()
      handleExport()
    } else if (key === "o") {
      event.preventDefault()
      fileInput.click()
    }
  }

  window.addEventListener("keydown", onWindowKeydown)

  // Section 2.2, drag-and-drop detail: counts nested `dragenter`/`dragleave`
  // pairs, because the browser fires both for every descendant element the
  // pointer crosses while a file is dragged over the editor, not once for
  // `editorRoot` as a whole. Without the count, the highlight would flicker
  // off every time the pointer crossed from one paragraph into another.
  let dragDepth = 0

  function onDragEnter(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    dragDepth += 1
    editorRoot.classList.add("x-file-transfer-drop-active")
  }

  function onDragOver(event: DragEvent): void {
    if (!isFileDrag(event)) return
    // Without this, the browser's default behaviour navigates the whole
    // tab to the dropped file instead of handing it to `onDrop` below.
    event.preventDefault()
  }

  function onDragLeave(event: DragEvent): void {
    if (!isFileDrag(event)) return
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) editorRoot.classList.remove("x-file-transfer-drop-active")
  }

  function onDrop(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    // Stops the CodeMirror node view's own drop handling (`code-mirror-config.ts`)
    // and ProseMirror's own node-drop handling from also acting on the same
    // file drop, once this listener has claimed it.
    event.stopPropagation()
    dragDepth = 0
    editorRoot.classList.remove("x-file-transfer-drop-active")
    const files = Array.from(event.dataTransfer?.files ?? [])
    const file = files[0]
    if (!file) {
      // Unit 35A fix: a drop that lists "Files" but holds no file gets a
      // message in the desktop app, not silence. The web app keeps its way.
      options.onDropFiles?.([], { x: event.clientX, y: event.clientY })
      return
    }
    // Unit 35A: in the desktop app, a drop with a file that is not Markdown
    // goes to the images and file links (`images/image-drop.ts`). A drop of
    // Markdown files only keeps the import of unit 28D.
    if (options.onDropFiles && files.some((candidate) => validateImportFilename(candidate.name) !== null)) {
      options.onDropFiles(files, { x: event.clientX, y: event.clientY })
      return
    }
    void handleImportFile(file)
  }

  // Capture phase, because the CodeMirror 6 instance inside a fenced code
  // block installs its own drag-and-drop handling on its own DOM nodes,
  // nested inside `editorRoot`. Capturing on `editorRoot` runs before any
  // listener on a descendant node, in either phase, so a file dropped
  // anywhere inside the editor, a code block included, always reaches this
  // handler first. `isFileDrag` still guards every call, so a plain
  // ProseMirror content drag, for example reordering a list item, is left
  // completely alone.
  editorRoot.addEventListener("dragenter", onDragEnter, true)
  editorRoot.addEventListener("dragover", onDragOver, true)
  editorRoot.addEventListener("dragleave", onDragLeave, true)
  editorRoot.addEventListener("drop", onDrop, true)

  return {
    element: root,

    exportDocument: handleExport,

    chooseImportFile(): void {
      fileInput.click()
    },

    destroy(): void {
      window.removeEventListener("keydown", onWindowKeydown)
      editorRoot.removeEventListener("dragenter", onDragEnter, true)
      editorRoot.removeEventListener("dragover", onDragOver, true)
      editorRoot.removeEventListener("dragleave", onDragLeave, true)
      editorRoot.removeEventListener("drop", onDrop, true)
      statusLine.destroy()
    },
  }
}
