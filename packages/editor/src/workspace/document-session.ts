import { commandsCtx, editorViewCtx } from "@milkdown/kit/core"
import { insertImageCommand, linkSchema } from "@milkdown/kit/preset/commonmark"
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { insert, replaceAll } from "@milkdown/kit/utils"
import * as Y from "yjs"
import { createSyncClient, isLocalOnlyRoom, type SyncClient } from "@x-editor/sync"
import { pastePlainText } from "../clipboard/paste-plain-text"
import { readClipboardText } from "../clipboard/read-text"
import { enhanceCodeBlockCopyButtons } from "../code-block/copy-button-enhancer"
import { createConnectionPanel } from "../collab/connection-panel"
import { isForeignDocChange } from "../collab/foreign-change"
import { writeFrontmatterExtrasToMeta } from "../collab/frontmatter-sync"
import { bindThemeMeta, getMetaMap, readThemeFromMeta } from "../collab/theme-sync"
import { disconnectCollab, setupCollab } from "../collab/setup-collab"
import { deriveTitleFromDoc, UNTITLED } from "../documents/derive-title"
import type { FileInsertion } from "../files/drive-links"
import type { DocumentIndexClient } from "../documents/document-index"
import { createEditor } from "../editor/create-editor"
import type { EditorView } from "@milkdown/kit/prose/view"
import { IMAGE_REFUSED_MESSAGE } from "../editor/image-refusal"
import { getHostImagesBridge } from "../images/host-images-bridge"
import { createImageDisplayUrl } from "../images/image-display"
import { dropPosition, handleDroppedFiles, openLinkedFile } from "../images/image-drop"
import { documentLinkAtCursor, openLinkPicker, type DocumentLinkHost } from "../links/document-links-plugin"
import { firstLinkTo } from "../links/link-logic"
import { extractPlainText, extractPlainTextWithLinks, type PlainTextWithLinks } from "../search/plain-text"
import { revealWhenReady } from "../search/reveal-match"
import { PASTE_PLAIN_TEXT_SHORTCUT } from "../editor/shortcuts"
import { createFileTransferControls, readExportMarkdown, readExportMarkdownOfDoc, type ImportedDocumentSeed } from "../file-transfer/file-transfer-controls"
import { copyText } from "../clipboard/copy-text"
import { findMatches } from "../find-replace/find-logic"
import { replaceBodyWithVersion } from "../history/version-body"
import { createFindReplacePanel } from "../find-replace/find-replace-panel"
import { createBlockGutter, type BlockGutter } from "../line-numbers/block-gutter"
import type { LeftMarginSetting } from "../line-numbers/left-margin"
import type { LineNumbersToggle } from "../line-numbers/line-numbers"
import { blockHandleOffset } from "../line-numbers/line-numbers-logic"
import type { FrontmatterExtras } from "../markdown/frontmatter"
import type { OutlinePanel } from "../outline/outline-panel"
import { buildCommands, familyCommand, SESSION_COMMANDS } from "../palette/command-catalog"
import { commandsFromToolbarItems, type PaletteItem } from "../palette/palette-commands"
import { isMacPlatform, matchesShortcut } from "../palette/palette-logic"
import { createSaveIndicator } from "../save-indicator/save-indicator"
import type { ThemeChoiceSetting } from "../page-setup/theme-choice"
import { machineColorsNote } from "../page-setup/theme-choice-logic"
import type { ThemePicker } from "../theme-picker/theme-picker"
import type { ThemeDisplay } from "../theme-picker/theme-picker-logic"
import { ThemeState, type ThemeName } from "../themes"
import { tagAtCursor, type TagHost } from "../tags/tag-plugin"
import { bodyEntryTransaction } from "../title/body-entry"
import { createToolbar } from "../toolbar/toolbar"
import { createChoiceMenu } from "../toolbar/choice-menu"
import { createFloatingToolbar } from "../toolbar/floating-toolbar"
import type { ToolbarPrefs } from "../toolbar/toolbar-prefs"
import { createColorMenu } from "../toolbar/color-menu"
import { createSizeMenu } from "../toolbar/size-menu"
import { setSizeCommand, stepSizeCommand } from "../markdown/size-commands"
import { insertInlineMathCommand, insertMathBlockCommand } from "../markdown/math-commands"
import { sizeCommandName, sizeMenuEntries } from "../markdown/size-logic"
import { applyLastColorCommand, rememberPickedColor, setColorCommand } from "../markdown/color-commands"
import { COLOR_LABELS, COLOR_NAMES, type ColorKind, type ColorName } from "../markdown/color-logic"
import { buildToolbarItems, type ToolbarContext } from "../toolbar/toolbar-items"
import type { StatusPathSource } from "../word-count/status-path-source"
import { createWordCountBar } from "../word-count/word-count-bar"
import { createSourceSession } from "../view-mode/source-session"
import { isEmptyDocument } from "./empty-document"
import { createSwitchPosition } from "../view-mode/switch-position"
import { indentBlocks, outdentBlocks } from "../toggle/nest-commands"
import { ownUndoStep } from "../collab/undo-boundary"
import { FOLD_LOADED_META, foldAllHeadings, hasFolds, hasFoldTargets, toggleBlockAtCursor, toggleFoldAtCursor, unfoldAll } from "../folding/fold-plugin"
import { createFoldStore } from "../folding/fold-store"
import { insertToggleBlock } from "../toggle/toggle-plugin"
import { insertColumnsBlock } from "../columns/columns-plugin"
import type { ViewModeController } from "../view-mode/view-mode"
import { describeError } from "./describe-error"

