import { editorViewCtx, parserCtx, serializerCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import type * as Y from "yjs"
import { FRONTMATTER_META_KEY, readFrontmatterExtrasFromMeta } from "../collab/frontmatter-sync"
import { readExportMarkdown, readSourceMarkdown } from "../file-transfer/file-transfer-controls"
import type { LineNumbersToggle } from "../line-numbers/line-numbers"
import { extractFrontmatter, type FrontmatterExtras } from "../markdown/frontmatter"
import { isThemeName, type ThemeState } from "../themes"
import type { SourceToolbarTarget } from "../toolbar/toolbar-items"
import { applyBlockEdits, blockEditsUnlessSame } from "./block-apply"
import { createSourceSync, type SourceSync } from "./source-sync"
import { createSourceView, type SourceView } from "./source-view"
import type { ViewModeController } from "./view-mode"
import { showsSource, type ViewMode } from "./view-mode-logic"

// Unit 28B: the Markdown source of one open document session. It creates
// the source editor (`source-view.ts`) in `#source-root`, links it to the
// document (`source-sync.ts`), and follows the view mode of the page.

export interface SourceSessionOptions {
  ctx: Ctx
  themeState: ThemeState
  meta: Y.Map<unknown>
  root: HTMLElement
  viewMode: ViewModeController
  lineNumbers: LineNumbersToggle
  // Runs after the source changed the document. Milkdown's `updated`
  // listener skips the change, because it is not in the undo history of
  // the editor, so the session refreshes the word count, the outline, the
  // toolbar, and the title here.
  onApplied: () => void
  // Each change of the source text or its selection.
  onSourceUpdate: () => void
}

export interface SourceSession {
  readonly view: SourceView
  readonly sync: SourceSync
  readonly toolbarTarget: SourceToolbarTarget
  mode(): ViewMode
  // The document changed: a local edit in the editor, a remote edit, or a
  // change of the theme or the frontmatter.
  noteDocumentChange(): void
  // True when the text goes to the source: Source mode, or Side by side
  // with the focus last in the source.
  targetsSource(): boolean
  // The time of the last parse and apply, in milliseconds, or null.
  lastApplyMs(): number | null
  destroy(): void
}

function sameExtras(left: FrontmatterExtras, right: FrontmatterExtras): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function createSourceSession(options: SourceSessionOptions): SourceSession {
  const { ctx, themeState, meta, viewMode } = options
  let lastApply: number | null = null

  const view = createSourceView({
    onUserEdit: () => sync.noteSourceEdit(),
    onUpdate: options.onSourceUpdate,
    onBlur: () => sync.noteBlur(),
    readCopyText: () => {
      sync.flush()
      return readExportMarkdown(ctx, themeState, meta)
    },
    lineNumbers: options.lineNumbers.isOn(),
  })
  options.root.appendChild(view.element)
  // The time and the count of the applies, for the measure of the browser
  // check (`scripts/verify-view-modes-browser.mjs`).
  let applyCount = 0
  const setApplyTime = (milliseconds: number): void => {
    lastApply = milliseconds
    applyCount += 1
    view.element.dataset["applyMs"] = milliseconds.toFixed(1)
    view.element.dataset["applyCount"] = String(applyCount)
  }

  // Puts the typed Markdown into the document. The rule of the blocks is in
  // `block-apply.ts`. The frontmatter goes into the theme and the synced
  // `meta` map, the same places as an import.
  function applySource(markdown: string): string {
    const { theme, body, extras } = extractFrontmatter(markdown)
    const editorView = ctx.get(editorViewCtx)
    const next = ctx.get(parserCtx)(body)
    const serialize = ctx.get(serializerCtx)
    const edits = blockEditsUnlessSame(editorView.state.doc, next, serialize)
    if (edits.length > 0) {
      const tr = editorView.state.tr
      applyBlockEdits(tr, edits)
      // WHY out of the undo history of the editor: an undo in the editor
      // must never remove text that the user typed in the source. The
      // undo of the source (CodeMirror) owns that text.
      tr.setMeta("addToHistory", false)
      editorView.dispatch(tr)
    }
    // An unknown theme name keeps the theme of now, and the standard form
    // then shows that theme. `droppedWords` names the unknown name.
    const nextTheme = theme ?? "default"
    if (isThemeName(nextTheme) && nextTheme !== themeState.get()) themeState.set(nextTheme)
    if (!sameExtras(extras, readFrontmatterExtrasFromMeta(meta))) {
      if (extras.entries.length === 0 && extras.themeIndex === null) meta.delete(FRONTMATTER_META_KEY)
      else meta.set(FRONTMATTER_META_KEY, extras)
    }
    options.onApplied()
    return readSourceMarkdown(ctx, themeState, meta)
  }

  const sync = createSourceSync({
    readDocument: () => readSourceMarkdown(ctx, themeState, meta),
    applySource,
    readSource: () => view.readText(),
    writeSource: (changes, origin) => view.write(changes, origin),
    isComposing: () => view.isComposing(),
    hasFocus: () => view.hasFocus(),
    onDropped: (words) =>
      view.showStatus(
        `The editor has no place for some Markdown (${words.join(", ")}). The source keeps that text, but the document leaves it out, so the export and the other machines do not get it.`,
        "error",
      ),
    onApplyFailed: (error) =>
      view.showStatus(`The Markdown did not go into the document: ${error instanceof Error ? error.message : String(error)}`, "error"),
    onConflict: () => view.showStatus("Another edit changed the same text. The source keeps both versions, the other edit first.", "info"),
    onApplied: setApplyTime,
  })

  function onMode(mode: ViewMode): void {
    sync.setActive(showsSource(mode))
  }
  const unsubscribeMode = viewMode.subscribe(onMode)
  sync.setActive(showsSource(viewMode.get()))

  const unsubscribeLineNumbers = options.lineNumbers.subscribe((on) => view.setLineNumbers(on))

  // The typed text that waits for its pause goes into the document before
  // the page closes or goes to the background, for example on the iPad.
  const flushNow = (): void => sync.flush()
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") sync.flush()
  }
  window.addEventListener("pagehide", flushNow)
  document.addEventListener("visibilitychange", onVisibility)

  const editorDom = ctx.get(editorViewCtx).dom
  const onEditorFocus = (): void => view.noteEditorFocus()
  editorDom.addEventListener("focus", onEditorFocus)

  return {
    view,
    sync,
    toolbarTarget: {
      active: () => viewMode.get() === "source",
      undo: () => {
        view.undo()
      },
      redo: () => {
        view.redo()
      },
      canUndo: () => view.canUndo(),
      canRedo: () => view.canRedo(),
    },
    mode: () => viewMode.get(),
    noteDocumentChange: () => sync.noteDocumentChange(),
    targetsSource: () => viewMode.get() === "source" || (viewMode.get() === "side" && view.wasLastFocused()),
    lastApplyMs: () => lastApply,
    destroy(): void {
      // The typed text that waits goes into the document first, while the
      // editor still exists.
      sync.flush()
      sync.destroy()
      unsubscribeMode()
      unsubscribeLineNumbers()
      window.removeEventListener("pagehide", flushNow)
      document.removeEventListener("visibilitychange", onVisibility)
      editorDom.removeEventListener("focus", onEditorFocus)
      view.destroy()
    },
  }
}