export interface DocumentSessionOptions {
  room: string
  toolbarRoot: HTMLElement
  editorRoot: HTMLElement
  documentIndex: DocumentIndexClient
  // Owned by `main.ts` and created once, outside any single session,
  // because its `element` lives permanently inside `#sidebar-root`,
  // below the document list. Each session only `attach()`es and
  // `detach()`es from it; it never creates or destroys the panel itself.
  outlinePanel: OutlinePanel
  // Unit 28B: the view mode of the page, owned by `main.ts`, and the place
  // of the Markdown source of this document. The session creates its
  // source there, and puts the mode switch at the right end of its toolbar.
  viewMode: ViewModeController
  sourceRoot: HTMLElement
  // Round 22 (Unit 22C): the page-wide theme display and theme picker,
  // owned by `main.ts`. The session gives its committed theme to the
  // display, and binds the picker to its `ThemeState`.
  themeDisplay: ThemeDisplay
  themePicker: ThemePicker
  // Unit 38A: the toolbar settings of this device. One object for the page.
  toolbarPrefs: ToolbarPrefs
  // Unit 30C: the Color theme, the Text font, and the Code font of this
  // machine (`page-setup/theme-choice.ts`), owned by `main.ts`. The theme
  // list of the toolbar shows when the machine sets the colours.
  themeChoice?: ThemeChoiceSetting
  // Round 22 (Unit 22C): the page-wide "Line numbers" toggle, owned by
  // `main.ts`. The session draws the numbers of its own document gutter.
  lineNumbers: LineNumbersToggle
  // Unit 27A: the page-wide "Left margin" setting, owned by `main.ts`. The
  // session reads it for the place of the block handle.
  leftMargin: LeftMarginSetting
  // Set only by `main.ts`'s import handler, for the one document open this
  // session must seed instead of starting empty. Every other open (new
  // document, sidebar click, page load, popstate) leaves this undefined.
  initialContent?: { markdown: string; theme: ThemeName; frontmatterExtras?: FrontmatterExtras }
  // Unit 35B: a seed for a room that holds no text yet. The session asks for
  // it only when the room is empty after the stored copy loaded. A room that
  // holds text keeps it, so a reopen never overwrites an edit. Null means no
  // seed. WHY not `initialContent`: that one replaces the text of the room.
  seedWhenEmpty?: () => Promise<{ markdown: string; theme: ThemeName; frontmatterExtras?: FrontmatterExtras } | null>
  onImportFile: (seed: ImportedDocumentSeed) => Promise<void>
  // Round 22: shows a message that does not block work, for example a
  // clipboard that the browser did not let the editor read.
  onNotice: (message: string) => void
  // Unit 26A: opens Settings at the "Hub connection" section. The
  // connection status in the status row calls it.
  openConnectionSettings: () => void
  // Unit 26B: more page-wide sync clients that follow the hub address of
  // the connection panel, the same as the document index. `main.ts` passes
  // the client of the Files table (`files/files-index.ts`).
  mirroredClients?: SyncClient[]
  // Unit 27C, W3: the facts of the page for the document links, and a call
  // after each change of this document, for the "Linked from" panel.
  documentLinks?: DocumentLinkHost
  onContentChange?: () => void
  // Unit 28A, O3: the tag index of the page (`tags/tag-plugin.ts`).
  tags?: TagHost
  // Unit 38C: the small button that picks the split layout. `main.ts` makes
  // one for each pane. The toolbar of the session shows it before the view
  // switch. A page with no split view leaves it out.
  splitLayout?: HTMLElement
  // Unit 38J: where the status line gets the path of this document. A page
  // with no source shows no path.
  statusPath?: StatusPathSource
  // Unit 38C: a lease on the sync client of this room. Two panes can open
  // the same document. The room pool (`workspace/room-pool.ts`) gives both
  // the same client, so the document has one Y.Doc, one WebSocket, and one
  // IndexedDB copy. The session does not destroy a leased client. It gives
  // the lease back, and the pool destroys the client after the last lease.
  // No lease: the session makes and destroys its own client, as before.
  acquireClient?: (room: string) => Promise<{ client: SyncClient; release(): Promise<void> }>
  // Unit 38C: the session stops its pending title and `updatedAt` stamp in
  // `destroy()`. When another pane still edits the same room, the stamp
  // must stay. The session calls this when it cancelled a pending stamp.
  // `main.ts` asks the other pane of the room to schedule it again.
  handOffBodyChange?: () => void
}

export interface DocumentSession {
  readonly room: string
  // Unit 35B: the Yjs document of this session. A merge of an outside edit
  // of an Opened file applies to it, because a local-only room has no hub to
  // give the change to the open editor.
  readonly doc: Y.Doc
  // Unit 26A: the hub controls of this document, for the "Hub connection"
  // section of Settings. `destroy()` removes them from the page.
  readonly connectionSettings: HTMLElement
  // Unit 26A: the synced theme of this document, for the "Theme" section of
  // Settings.
  readonly themeState: ThemeState
  // Puts keyboard focus back into this session's editor. The command
  // palette (round 19, I1) calls this when it closes.
  focusEditor(): void
  // Round 22, title above the editor: puts the caret at the start of the
  // document and focuses it. Enter or ArrowDown in the title field calls
  // this. A document with no paragraph or heading at the start gets an
  // empty paragraph there first (`title/body-entry.ts`).
  focusEditorAtStart(): void
  // Round 22: the title that this document gives itself now (section 2.6):
  // its first level-1 heading, or "Untitled".
  deriveTitle(): string
  // Round 19, I1: this session's part of the command palette list: every
  // toolbar command, plus find and replace, export, and import. `main.ts`
  // adds the commands that are not tied to one document. Built fresh on
  // every call, so a command that is disabled right now stays out.
  paletteCommands(): PaletteItem[]
  // Round 22, delete with undo: the whole Yjs state of this document, for
  // the undo to restore.
  encodeState(): Uint8Array
  // Unit 24C, O1: the plain text of this document now, for the full-text
  // search of quick open (`search/plain-text.ts`).
  searchText(): string
  // Unit 24C, O1: selects the first match of `query` in the document text,
  // scrolls to it, and focuses the editor. Quick open calls this after it
  // opened a document for a text match.
  revealText(query: string): void
  // Unit 26B: adds a file of the Files table at the selection: a link
  // inside the paragraph, or an inline image. Returns false when the
  // session is gone.
  insertFile(insertion: FileInsertion): boolean
  // Unit 27B, S4: true while this document is in sync with the hub. A
  // restore of a version needs it, so the version that the hub saves before
  // the restore holds the last edits of this machine.
  isSynced(): boolean
  // Unit 27B, S4: puts the body of a hub version into this document as one
  // synced edit (`history/version-body.ts`). Throws when the session is gone
  // or the state does not parse, before the document changes.
  restoreVersion(state: Uint8Array): void
  // Unit 27C, W3: the plain text and the links of this document now, for
  // the backlink index (`links/backlink-index.ts`).
  linkContent(): PlainTextWithLinks
  // Unit 34C-1: the Export Markdown text of this document now, for the
  // linked folder. Null after `destroy`.
  exportMarkdown(): string | null
  // Unit 34C-1: the Export Markdown text of another document that is not
  // open, with the schema and the serializer of this editor. Null after
  // `destroy`.
  exportMarkdownOf(doc: Y.Doc): string | null
  // Unit 27C: selects the first link to one of `ids`, scrolls to it, and
  // focuses the editor. The "Linked from" panel calls this after it opened
  // the linking document.
  revealDocumentLink(ids: readonly string[]): void
  // Unit 28A, O3: the key of the tag at the caret, or null.
  tagAtCursor(): string | null
  // Unit 28D, D4: applies the text that waits in the Markdown source, so a
  // print shows the last edits of Source mode.
  flushSource(): void
  // Unit 28D, D2: "Paste as plain text" of the right-click menu. In the
  // document text, the same command as the palette. In a code block or in
  // the Markdown source, the clipboard text goes in at the caret.
  pastePlainTextAtFocus(): void
  // Unit 38C: schedules the title and `updatedAt` stamp of this room again.
  // `main.ts` calls it on the pane that stays when another pane of the same
  // room closed with a stamp still pending.
  noteBodyChanged(): void
  destroy(): Promise<void>
}

// The hub address is one app-wide setting, not a per-document one, but
// `documentIndex.syncClient` (section 2.2's `__index` room) has no
// connection panel of its own for the user to type it into. The one panel
// the user sees is this session's own (`collab/connection-panel.ts`), and
// it only ever calls three methods that change the connection on the
// `SyncClient` it is given: `setHubUrl`, `disconnect`, and `connect` (the
// "Retry now" button). Wrapping exactly those three calls to also run on
// `documentIndex.syncClient` keeps the index riding the same hub with no
// change to `connection-panel.ts` itself, which stays a generic component
// that knows about exactly one `SyncClient`. Without this, the index
// client's `hubUrl` stays whatever `readHubUrl(storage)` returned the
// moment `main.ts` built it, once, at startup, before the user ever had a
// chance to type an address in, and every later document created on one
// machine never reaches another machine's sidebar. For `connect`, the
// index client waits out its own retry backoff (up to 30 seconds) after a
// hub restart unless "Retry now" also reaches it, so the sidebar lags
// behind the open document.
// Unit 26B: the client of the Files table follows the same three calls.
function withMirroredHubUrl(client: SyncClient, followers: readonly SyncClient[]): SyncClient {
  return {
    ...client,
    setHubUrl(url: string | null): void {
      client.setHubUrl(url)
      for (const follower of followers) follower.setHubUrl(url)
    },
    disconnect(): void {
      client.disconnect()
      for (const follower of followers) follower.disconnect()
    },
    connect(): void {
      client.connect()
      for (const follower of followers) follower.connect()
    },
  }
}

// Mounts one open document: its own `SyncClient` (`Y.Doc`, provider,
// IndexedDB cache, awareness), the Milkdown editor bound to it, the
// toolbar, and the connection panel. `main.ts` calls this once per
// document switch and calls `destroy()` on the previous session first.
// Section 2.4 of the brief locks the failure modes this function and its
// `destroy()` guard against: a leaked observer against a destroyed
// `Y.Doc`, a ghost awareness cursor, a doubled `WebsocketProvider`, and an
// `IndexedDB` connection left open past its use.
export async function openDocumentSession(options: DocumentSessionOptions): Promise<DocumentSession> {
  // Unit 24B: the unload journal keeps typed text that is less than one
  // IndexedDB commit old when the page reloads or closes
  // (`@x-editor/sync`, `unload-journal.ts`).
  // Unit 38C: with a lease, the room pool owns the client and the session
  // only gives the lease back.
  const lease = options.acquireClient ? await options.acquireClient(options.room) : null
  const syncClient = lease ? lease.client : createSyncClient({ room: options.room, unloadJournal: true })
  try {
    return await buildSession(options, syncClient, lease)
  } catch (error) {
    // Round 18 (audit Major 4): a session that fails half-way must not
    // leave its sync client behind. A live client keeps its WebSocket and
    // its awareness state, so every other machine keeps showing this user
    // as a peer in a document that never opened. `main.ts` shows the
    // original error to the user, so this only logs a second failure.
    await (lease ? lease.release() : syncClient.destroy()).catch((destroyError: unknown) => {
      console.error(
        `[x-editor] failed to release the sync client of a session that did not open: ${describeError(destroyError)}`
      )
    })
    throw error
  }
}

async function buildSession(
  options: DocumentSessionOptions,
  syncClient: SyncClient,
  lease: { release(): Promise<void> } | null
): Promise<DocumentSession> {
  const { room, toolbarRoot, editorRoot, documentIndex } = options

  // Offline-first is a hard requirement: wait for the local IndexedDB copy
  // before the first render, so the editor never shows empty content that
  // IndexedDB was about to replace a moment later.
  await syncClient.whenIndexedDbSynced

  const meta = getMetaMap(syncClient.doc)
  const themeState = new ThemeState(readThemeFromMeta(meta))
  // WHY through the display and not straight to the page: while the theme
  // picker previews a theme, a committed theme from a remote machine must
  // not replace the preview on screen (`theme-picker/theme-picker-logic.ts`).
  const { themeDisplay } = options
  themeDisplay.setCommitted(themeState.get())
  const unsubscribeThemeCss = themeState.subscribe((theme) => themeDisplay.setCommitted(theme))
  const unbindThemeMeta = bindThemeMeta(themeState, meta)

  // An imported file's theme must win over the fresh room's own empty
  // meta map. This runs after `bindThemeMeta` wires the two-way bridge
  // above, so the write also lands in the synced map, not only in the
  // local `ThemeState`. The other preserved frontmatter keys have no
  // live two-way UI of their own, so they write straight into `meta`
  // once here, through the same map every machine already reads.
  if (options.initialContent) {
    themeState.set(options.initialContent.theme)
    if (options.initialContent.frontmatterExtras) {
      writeFrontmatterExtrasToMeta(meta, options.initialContent.frontmatterExtras)
    }
  }

  // The prototype starts from an empty document. Crepe's own Placeholder
  // feature (on by default) shows hint text until the user types. Once
  // `setupCollab` connects below, `ySyncPlugin` replaces this seed with
  // whatever the room already holds, from IndexedDB or from the hub.
  // Unit 27A: the gutter exists only after the editor, and the handle reads
  // its width only when it shows, so this holds the gutter once it exists.
  let gutterForHandle: BlockGutter | null = null
  const crepe = createEditor({
    // Unit 28C: the folds of this document on this machine. A fold changes
    // which blocks show, so the line numbers move.
    folds: createFoldStore(room, undefined, () => gutterForHandle?.scheduleUpdate()),
    root: editorRoot,
    defaultValue: "",
    onImageRefused: () => options.onNotice(IMAGE_REFUSED_MESSAGE),
    // Unit 35A: the images and the links to dropped files. The desktop app
    // also takes a pasted image file.
    images: {
      documentId: () => room,
      displayUrl: createImageDisplayUrl(),
      // Unit 36B: the messages of the image menu (Copy, Crop, Replace).
      notify: options.onNotice,
      openFile: (path) => void openLinkedFile(path, options.onNotice),
      ...(getHostImagesBridge()
        ? { pasteImages: (files: File[], view: EditorView) => void handleDroppedFiles(view, files, view.state.selection.to, options.onNotice) }
        : {}),
    },
    ...(options.documentLinks ? { documentLinks: options.documentLinks } : {}),
    ...(options.tags ? { tags: options.tags } : {}),
    blockHandleOffset: () =>
      blockHandleOffset({ numbersOn: options.lineNumbers.isOn(), margin: options.leftMargin.get(), labelWidth: gutterForHandle?.labelWidth() ?? 0 }),
  })
  await crepe.create()
  // Unit 38C: the disposer takes this view out of the undo list. Two panes
  // can run at once, so a keydown asks the list for the view that has focus.
  const disposeCollab = await setupCollab(crepe, syncClient)
  // Unit 30B: the editor shows the stored document now (IndexedDB synced
  // above, and the binding renders it at once), so a fold store from Unit
  // 28C moves to the new format with this document (`FOLD_LOADED_META`).
  const loadedView = crepe.editor.ctx.get(editorViewCtx)
  loadedView.dispatch(loadedView.state.tr.setMeta(FOLD_LOADED_META, true))

  // Section 2.2 of the brief: an imported file's body lands here, once,
  // right after collab binds. `replaceAll` (default `flush: false`)
  // dispatches one normal ProseMirror transaction through the already-bound
  // view, so `ySyncPlugin` mirrors it into this fresh room's `Y.Doc` the
  // same way a normal keystroke would, instead of rebuilding editor state
  // from scratch and bypassing that sync path.
  if (options.initialContent) {
    crepe.editor.action(replaceAll(options.initialContent.markdown))
  } else if (options.seedWhenEmpty && isEmptyDocument(loadedView.state.doc)) {
    // Unit 35B: the same landing, for a room that is empty. The check reads
    // the editor after the stored copy loaded, so a room with text never
    // gets a seed.
    const seed = await options.seedWhenEmpty()
    if (seed) {
      themeState.set(seed.theme)
      if (seed.frontmatterExtras) writeFrontmatterExtrasToMeta(meta, seed.frontmatterExtras)
      crepe.editor.action(replaceAll(seed.markdown))
    }
  }

  // Unit 30D: the colour menu of the toolbar. It refreshes the toolbar
  // after a pick, so the button shows that the menu closed. WHY a box for
  // the end of the session: `destroyed` is declared further down, after
  // the toolbar exists.
  const destroyedRef = { value: false }
  let refreshToolbar = (): void => undefined
  const colorMenu = createColorMenu({
    view: () => (destroyedRef.value ? null : crepe.editor.ctx.get(editorViewCtx)),
    onChange: () => refreshToolbar(),
  })
  // Unit 37B: the size menu of the toolbar, built the same way.
  const sizeMenu = createSizeMenu({
    view: () => (destroyedRef.value ? null : crepe.editor.ctx.get(editorViewCtx)),
    onChange: () => refreshToolbar(),
  })
  // Unit 38A: the menu of the heading button, shared by the bar and the
  // floating bar.
  const choiceMenu = createChoiceMenu({ onChange: () => refreshToolbar() })
  const toolbarContext: ToolbarContext = {
    ctx: crepe.editor.ctx,
    themeState,
    themePicker: { open: () => options.themePicker.open(themeState) },
    lineNumbers: options.lineNumbers,
    ...(options.themeChoice ? { machineColorsNote: () => (options.themeChoice ? machineColorsNote(options.themeChoice.get()) : null) } : {}),
    colorMenu,
    sizeMenu,
    choiceMenu,
    // The floating bar builds its own Export and Import buttons. The calls
    // go to the controls below, which exist when a button is pressed.
    fileTransfer: { exportDocument: () => fileTransferControls.exportDocument(), chooseImportFile: () => fileTransferControls.chooseImportFile() },
  }
  // Unit 38A: the floating toolbar has its own buttons and follows the same
  // refresh as the bar. It exists before the bar, because the bar calls
  // `onRefresh` once while it builds.
  const floatingToolbar = createFloatingToolbar(toolbarContext, { prefs: options.toolbarPrefs })
  const toolbar = createToolbar(toolbarContext, { prefs: options.toolbarPrefs, onRefresh: () => floatingToolbar.refresh() })
  refreshToolbar = () => toolbar.refresh()
  toolbarRoot.appendChild(toolbar.element)

  const fileTransferControls = createFileTransferControls({
    ctx: crepe.editor.ctx,
    themeState,
    meta,
    documentIndex,
    room,
    editorRoot,
    onImportFile: options.onImportFile,
    beforeExport: () => source?.sync.flush(),
    // Unit 35A: a dropped image or file, in the desktop app.
    ...(getHostImagesBridge()
      ? {
          onDropFiles: (files: File[], point: { x: number; y: number }) => {
            const view = crepe.editor.ctx.get(editorViewCtx)
            void handleDroppedFiles(view, files, dropPosition(view, point), options.onNotice)
          },
        }
      : {}),
  })
  // Unit 28B: the switch of the view modes. It is one element for the page,
  // so each session moves it into its own toolbar. Unit 38A: the bar places
  // the Export and Import buttons and the switch by the saved order.
  toolbar.adopt({
    fileControls: fileTransferControls.element,
    viewSwitch: options.viewMode.switchElement,
    ...(options.splitLayout ? { splitLayout: options.splitLayout } : {}),
  })

  // `toolbar.refresh()` otherwise only runs from `crepe.on("updated" |
  // "selectionUpdated")` below, both of which fire for a ProseMirror
  // document or selection change, never for a theme change that arrived
  // through `bindThemeMeta` from a remote machine. Without this
  // subscription, `applyThemeToDocument` still repaints the CSS custom
  // properties correctly (`main.ts`'s original single-document version
  // proved that much already), but the toolbar's own theme dropdown keeps
  // showing the value it had before the remote change, because nothing
  // ever calls `select.value = item.getValue(context)` again for it. A
  // real two-context Playwright check, not a typecheck, caught this: the
  // rendered font changed on the second context, but its dropdown did not.
  const unsubscribeThemeToolbar = themeState.subscribe(() => toolbar.refresh())
  const unsubscribeChoiceToolbar = options.themeChoice?.subscribe(() => toolbar.refresh()) ?? (() => undefined)

  let destroyed = false

  // Unit 28B: the Markdown source of this document. It exists from the
  // `createSourceSession` call below.
  let source: ReturnType<typeof createSourceSession> | null = null

  // Unit 28B: the text that takes the focus: the source in Source mode, and
  // in Side by side when the source had the focus last.
  function focusSessionEditor(): void {
    if (destroyed) return
    if (source?.targetsSource()) source.view.focus()
    else crepe.editor.ctx.get(editorViewCtx).focus()
  }


  // Section 2.2 (word count) and section 2.1 (find and replace): both
  // panels are appended as SIBLINGS of `.x-toolbar` inside `toolbarRoot`,
  // never as children of it. Word count must sit in "a status area, not
  // the toolbar button row" (section 2.2), and neither panel is a
  // formatting command, so neither belongs inside `.x-toolbar`'s own
  // `role="toolbar"` roving-tabindex group.
  const wordCountBar = createWordCountBar({ ctx: crepe.editor.ctx, ...(options.statusPath ? { statusPath: options.statusPath } : {}) })
  toolbarRoot.appendChild(wordCountBar.element)

  // Round 19, E4: the local save indicator sits at the right end of the
  // word count row. It listens to this session's own `Y.Doc`, so
  // `destroy()` below must remove that listener before the doc goes away.
  const saveIndicator = createSaveIndicator(syncClient.doc)
  wordCountBar.element.appendChild(saveIndicator.element)

  // Round 22 (V3 and A2): the connection control sits at the right end of
  // the same status row, after the save indicator. The toolbar keeps only
  // editing and document controls. WHY the status row and not the sidebar
  // footer: the row already reports the state of this document (the count
  // and the local save), and it stays in view with the sticky toolbar. A
  // collapsed sidebar hides its footer.
  // Unit 26A: a click opens Settings at the "Hub connection" section, which
  // shows `connectionPanel.settingsElement` (`main.ts`).
  const connectionClient = withMirroredHubUrl(syncClient, [documentIndex.syncClient, ...(options.mirroredClients ?? [])])
  const connectionPanel = createConnectionPanel(connectionClient, {
    openSettings: options.openConnectionSettings,
  })
  // Unit 35B: a room of the Opened section never has a hub (`@x-editor/sync`,
  // `local-only-room.ts`). The control would say "Offline" and suggest a
  // fault, so the status row leaves it out. Settings still shows the panel.
  if (!isLocalOnlyRoom(options.room)) wordCountBar.element.appendChild(connectionPanel.element)

  // Unit 28B: in Source mode, `Mod-f` opens the search of the source.
  const findReplacePanel = createFindReplacePanel({
    ctx: crepe.editor.ctx,
    openElsewhere: () => {
      if (source?.mode() !== "source") return false
      source.view.openSearch()
      return true
    },
  })
  toolbarRoot.appendChild(findReplacePanel.element)

  options.outlinePanel.attach(crepe.editor.ctx)

  // Round 22 (Unit 22C), a Unit 22B leftover: the same skip in Milkdown's
  // `updated` listener left the word count, the outline, the find panel,
  // and the toolbar state as they were before a remote edit, and before a
  // Yjs undo or redo, which `ySyncPlugin` applies the same way. A real
  // two-context browser check showed a word count of 5 in one context and
  // 12 in the other after the other context typed. `updated` covers a local
  // edit already, so this runs only for a foreign change
  // (`collab/foreign-change.ts`). `ySyncPlugin` puts such a change into the editor from a Yjs observer,
  // and Yjs calls the observers before the `update` event, so the editor
  // state is new when this runs. The title and the `updatedAt` stamp stay
  // with `updated` on purpose: the machine that made the edit writes them.
  function refreshAfterForeignChange(): void {
    if (destroyed) return
    toolbar.refresh()
    findReplacePanel.refresh()
    wordCountBar.scheduleUpdate()
    options.outlinePanel.refresh()
  }
  // Round 22 (Unit 22C): the numbers of the document gutter. The same
  // `Y.Doc` event tells the gutter about a local and a remote edit.
  const blockGutter = createBlockGutter(crepe.editor.ctx.get(editorViewCtx))
  gutterForHandle = blockGutter
  blockGutter.setEnabled(options.lineNumbers.isOn())
  const unsubscribeLineNumbers = options.lineNumbers.subscribe((on) => {
    blockGutter.setEnabled(on)
    toolbar.refresh()
  })
  // Unit 27A: a new margin changes the width of the text, so lines can wrap
  // in another place and the blocks below move.
  const unsubscribeLeftMargin = options.leftMargin.subscribe(() => blockGutter.scheduleUpdate())

  // Unit 28B: the Markdown source of this document, in `#source-root`.
  // WHY the `Y.Doc` update event below tells it about each change, and not
  // `updated`: Milkdown's listener plugin skips a transaction with
  // `addToHistory: false`, and `ySyncPlugin` applies every remote edit that
  // way. The event fires for a local edit, a remote edit, and a change of
  // the theme or the other frontmatter keys in `meta`, which live in the
  // same `Y.Doc`.
  source = createSourceSession({
    ctx: crepe.editor.ctx,
    themeState,
    meta,
    root: options.sourceRoot,
    viewMode: options.viewMode,
    lineNumbers: options.lineNumbers,
    onApplied: () => {
      refreshAfterForeignChange()
      onBodyChanged()
    },
    onSourceUpdate: () => {
      if (source?.mode() === "source") toolbar.refresh()
    },
  })
  toolbarContext.source = source.toolbarTarget
  toolbarContext.focusText = focusSessionEditor
  // The toolbar shows the buttons that work in the mode of now. A switch
  // with the pointer, the palette, or the key puts the focus into the text
  // of the new mode.
  // Unit 32B: the caret and the scroll position stay when the mode changes.
  // The capture runs before the page shows the new mode. The restore runs
  // after the source took the document text and the focus moved.
  const switchPosition = createSwitchPosition({
    ctx: crepe.editor.ctx,
    themeState,
    meta,
    source: source.view,
    sync: source.sync,
    toolbarRoot,
    sourceRoot: options.sourceRoot,
    editorRoot,
  })
  const unsubscribeViewModeBefore = options.viewMode.subscribeBefore((from, to) => {
    if (!destroyed) switchPosition.capture(from, to)
  })
  const unsubscribeViewMode = options.viewMode.subscribe((mode, how) => {
    toolbar.refresh()
    if (destroyed) return
    // The Web view (unit 37A) is read only, so it takes no focus.
    if (how.focus && mode !== "web") {
      if (mode === "source") source?.view.focus()
      else if (mode === "editor") crepe.editor.ctx.get(editorViewCtx).focus()
      else focusSessionEditor()
    }
    switchPosition.restore()
  })
  toolbar.refresh()
  // Unit 28B: in Source mode, a jump to a heading goes to its line in the
  // source. In Side by side, the editor jumps, and the source shows the
  // same heading.
  options.outlinePanel.setJumpHandler((_entry, index) => {
    if (!source || source.mode() === "editor" || source.mode() === "web") return false
    const start = source.view.headingStart(index)
    if (start === null) return false
    source.view.select(start, start)
    return source.mode() === "source"
  })

  const onDocUpdate = (_update: Uint8Array, origin: unknown): void => {
    source?.noteDocumentChange()
    blockGutter.scheduleUpdate()
    options.onContentChange?.()
    if (isForeignDocChange(origin)) refreshAfterForeignChange()
  }
  syncClient.doc.on("update", onDocUpdate)

  // Section 2.6: title derivation and the `updatedAt` bump both ride the
  // same 5-second debounce, because both stem from "the body changed".
  // `destroyed` is checked here, not only cancelled in `destroy()` below,
  // because `documentIndex.cancelBodyChange` only stops a timer that has
  // not fired YET; it cannot un-schedule a call this function is making
  // right now, in the same tick `destroy()` began.
  function onBodyChanged(): void {
    if (destroyed) return
    documentIndex.scheduleBodyChange(room, () => {
      const doc = crepe.editor.ctx.get(editorViewCtx).state.doc
      return deriveTitleFromDoc(doc)
    })
  }

  crepe.on((listenerApi) => {
    listenerApi.selectionUpdated(() => {
      // Unit 27A: the number of the cursor block.
      blockGutter.refreshCurrent()
      // Unit 37B: WHY a microtask. Milkdown calls this listener inside the
      // `apply` of the plugin state, while `view.state` still holds the
      // state before the selection moved. A button that reads the view
      // (the size box shows the size of the selection) would show the
      // previous selection. The microtask runs after `dispatch` sets the
      // new state.
      queueMicrotask(() => {
        if (!destroyed) toolbar.refresh()
      })
      wordCountBar.scheduleUpdate()
      options.outlinePanel.refresh()
    })
    listenerApi.updated(() => {
      toolbar.refresh()
      findReplacePanel.refresh()
      wordCountBar.scheduleUpdate()
      options.outlinePanel.refresh()
      onBodyChanged()
    })
  })

  const disconnectCopyButtonWatcher = enhanceCodeBlockCopyButtons(editorRoot)

  // Round 22, paste as plain text. The normal paste stays as it is.
  async function runPastePlainText(): Promise<void> {
    const result = await pastePlainText(() => (destroyed ? null : crepe.editor.ctx.get(editorViewCtx)))
    if (result === "unavailable") {
      options.onNotice("Paste as plain text could not read the clipboard. Allow clipboard access for this page, or paste with Ctrl+V or Cmd+V.")
    }
  }

  // A window listener, the same pattern as `Mod-f`, `Mod-s`, and `Mod-o`.
  // WHY only while the focus is in the document text: the key must not
  // paste into the document from a sidebar field or from the hub address
  // field. A code block (CodeMirror) keeps its own paste, which is plain
  // text already.
  const isMac = isMacPlatform(navigator.platform)
  function onPastePlainKeydown(event: KeyboardEvent): void {
    if (!matchesShortcut(event, PASTE_PLAIN_TEXT_SHORTCUT, isMac)) return
    const view = crepe.editor.ctx.get(editorViewCtx)
    if (document.activeElement !== view.dom) return
    event.preventDefault()
    void runPastePlainText()
  }
  window.addEventListener("keydown", onPastePlainKeydown)

  return {
    room,

    doc: syncClient.doc,

    connectionSettings: connectionPanel.settingsElement,

    themeState,

    focusEditor: focusSessionEditor,

    // Round 22 (Unit 22D): a document that starts with a code block, a
    // table, or a divider gets an empty paragraph first. The rule and the
    // reason are in `title/body-entry.ts`.
    focusEditorAtStart(): void {
      if (destroyed) return
      if (source?.mode() === "source") {
        source.view.focusAtStart()
        return
      }
      const view = crepe.editor.ctx.get(editorViewCtx)
      view.dispatch(bodyEntryTransaction(view.state))
      view.focus()
    },

    deriveTitle(): string {
      if (destroyed) return UNTITLED
      return deriveTitleFromDoc(crepe.editor.ctx.get(editorViewCtx).state.doc)
    },

    encodeState(): Uint8Array {
      return Y.encodeStateAsUpdate(syncClient.doc)
    },

    searchText(): string {
      return extractPlainText(syncClient.doc)
    },

    revealText(query: string): void {
      const needle = query.trim()
      if (needle.length === 0) return
      // Unit 28B: in Source mode, the first match in the Markdown, with no
      // case, the same rule as the search.
      if (source?.mode() === "source") {
        const at = source.view.readText().toLowerCase().indexOf(needle.toLowerCase())
        if (at >= 0) source.view.select(at, at + needle.length)
        else source.view.focus()
        return
      }
      const view = () => crepe.editor.ctx.get(editorViewCtx)
      revealWhenReady({
        // The same rule as the search: no case, and never across two blocks.
        find: () => findMatches(view().state.doc, needle, { caseSensitive: false, wholeWord: false })[0] ?? null,
        select: (match) => {
          const current = view()
          current.dispatch(current.state.tr.setSelection(TextSelection.create(current.state.doc, match.from, match.to)).scrollIntoView())
          current.focus()
        },
        nextFrame: (callback) => requestAnimationFrame(callback),
        isGone: () => destroyed,
      })
    },

    insertFile(insertion: FileInsertion): boolean {
      if (destroyed) return false
      // Unit 28B: the Markdown goes in at the caret of the source in Source
      // mode, and in Side by side when the source had the focus last.
      if (source?.targetsSource()) {
        source.view.insertAtCaret(insertion.kind === "link" ? `${insertion.markdown} ` : `![${insertion.alt}](${insertion.src})`)
        return true
      }
      if (insertion.kind === "link") {
        crepe.editor.action(insert(insertion.markdown, true))
        // A plain space after the chip, with no mark. WHY: with the caret at
        // the end of the link, the next typed text or the next inserted
        // file went inside the link.
        const view = crepe.editor.ctx.get(editorViewCtx)
        const at = view.state.selection.to
        view.dispatch(view.state.tr.insert(at, view.state.schema.text(" ")).setStoredMarks([]))
      } else {
        crepe.editor.ctx.get(commandsCtx).call(insertImageCommand.key, { src: insertion.src, alt: insertion.alt })
      }
      return true
    },

    isSynced(): boolean {
      return !destroyed && syncClient.connectionState.getState() === "synced"
    },

    restoreVersion(state: Uint8Array): void {
      if (destroyed) throw new Error("The document closed.")
      // Unit 28B: the text typed in the source goes into the document first,
      // so the version that the hub saves before the restore holds it.
      source?.sync.flush()
      replaceBodyWithVersion(syncClient.doc, state)
      // The title of a document with no typed title follows its first
      // heading. Milkdown's `updated` listener skips a change from outside,
      // so the restore asks for the new title here.
      onBodyChanged()
    },

    linkContent(): PlainTextWithLinks {
      return extractPlainTextWithLinks(syncClient.doc)
    },

    exportMarkdown(): string | null {
      if (destroyed) return null
      // WHY no flush of the Markdown source here: its own pause applies the
      // text, and that change starts the next write. The quit calls
      // `flushSource` first.
      return readExportMarkdown(crepe.editor.ctx, themeState, meta)
    },

    exportMarkdownOf(doc: Y.Doc): string | null {
      if (destroyed) return null
      return readExportMarkdownOfDoc(crepe.editor.ctx, doc)
    },

    revealDocumentLink(ids: readonly string[]): void {
      if (source?.mode() === "source") {
        const text = source.view.readText()
        const found = ids.map((id) => text.indexOf(`x-editor://doc/${id})`)).filter((at) => at >= 0).sort((a, b) => a - b)[0]
        if (found !== undefined) source.view.select(found, found + "x-editor://doc/".length)
        else source.view.focus()
        return
      }
      const view = () => crepe.editor.ctx.get(editorViewCtx)
      const linkType = linkSchema.type(crepe.editor.ctx)
      revealWhenReady({
        find: () => firstLinkTo(view().state.doc, linkType, ids),
        select: (link) => {
          const current = view()
          current.dispatch(current.state.tr.setSelection(TextSelection.create(current.state.doc, link.from, link.to)).scrollIntoView())
          current.focus()
        },
        nextFrame: (callback) => requestAnimationFrame(callback),
        isGone: () => destroyed,
      })
    },

    tagAtCursor(): string | null {
      if (destroyed) return null
      return tagAtCursor(crepe.editor.ctx.get(editorViewCtx).state)?.key ?? null
    },

    flushSource(): void {
      if (!destroyed) source?.sync.flush()
    },

    pastePlainTextAtFocus(): void {
      if (destroyed) return
      const view = crepe.editor.ctx.get(editorViewCtx)
      if (document.activeElement === view.dom) {
        void runPastePlainText()
        return
      }
      // A code block or the Markdown source: CodeMirror takes the text as
      // typed text, which is plain already.
      const target = document.activeElement
      void readClipboardText().then((text) => {
        if (text === null) {
          options.onNotice("Paste as plain text could not read the clipboard. Paste with Ctrl+V or Cmd+V.")
          return
        }
        if (!destroyed && document.activeElement === target && text.length > 0) document.execCommand("insertText", false, text)
      })
    },

    paletteCommands(): PaletteItem[] {
      if (destroyed) return []
      const editorState = () => crepe.editor.ctx.get(editorViewCtx).state
      const runOnEditor = (command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): void => {
        const view = crepe.editor.ctx.get(editorViewCtx)
        command(view.state, (tr) => view.dispatch(tr))
        view.focus()
      }
      // Unit 36A: a row goes in the document or in a toggle body, never in a column.
      const insertColumnsCommand = (count: number): void => {
        if (!insertColumnsBlock(crepe.editor.ctx, count)) options.onNotice("Columns go after a paragraph, a heading, or a list item, and not inside a column. Put the cursor there.")
      }
      // Unit 27A: Connect with no hub address opens Hub connection, where
      // the user types one. With an address, it starts a new attempt now,
      // the same as Retry now. Disconnect shows only while a hub address
      // exists.
      const hubUrl = connectionClient.getHubUrl()
      const state = connectionClient.connectionState.getState()
      const linkAtCursor = documentLinkAtCursor(crepe.editor.ctx, crepe.editor.ctx.get(editorViewCtx).state)
      const sessionCommands = buildCommands(SESSION_COMMANDS, {
        "panel:find-replace": () => (source?.mode() === "source" ? source.view.openSearch() : findReplacePanel.open()),
        "panel:export": () => fileTransferControls.exportDocument(),
        "panel:import": () => fileTransferControls.chooseImportFile(),
        "editor:paste-plain-text": () => void runPastePlainText(),
        "session:connect": state === "synced" ? null : () => (hubUrl === null ? options.openConnectionSettings() : connectionClient.connect()),
        "session:disconnect": hubUrl === null || state === "offline" ? null : () => connectionClient.disconnect(),
        // Unit 27C, W3: the "[[" picker at the cursor, and the link at the
        // cursor.
        "links:insert": () => {
          if (!openLinkPicker(crepe.editor.ctx.get(editorViewCtx))) options.onNotice("A link to a document goes in the text of a paragraph, a heading, or a list. Put the cursor there, outside code and outside a link.")
        },
        "links:open-at-cursor": linkAtCursor === null || !options.documentLinks ? null : () => options.documentLinks?.openLink(linkAtCursor),
        // Unit 28B: the Copy button of the source, in every mode.
        // Unit 28C: the folds and the toggle block, in the editor only.
        "fold:toggle-at-cursor": source?.mode() === "source" || !toggleFoldAtCursor(editorState()) ? null : () => runOnEditor(toggleFoldAtCursor),
        "fold:fold-all": source?.mode() === "source" || !hasFoldTargets(editorState()) || !foldAllHeadings(editorState()) ? null : () => runOnEditor(foldAllHeadings),
        "fold:unfold-all": source?.mode() === "source" || !hasFolds(editorState()) ? null : () => runOnEditor(unfoldAll),
        // Unit 30B: Cmd+Enter, Tab, and Shift+Tab as commands.
        "toggle:act-at-cursor": source?.mode() === "source" || !toggleBlockAtCursor(editorState()) ? null : () => runOnEditor(ownUndoStep(toggleBlockAtCursor)),
        "nest:indent": source?.mode() === "source" ? null : () => runOnEditor(ownUndoStep(indentBlocks)),
        "nest:outdent": source?.mode() === "source" ? null : () => runOnEditor(ownUndoStep(outdentBlocks)),
        // Unit 30D: the last colour of the colour menu again, the same as
        // the key.
        "color:apply-last": source?.mode() === "source" ? null : () => runOnEditor(applyLastColorCommand),
        // Unit 37B: one step up or down the size list, the same as the keys.
        "size:larger": source?.mode() === "source" ? null : () => runOnEditor(stepSizeCommand(1)),
        "size:smaller": source?.mode() === "source" ? null : () => runOnEditor(stepSizeCommand(-1)),
        // Unit 37C: a math in the line, or a math block, at the caret.
        "math:inline": source?.mode() === "source" ? null : () => runOnEditor(insertInlineMathCommand),
        "math:block": source?.mode() === "source" ? null : () => runOnEditor(insertMathBlockCommand),
        "toggle:insert": source?.mode() === "source" ? null : () => {
          if (!insertToggleBlock(crepe.editor.ctx)) options.onNotice("A toggle block goes after a paragraph, a heading, or a list item. Put the cursor there.")
        },
        // Unit 36A: 2, 3, or 4 columns at the caret.
        "columns:insert-2": source?.mode() === "source" ? null : () => insertColumnsCommand(2),
        "columns:insert-3": source?.mode() === "source" ? null : () => insertColumnsCommand(3),
        "columns:insert-4": source?.mode() === "source" ? null : () => insertColumnsCommand(4),
        "source:copy": () => {
          if (!source) return
          if (source.mode() !== "editor" && source.mode() !== "web") {
            void source.view.copy()
            return
          }
          void copyText(readExportMarkdown(crepe.editor.ctx, themeState, meta)).then((copied) =>
            options.onNotice(copied ? "Copied the document as Markdown. Links to documents became plain titles." : "Copy failed. Open Source mode, select the text, and copy it with the keyboard."),
          )
        },
      })
      // Unit 27A: one row for each heading of the outline.
      const headings = options.outlinePanel.entries().map((entry, index) =>
        familyCommand("outline:go", String(index), entry.text.length > 0 ? entry.text : "(empty heading)", () => options.outlinePanel.jumpTo(entry))
      )
      // Unit 30D: one row for each colour of each kind, and Default, the
      // same as the entries of the colour menu.
      const colorRows =
        source?.mode() === "source"
          ? []
          : (["text", "background"] as const).flatMap((kind: ColorKind) =>
              [null, ...COLOR_NAMES].map((name: ColorName | null) =>
                familyCommand(kind === "text" ? "color:text" : "color:background", name ?? "default", name ? COLOR_LABELS[name] : "Default", () => {
                  runOnEditor(setColorCommand(kind, name))
                  rememberPickedColor(name ? { kind, name } : null)
                }),
              ),
            )
      // Unit 37B: one row for each size of the size menu, and Default.
      const sizeRows =
        source?.mode() === "source"
          ? []
          : sizeMenuEntries().map(({ size }) =>
              familyCommand("size:set", size === null ? "default" : String(size), sizeCommandName(size), () => runOnEditor(setSizeCommand(size))),
            )
      return [...commandsFromToolbarItems(buildToolbarItems(), toolbarContext, () => toolbar.refresh()), ...sessionCommands, ...colorRows, ...sizeRows, ...headings]
    },

    noteBodyChanged(): void {
      onBodyChanged()
    },

    async destroy(): Promise<void> {
      if (destroyed) return
      destroyed = true
      destroyedRef.value = true

      // Stop everything this session owns OUTSIDE the sync client and the
      // editor first, so none of it can fire again while the five
      // numbered steps below run.
      // Unit 28B: the text typed in the source goes into the document
      // first, while the editor still exists.
      source?.destroy()
      options.outlinePanel.setJumpHandler(null)
      unsubscribeViewMode()
      unsubscribeViewModeBefore()
      switchPosition.destroy()
      // Unit 38C: the pending stamp can belong to another pane of this room.
      // Give the stamp to that pane, or the last edit never reaches
      // `updatedAt`.
      if (documentIndex.cancelBodyChange(room)) options.handOffBodyChange?.()
      window.removeEventListener("keydown", onPastePlainKeydown)
      disconnectCopyButtonWatcher()
      fileTransferControls.destroy()
      connectionPanel.destroy()
      options.outlinePanel.detach()
      syncClient.doc.off("update", onDocUpdate)
      unsubscribeLineNumbers()
      unsubscribeLeftMargin()
      blockGutter.destroy()
      saveIndicator.destroy()
      wordCountBar.destroy()
      wordCountBar.element.remove()
      findReplacePanel.destroy()
      findReplacePanel.element.remove()
      unbindThemeMeta()
      unsubscribeThemeCss()
      unsubscribeThemeToolbar()
      unsubscribeChoiceToolbar()
      colorMenu.destroy()
      sizeMenu.destroy()
      choiceMenu.destroy()
      floatingToolbar.destroy()
      toolbar.destroy()
      toolbar.element.remove()

      // Take this view out of the undo list before the Milkdown editor's own
      // destroy runs, so a keydown already in flight can never call
      // `yUndo`/`yRedo` against a view mid-teardown. The other panes keep
      // their entries (Unit 38C).
      disposeCollab()

      // Disconnect `CollabService` before `crepe.destroy()` below, not
      // after. `crepe.destroy()` is `async`, the `WebsocketProvider` is
      // still alive at this point (it is destroyed two steps from now, per
      // the numbered order below), and a remote update landing during that
      // `await` would otherwise still dispatch into the view Milkdown is
      // mid-teardown on. See the WHY comment on `disconnectCollab` in
      // `../collab/setup-collab.ts` for the exact failure a real
      // two-context Playwright switch caught here.
      disconnectCollab(crepe)

      // 1. The Milkdown editor instance, through its own destroy method.
      await crepe.destroy()

      // 2. WebsocketProvider (`destroy()`, not only `disconnect()`).
      // 3. IndexeddbPersistence.
      // 4. The Awareness instance.
      // 5. The Y.Doc.
      // `packages/sync/src/create-sync-client.ts`'s `destroy()` performs
      // this sequence. Its WHY comment explains what matters there: the
      // provider must be destroyed, or every remote peer keeps a ghost
      // cursor. The order of steps 2 to 5 does not change that result.
      // Unit 38C: a leased client goes back to the room pool. The pool
      // destroys it after the last pane of the room let go.
      await (lease ? lease.release() : syncClient.destroy())
    },
  }
}
