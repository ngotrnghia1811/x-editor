import "@milkdown/kit/prose/view/style/prosemirror.css"
import "@milkdown/kit/prose/tables/style/tables.css"
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css"
// WHY both Crepe files: `classic.css` holds only the `--crepe-*` colour and
// font values. The rules that draw the block handle, the link tooltip, the
// slash menu, and the table and image controls live in the common
// stylesheet. Without it, that floating UI rendered as plain, always
// visible elements below the document. `style.css` points the `--crepe-*`
// values at the open document theme.
import "@milkdown/crepe/theme/common/style.css"
import "@milkdown/crepe/theme/classic.css"
import "./style.css"
import "./markdown/colors.css"
import "./markdown/math.css"
import "./toolbar/toolbar.css"
import "./toolbar/color-menu.css"
import "./toolbar/size-menu.css"
import "./toolbar/choice-menu.css"
import "./toolbar/floating-toolbar.css"
import "./settings/toolbar-section.css"
import "./code-block/code-block.css"
import "./collab/connection-panel.css"
import "./collab/live-cursors.css"
import "./sidebar/sidebar.css"
import "./file-transfer/file-transfer.css"
import "./find-replace/find-replace.css"
import "./word-count/word-count.css"
import { createStatusPathSource, groupNameOfDocument, type StatusPathSource } from "./word-count/status-path-source"
import "./outline/outline.css"
import "./palette/command-palette.css"
import "./editor/inline-form.css"
import "./undo-toast/undo-toast.css"
import "./focus-mode/focus-mode.css"
import "./title/title-field.css"
import "./view-mode/view-mode.css"
import "./web-view/web-page.css"
import "./web-view/web-view.css"
import "./split/split.css"
import "./theme-picker/theme-picker.css"
import "./line-numbers/line-numbers.css"
import "./trash/trash.css"
import "./history/history.css"
import "./settings/settings.css"
import "./files/files.css"
import "./links/links.css"
import "./tags/tags.css"
import "./workspace/confirm-dialog.css"
import "./markdown/math-repair-dialog.css"
import "./folding/folding.css"
import "./columns/columns.css"
import "./page-setup/page-setup.css"
import "./indent-guides/indent-guides.css"
import "./print/print.css"
import "./visual-issues/visual-issues.css"
import "./images/images.css"

import { clearLocalRoomData, createSyncClient, isLocalOnlyRoom, replicateRoom, waitForConnectionState } from "@x-editor/sync"
import type * as Y from "yjs"
import { Doc, encodeStateAsUpdate } from "yjs"
import { APP_VERSION } from "./about/about"
import { getRoomParamFromUrl, isReservedRoomName, urlWithRoom } from "./collab/room"
import { isDiagnosticsRequested } from "./diagnostics/diagnostics-flag"
import { UNTITLED } from "./documents/derive-title"
import { dailyNoteTitle, findDailyTemplate, listTemplates, localDateKey, placeholderValues, titleFromTemplate } from "./documents/daily-note"
import { createDocumentIndexClient, type CreateDocumentOptions, type DocumentSummary } from "./documents/document-index"
import { deleteGroupWithDocuments } from "./documents/group-delete"
import { documentStateFromTemplate } from "./documents/template-copy"
import { formatRelativeTime } from "./documents/relative-time"
import {
  OPEN_COMMAND_PALETTE_SHORTCUT,
  OPEN_SETTINGS_SHORTCUT,
  OPEN_TODAY_NOTE_SHORTCUT,
  QUICK_OPEN_SHORTCUT,
  TOGGLE_FOCUS_MODE_SHORTCUT,
  CYCLE_VIEW_MODE_SHORTCUT,
  CYCLE_SPLIT_LAYOUT_SHORTCUT,
} from "./editor/shortcuts"
import type { ImportedDocumentSeed } from "./file-transfer/file-transfer-controls"
import { getHostOpenFileBridge, readHostOpenFileMessage, type HostOpenFileMessage } from "./file-transfer/host-open-file-bridge"
import { deriveImportTitle, parseImportedMarkdown } from "./file-transfer/import-content"
import { getHostOpenedBridge, readFetchResult, readRevealAnswer as readOpenedRevealAnswer, readWriteResult, type OpenedChange, type OpenedOutcome } from "./opened/host-opened-bridge"
import { createOpenedChangeRunner } from "./opened/opened-changes"
import { convertOpenedEntry, type ConvertTarget, type RoomCopy } from "./opened/opened-convert"
import { mergeFileIntoRoom } from "./opened/opened-merge"
import { createOpenedState, openedIdOfRoom, openedRoomName } from "./opened/opened-state"
import { createOpenedWriter } from "./opened/opened-writer"
import { watchCodeMirrorMeasure } from "./code-block/code-mirror-remeasure"
import { getHostPrintBridge } from "./print/host-print-bridge"
import { createPrintDocument, type PrintDocument } from "./print/print-document"
import { createWebView, type WebView } from "./web-view/web-view"
import { getHostSpellingBridge, readContextMenuCommand } from "./spelling/host-spelling-bridge"
import { createSpellingSection, createSpellingSetting, type SpellingSetting } from "./settings/spelling-section"
import { createFilesIndexClient } from "./files/files-index"
import { createFilesWorkspace } from "./files/files-workspace"
import { getHostFilesBridge } from "./files/host-files-bridge"
import { createFocusMode } from "./focus-mode/focus-mode"
import { createHistoryPanel } from "./history/history-panel"
import { createLeftMarginSetting } from "./line-numbers/left-margin"
import { createLineNumbersToggle } from "./line-numbers/line-numbers"
import { createBacklinkIndex, documentBacklinksOf, linkedFromRows } from "./links/backlink-index"
import { createBacklinksPanel, type BacklinksPanel } from "./links/backlinks-panel"
import { createTagIndex, documentTagsOf, matchingTags, taggedDocumentRows } from "./tags/tag-index"
import { MISSING_DOCUMENT_MESSAGE } from "./links/document-link"
import type { DocumentLinkHost } from "./links/document-links-plugin"
import { createOfflineStatus } from "./offline/offline-status"
import { createReplicationQueue } from "./offline/replication-queue"
import type { FrontmatterExtras } from "./markdown/frontmatter"
import { createOutlinePanel } from "./outline/outline-panel"
import { createCommandPalette } from "./palette/command-palette"
import type { PaletteItem } from "./palette/palette-commands"
import { buildCommands, familyCommand, APP_COMMANDS } from "./palette/command-catalog"
import { FORMAT_GUIDE_MARKDOWN } from "./guide/format-guide"
import { FORMAT_GUIDE_ID, FORMAT_GUIDE_TITLE, findFormatGuide } from "./guide/format-guide-logic"
import { GUIDE_SEED_SWITCH_KEY, decideGuideSeed, decideGuideUpdate, guideClientId, guideSeedAllowed, hashText, ownsClaim, type GuideSeedSwitch } from "./guide/guide-seed-logic"
import { GUIDE_MAP_NAME, adoptGuide, claimGuideUpdate, readGuideState, recordGuideText, seedGuideEntry, type GuideMap } from "./documents/guide-state"
import { COMMANDS_ONLY_PREFIX, formatShortcut, isMacPlatform, matchesShortcut, unifiedPaletteRows, type DocumentRows } from "./palette/palette-logic"
import { searchDocuments, toSearchText, type SearchText } from "./search/document-search"
import { extractPlainTextWithLinks } from "./search/plain-text"
import { createAboutSection } from "./settings/about-section"
import { createFileStorageSection, FILE_STORAGE_SECTION_ID } from "./settings/file-storage-section"
import { getHostMenuBridge } from "./settings/host-menu-bridge"
import { getHostImagesBridge } from "./images/host-images-bridge"
import { startImageHostSync } from "./images/image-host-sync"
import { getImageVisibility } from "./images/image-visibility"
import { configurePictureContext } from "./images/picture-context"
import { groupFolderNameOf } from "./images/picture-path"
import { effectiveGroupId } from "./documents/document-groups"
import { createHubSection, HUB_SECTION_ID } from "./settings/hub-section"
import { createOfflineSection } from "./settings/offline-section"
import { createVisualIssuesSection } from "./settings/visual-issues-section"
import { createFolderSection, createFolderSetting, createOpenedBackupSetting } from "./settings/folder-section"
import { createFolderWriter } from "./folder-link/folder-writer"
import { getHostFolderBridge, readRevealAnswer, type ChangeOutcome } from "./folder-link/host-folder-bridge"
import { createFolderChangeRunner } from "./folder-link/folder-changes"
import { createFolderConverter, type FolderConverter } from "./folder-link/folder-converter"
import { mergeFileIntoDocument } from "./folder-link/folder-merge"
import { revealLabelFor } from "./sidebar/row-menu-logic"
import { screenOf } from "./visual-issues/visual-issue-logic"
import { createIssueReporter } from "./visual-issues/visual-issue-reporter"
import { createIssueToast } from "./visual-issues/visual-issue-toast"
import { createPageSetupSection } from "./settings/page-setup-section"
import { createPageSetupSetting } from "./page-setup/page-setup"
import { createThemeChoiceSetting } from "./page-setup/theme-choice"
import { machineColorsHint } from "./page-setup/theme-choice-logic"
import { createThemeChoiceRows } from "./page-setup/theme-choice-rows"
import { isDefaultPageSetup } from "./page-setup/page-setup-logic"
import { createIndentGuidesSetting, setSharedIndentGuides } from "./indent-guides/indent-guides"
import { createIndentGuidesRows } from "./indent-guides/indent-guides-rows"
import { settingsPaletteCommands } from "./settings/settings-commands"
import { createSettingsDialog } from "./settings/settings-dialog"
import { createSettingsRegistry } from "./settings/settings-registry"
import { shortcutRows } from "./settings/shortcut-list"
import { createShortcutsSection } from "./settings/shortcuts-section"
import { createThemeSection } from "./settings/theme-section"
import { createToolbarSection } from "./settings/toolbar-section"
import { createToolbarPrefs } from "./toolbar/toolbar-prefs"
import { createSidebar } from "./sidebar/sidebar"
import { currentTarget, groupDeletedNotice, groupDeleteMessage, groupDeleteTitle, sameTarget, TEMPLATES_SECTION_NAME, UNGROUPED_SECTION_NAME, type MoveTarget } from "./sidebar/sidebar-sections"
import { createSidebarResizer } from "./sidebar/sidebar-resizer"
import { createViewMode, readStoredViewMode, writeStoredViewMode, type ViewModeController } from "./view-mode/view-mode"
import { sideBySideLayout, VIEW_MODE_LABELS, type ViewMode } from "./view-mode/view-mode-logic"
import { createThemePicker } from "./theme-picker/theme-picker"
import { createThemeDisplay } from "./theme-picker/theme-picker-logic"
import { applyThemeToDocument, type ThemeName } from "./themes"
import { buildToolbarItems } from "./toolbar/toolbar-items"
import { createTitleField, type TitleField } from "./title/title-field"
import { createTrashPanel } from "./trash/trash-panel"
import { windowTitleFor } from "./title/title-field-logic"
import { createUndoToast } from "./undo-toast/undo-toast"
import { createAppAlert } from "./workspace/app-alert"
import { createConfirmDialog } from "./workspace/confirm-dialog"
import { describeError } from "./workspace/describe-error"
import { setUpWebAppMode } from "./web-app/web-app-mode"
import { createDeleteUndo } from "./workspace/delete-undo"
import { createHubDeleteQueue, HUB_DELETE_RETRY_MS, summaryOfQueuedDelete } from "./workspace/hub-delete-queue"
import { deleteRoomOnHub, roomDeleteMetadata } from "./workspace/hub-http"
import { nextDocumentIdAfter } from "./workspace/start-document"
import { resolveStartRoom } from "./workspace/start-wait"
import { listTrashOnHub, restoreTrashOnHub, type TrashListItem } from "./workspace/hub-trash"
import { listVersionsOnHub, readVersionOnHub, saveVersionOnHub, type VersionContent } from "./workspace/hub-versions"
import { captureRoomState, SEED_HUB_WAIT_MS, seedRoomState, sendRoomState, waitForSyncedOrClosed } from "./workspace/room-state"
import { createMathRepairDialog } from "./markdown/math-repair-dialog"
import { repairEscapedMathDocuments, scanEscapedMath } from "./markdown/math-repair-flow"
import { createUnsentRoomList, nudgeUpdatedAt, UNSENT_ROOM_RETRY_MS } from "./workspace/unsent-rooms"
import { openDocumentSession, type DocumentSession } from "./workspace/document-session"
import { createSwitchQueue } from "./workspace/switch-queue"
import { createOpenRooms } from "./workspace/open-rooms"
import { createRoomPool } from "./workspace/room-pool"
import { createChoiceMenu } from "./toolbar/choice-menu"
import { createGatedOutline, createGatedThemeDisplay, type GatedOutline, type GatedThemeDisplay } from "./split/pane-gates"
import { createSplitLayoutButton, type SplitLayoutButton } from "./split/split-layout-button"
import {
  dropMissingRooms,
  displayLayout,
  emptyPane,
  isNarrow,
  nextActivePane,
  nextLayout,
  openInSplitTarget,
  paneCount,
  panesOfRoom,
  resizePanes,
  SPLIT_LAYOUT_LABELS,
  visiblePanes,
  type SplitLayout,
  type SplitState,
} from "./split/split-logic"
import { readSplitState, writeSplitState } from "./split/split-prefs"
import { createSplitView, type PaneView, type SplitView } from "./split/split-view"

type InitialContent = { markdown: string; theme: ThemeName; frontmatterExtras?: FrontmatterExtras }

// Unit 38C: one pane of the split view. A pane holds its own document session,
// its own view mode, title field, Web view, "Linked from" panel, and print
// heading. Only the page-wide parts (the sidebar, the outline, the theme of
// the page, the one toolbar row) are shared, through the two gates.
interface Pane {
  // A stable number for the room claims of this pane. It never changes.
  readonly id: number
  readonly view: PaneView
  readonly viewMode: ViewModeController
  readonly webView: WebView
  readonly titleField: TitleField
  readonly backlinksPanel: BacklinksPanel
  readonly print: PrintDocument
  readonly layoutButton: SplitLayoutButton
  readonly themeGate: GatedThemeDisplay
  readonly outlineGate: GatedOutline
  // The room that the pane shows, or null for an empty pane.
  room: string | null
  session: DocumentSession | null
  // The timer of the delayed file write of a pane that is not active.
  backgroundWrite: ReturnType<typeof setTimeout> | null
}

// How long a pane that is not active waits before its text goes to the file
// (the same wait as the active pane, `folder-writer.ts`).
const BACKGROUND_WRITE_MS = 2000

// Unit 28A, O3: the sign that lists the tags in the palette.
const TAG_PREFIX = "#"

// Unit 25A: `localStorage`, or null where the page cannot use it.
function pageStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) {
    throw new Error(`Missing required element #${id}`)
  }
  return element
}

async function main(): Promise<void> {
  // Unit 26C-1: in the iPad web app (a page that the hub served), the hub
  // address and the Files bridge must exist before the first sync client.
  setUpWebAppMode()

  const sidebarRoot = requireElement("sidebar-root")
  const mainRoot = requireElement("main-root")
  const toolbarRoot = requireElement("toolbar-root")
  // Unit 38C: the panes of the split view sit in `#split-root`. A pane holds
  // the document row, the title field, and the editor of one document.
  const splitRoot = requireElement("split-root")
  const diagnosticsRoot = requireElement("diagnostics-root")
  const filesRoot = requireElement("files-root")

  // Audit Major 4 (round 18): the one visible place for a failed open,
  // switch, or delete. It sits before `#toolbar-root`, outside every
  // element a session owns, so a session teardown never removes it.
  const appAlert = createAppAlert()
  mainRoot.insertBefore(appAlert.element, toolbarRoot)

  // Section 2.4: "Keep the index connection ALIVE across a switch." This
  // client is built once, here, and never destroyed by anything in this
  // file except a future full-page teardown this application does not
  // have today.
  const documentIndex = createDocumentIndexClient()
  // Unit 26B: the synced list of the Files table, in the `__files` room.
  // Like the document index, it stays open for the whole page session.
  const filesIndex = createFilesIndexClient()
  await Promise.all([documentIndex.whenReady(), filesIndex.whenReady()])

  // Unit 38C: `currentSession` is the session of the ACTIVE pane. WHY a
  // variable and not a call: about 60 places below mean "the open
  // document" (the palette, Export, Find, the status line, the history).
  // With a split view they all act on the active pane, and
  // `syncCurrentSession()` keeps this variable equal to it.
  let currentSession: DocumentSession | null = null
  // Unit 24C, S1: the rooms that a session owns now: the open one, one
  // that opens, and one that closes. The replication queue never starts a
  // job for them, so no second connection opens for the open room.
  // Unit 38C: each pane claims its own rooms, so two panes of one room keep
  // the room open until both leave it (`workspace/open-rooms.ts`).
  const openRooms = createOpenRooms()
  // Unit 38C: one sync client for each room that a pane shows, shared by the
  // panes of that room (`workspace/room-pool.ts`). WHY: two clients on one
  // room would hold two copies of the text that the hub then merges, and a
  // second IndexedDB connection for the same room. One client means one
  // `Y.Doc`, so both panes edit the same text.
  const roomPool = createRoomPool(
    (room) => createSyncClient({ room, unloadJournal: true }),
    (error) => console.error(`[x-editor] a room client did not close: ${describeError(error)}`),
  )
  // Unit 38C: the panes in slot order, the active one, and the layout of this
  // device (`split/split-logic.ts`). One pane is the Single layout of before.
  const panes: Pane[] = []
  let activeIndex = 0
  let splitLayout: SplitLayout = "single"
  let splitSizes = { col: 0.5, row: 0.5 }
  function activePane(): Pane | null {
    return panes[activeIndex] ?? null
  }
  function isActivePane(pane: Pane): boolean {
    return panes[activeIndex] === pane
  }
  // WHY a function: a session starts, ends, or moves to another pane at many
  // places. Each of them calls this, so `currentSession` never lags.
  function syncCurrentSession(): void {
    currentSession = activePane()?.session ?? null
  }
  // The live session of a room in any pane. The active pane comes first.
  function sessionOfRoom(room: string): DocumentSession | null {
    const active = activePane()
    if (active?.session?.room === room) return active.session
    return panes.find((pane) => pane.session?.room === room)?.session ?? null
  }
  // A live session for a job that needs any editor (the conversion of a
  // closed document to Markdown).
  function anySession(): DocumentSession | null {
    return currentSession ?? panes.find((pane) => pane.session !== null)?.session ?? null
  }

  // Unit 24C, O1: the plain text of each closed document, for the full-text
  // search of quick open. The replication queue fills it, one document at a
  // time, from the local copies.
  const searchTexts = new Map<string, SearchText>()

  // Unit 27C, W3: the links between the documents on this machine, for the
  // "Linked from" panel. The same replication jobs fill it, from the
  // offline copy of each document, and the open document gives its own
  // links after each change (`links/backlink-index.ts`).
  const backlinks = createBacklinkIndex()

  // Unit 28A, O3: the tags of the documents on this machine, for the
  // palette, the autocomplete, and the list of the documents with a tag.
  // The same replication jobs fill it, and the open document gives its own
  // tags after each change (`tags/tag-index.ts`).
  const tagIndex = createTagIndex()

  // Unit 24C, S1: the offline copy of every document in the index
  // (`offline/replication-queue.ts`). WHY the state of the index connection
  // decides the pull: the index client reaches "synced" only while the hub
  // answers, and it goes "offline" when the user presses Disconnect. With
  // no such state, a job reads the local copy only, so the search still
  // gets its text.
  const offlineStatus = createOfflineStatus()
  const indexConnection = documentIndex.syncClient.connectionState
  function refreshOfflineStatus(): void {
    offlineStatus.update(replication.status(), documentIndex.syncClient.getHubUrl() !== null)
  }
  // Unit 34C-1: the linked folder of the desktop app. With no bridge (a
  // browser tab, the iPad web app) nothing below runs.
  const folderBridge = getHostFolderBridge()
  const folderWriter = folderBridge
    ? createFolderWriter({
        bridge: folderBridge,
        listDocuments: () => documentIndex.list(),
        listGroups: () => documentIndex.listGroups(),
        openDocument: () => {
          const session = currentSession
          // Unit 35B: a row of the Opened section is no document of the
          // list, so the sync folder never gets it.
          return session && !isLocalOnlyRoom(session.room) ? { id: session.room, text: session.exportMarkdown() } : null
        },
      })
    : null
  // Unit 35B: the Opened section of the desktop app. With no bridge (a browser
  // tab, the iPad web app) nothing below runs. `openedState` is the copy of
  // the list that the main process keeps. `openedWriter` sends the text of a
  // document that has a file on this Mac (`opened/opened-writer.ts`).
  const openedBridge = getHostOpenedBridge()
  const openedState = openedBridge ? createOpenedState(openedBridge) : null
  const openedWriter = openedBridge
    ? createOpenedWriter({
        bridge: openedBridge,
        openDocument: () => {
          const session = currentSession
          const link = session ? (openedState?.linkOfRoom(session.room) ?? null) : null
          return session && link !== null ? { id: link, text: session.exportMarkdown() } : null
        },
      })
    : null
  // The name that the title field, the window, and the PDF show for the open
  // room: the file name for a row of the Opened section, else the title.
  function titleOfRoom(room: string): string | null {
    const openedId = openedIdOfRoom(room)
    if (openedId !== null) return openedState?.entry(openedId)?.name ?? null
    return documentIndex.snapshotDocument(room)?.title ?? null
  }
  // Show in Finder of the row menu. The open document writes its file
  // first, so a new document has a file to show. Another document that has
  // no file yet gets a short message (`folder-link-service.ts`).
  async function revealInFolder(target: { kind: "document" | "group"; id: string }): Promise<void> {
    if (!folderBridge) return
    try {
      if (target.kind === "document" && target.id === currentSession?.room) await folderWriter?.flushOpenDocument(true)
      const answer = readRevealAnswer(await folderBridge.reveal(target))
      if (!answer.ok) appAlert.show(answer.message)
    } catch (error) {
      appAlert.show(`The folder did not open. ${describeError(error)}`)
    }
  }
  // Unit 38J (Q-A 38.2): the status line of a pane shows the path of its
  // document. The desktop app asks the main process (the sync folder file, or
  // the real path of an Opened file). The web app and the iPad build the
  // relative path from the title and the group.
  function statusPathSourceFor(room: string): StatusPathSource {
    const openedId = openedBridge ? openedIdOfRoom(room) : null
    const bridgeDocumentPath = folderBridge?.documentPath
    const bridgeOpenedPath = openedBridge?.path
    const canReveal = openedId !== null ? openedBridge !== undefined : folderBridge !== undefined
    return createStatusPathSource({
      room,
      openedId,
      ...(bridgeDocumentPath && folderBridge ? { hostDocumentPath: (id: string) => bridgeDocumentPath.call(folderBridge, id) } : {}),
      ...(bridgeOpenedPath && openedBridge ? { hostOpenedPath: (id: string) => bridgeOpenedPath.call(openedBridge, id) } : {}),
      indexTitle: (id) => documentIndex.snapshotDocument(id)?.title ?? null,
      indexGroupName: (id) => groupNameOfDocument(documentIndex.snapshotDocument(id)?.groupId, documentIndex.listGroups()),
      subscribeChanges: (listener) => {
        const stops = [documentIndex.subscribe(listener), openedState?.subscribe(listener), folderBridge?.onStatus(listener)]
        return () => {
          for (const stop of stops) stop?.()
        }
      },
      ...(canReveal
        ? {
            reveal: {
              label: revealLabelFor(isMacPlatform(navigator.platform) ? "darwin" : "linux"),
              run: () => void (openedId !== null ? revealOpenedRow(openedId) : revealInFolder({ kind: "document", id: room })),
            },
          }
        : {}),
    })
  }
  // The documents that a replication job read while no editor was open to
  // convert them. They go back to the queue after the next mount.
  const folderUnconverted = new Set<string>()
  function folderMarkdownOf(id: string, doc: Y.Doc): string | undefined {
    // Unit 35B: a document that keeps a link to a file on this Mac needs its
    // text too, for the file.
    if (!folderWriter && openedState?.isLinked(id) !== true) return undefined
    const session = anySession()
    if (!session) {
      folderUnconverted.add(id)
      return undefined
    }
    try {
      return session.exportMarkdownOf(doc) ?? undefined
    } catch (error) {
      // WHY no throw: a document that does not convert must not stop the
      // search text and the links of the same job.
      console.error(`[x-editor] folder link: could not convert "${id}": ${describeError(error)}`)
      return undefined
    }
  }
  const replication = createReplicationQueue({
    listDocuments: () => documentIndex.list(),
    hasDocument: (id) => documentIndex.documents.has(id),
    isOpen: (id) => openRooms.has(id),
    replicate: async (id, signal) => {
      const hubUrl = indexConnection.getState() === "synced" ? documentIndex.syncClient.getHubUrl() : null
      // Unit 27C: one read of the `Y.Doc` gives the text and its links.
      const result = await replicateRoom({
        room: id,
        hubUrl,
        read: (doc) => ({ ...extractPlainTextWithLinks(doc), markdown: folderMarkdownOf(id, doc) }),
        signal,
      })
      if (result.pullError) console.warn(`[x-editor] the offline copy of "${id}" did not reach the hub: ${result.pullError}`)
      const { markdown } = result.value
      return {
        availableOffline: result.availableOffline,
        text: result.value.text,
        links: result.value.links,
        code: result.value.code,
        ...(markdown !== undefined ? { markdown } : {}),
      }
    },
    onResult: (id, result) => {
      searchTexts.set(id, toSearchText(result.text))
      const content = { text: result.text, links: [...(result.links ?? [])], code: [...(result.code ?? [])] }
      backlinks.setSource(id, documentBacklinksOf(content))
      tagIndex.setSource(id, documentTagsOf(content))
      // Unit 34C-1: the open document writes its own file, from the editor.
      if (result.markdown !== undefined && !openRooms.has(id)) {
        folderWriter?.writeText(id, result.markdown)
        // Unit 35B: the file of a linked document follows the offline copy,
        // so an edit from another machine reaches it. The main process
        // writes nothing when the text did not change.
        if (openedState?.isLinked(id) === true) openedWriter?.writeText(id, result.markdown)
      }
    },
    onChange: refreshOfflineStatus,
    onError: (id, error) => console.error(`[x-editor] the offline copy of "${id}" failed: ${describeError(error)}`),
  })
  documentIndex.subscribe(() => replication.syncWithIndex())
  // Unit 34H: the rooms whose local state did not reach the hub yet
  // (`workspace/unsent-rooms.ts`, Q-A 22.3). The list sends them when the
  // index connection reaches the hub, at start, and every 5 minutes.
  const unsentRooms = createUnsentRoomList({
    storage: pageStorage(),
    send: (room) => sendRoomState(room),
    hasDocument: (id) => documentIndex.documents.has(id),
    canSend: () => indexConnection.getState() === "synced",
    // WHY the nudge: another machine pulls the closed document again only
    // when its `updatedAt` changes, and it can hold an empty pull.
    onSent: (room) => nudgeUpdatedAt(documentIndex.documents, room),
  })
  // Writes a new state into the local copy of `room`, and keeps the room on
  // the unsent list until the hub has the state. The mark comes first, so a
  // quit during the hub wait keeps it.
  function seedRoomWithResend(room: string, update: Uint8Array, onHubWaitEnd?: () => void): Promise<void> {
    const token = unsentRooms.mark(room)
    return seedRoomState(room, update, SEED_HUB_WAIT_MS, (sentToHub) => {
      if (sentToHub && token !== null) unsentRooms.clear(room, token)
      onHubWaitEnd?.()
    })
  }
  indexConnection.subscribe((state) => {
    if (state === "synced") void unsentRooms.flush()
  })
  setInterval(() => void unsentRooms.flush(), UNSENT_ROOM_RETRY_MS)
  if (folderWriter) {
    documentIndex.subscribe(() => folderWriter.layoutChanged())
    folderWriter.layoutChanged()
  }
  // Unit 34C-2: the hidden editor that converts the files of the folder,
  // made at the first change that needs it.
  let folderConverterReady: Promise<FolderConverter> | null = null
  // How long a merge waits for the hub. A LAN hub answers in milliseconds.
  const FOLDER_HUB_WAIT_MS = 5000
  function folderConverter(): Promise<FolderConverter> {
    folderConverterReady ??= createFolderConverter().catch((error: unknown) => {
      folderConverterReady = null
      throw error
    })
    return folderConverterReady
  }
  // Unit 34C-2: merges an outside edit of a file into its document (Q-A
  // 9.3, 12.6 b). A short sync client opens the room, as the undo of a
  // delete does (`workspace/room-state.ts`). The block apply then changes
  // only the blocks that differ, and the hub gives them to the open editor
  // and to the other machines like any remote edit.
  // WHY "later" for the open document with no hub: the change then reaches
  // only the local copy, and the open editor would write its old text over
  // the file. The next scan tries again.
  async function mergeFolderEdit(change: { id: string; text: string; base: string | null }): Promise<ChangeOutcome> {
    const converter = await folderConverter()
    // WHY a box: the task below sets the outcome, and TypeScript does not
    // see a change made inside a callback.
    const result: { outcome: ChangeOutcome } = { outcome: { outcome: "later" } }
    // WHY in the switch queue: no document opens or closes during the merge.
    await switchQueue.run(async () => {
      await replication.yieldRoom(change.id)
      const open = openRooms.has(change.id)
      const client = createSyncClient({ room: change.id })
      try {
        await client.whenIndexedDbSynced
        const synced = client.getHubUrl() !== null && (await waitForConnectionState(client.connectionState, "synced", FOLDER_HUB_WAIT_MS))
        if (open && !synced) return
        // Unit 34H: a closed document takes the change in its local copy
        // only. The unsent list gives it to the hub later.
        if (!synced) unsentRooms.mark(change.id)
        const merged = mergeFileIntoDocument(change.base, change.text, converter.markdownOf(client.doc))
        converter.applyMarkdown(client.doc, merged.text)
        result.outcome = { outcome: "done", text: converter.markdownOf(client.doc) }
      } finally {
        await client.destroy().catch((error: unknown) => {
          console.error(`[x-editor] folder link: the sync client of "${change.id}" did not close: ${describeError(error)}`)
        })
      }
    })
    // The search text and the offline copy follow the merged text.
    if (result.outcome.outcome === "done" && !openRooms.has(change.id)) replication.enqueue(change.id)
    return result.outcome
  }
  // Unit 35B: merges an outside edit of a listed file into its document
  // (`opened/opened-merge.ts`). The merge rule is the one of the sync folder.
  // - A row of the Opened section lives in a local-only room with no hub, so
  //   nothing waits for the hub. The open row takes the change in its own
  //   `Y.Doc`. A closed row takes it in a short local client.
  // - A linked document is a normal synced document. It waits for the hub
  //   when its editor is open, the same as `mergeFolderEdit` does, so the
  //   change never reaches the local copy only.
  async function mergeOpenedEdit(change: OpenedChange): Promise<OpenedOutcome> {
    const converter = await folderConverter()
    const local = change.entryKind === "opened"
    const room = local ? openedRoomName(change.id) : change.id
    const result: { outcome: OpenedOutcome } = { outcome: { outcome: "later" } }
    await switchQueue.run(async () => {
      await replication.yieldRoom(room)
      const live = sessionOfRoom(room)
      if (live && local) {
        result.outcome = mergeFileIntoRoom(change, live.doc, converter)
        return
      }
      const open = openRooms.has(room)
      const client = createSyncClient({ room })
      try {
        await client.whenIndexedDbSynced
        if (!local) {
          const synced = client.getHubUrl() !== null && (await waitForConnectionState(client.connectionState, "synced", FOLDER_HUB_WAIT_MS))
          if (open && !synced) return
          // Unit 34H: as in `mergeFolderEdit`.
          if (!synced) unsentRooms.mark(room)
        }
        result.outcome = mergeFileIntoRoom(change, client.doc, converter)
      } finally {
        await client.destroy().catch((error: unknown) => {
          console.error(`[x-editor] opened files: the sync client of "${room}" did not close: ${describeError(error)}`)
        })
      }
    })
    if (result.outcome.outcome === "done" && !local && !openRooms.has(room)) replication.enqueue(room)
    return result.outcome
  }
  // The hub is back: every document gets a new pull.
  indexConnection.subscribe((state) => {
    if (state === "synced") replication.refreshAll()
    else refreshOfflineStatus()
  })

  // Round 22, title above the editor. Unit 38C: each pane has its own title
  // field, print heading, and Web view (`buildPane`). The title field sits in
  // `#title-root` of its pane, outside `#editor-root`, so a failed mount that
  // empties `#editor-root` never removes it.

  // The window title follows the title of the document of the active pane.
  // Electron shows `document.title` as the title of its window.
  function refreshWindowTitle(): void {
    const room = currentSession?.room
    const title = room ? titleOfRoom(room) : null
    document.title = windowTitleFor(title)
    // Unit 28D, D4: each pane prints its own title on paper.
    for (const pane of panes) pane.print.setTitle((pane.room ? titleOfRoom(pane.room) : null) ?? UNTITLED)
  }
  documentIndex.subscribe(refreshWindowTitle)

  // Unit 27C, W3: what the editor of each session needs from the page for
  // the document links (`links/document-links-plugin.ts`). A link opens its
  // document through the same path as a sidebar click. A link to a document
  // that is not in the list shows a message and changes nothing.
  const documentLinkHost: DocumentLinkHost = {
    listDocuments: () => documentIndex.list(),
    openId: () => currentSession?.room ?? null,
    resolve: (id) => documentIndex.resolveDocumentId(id),
    openLink: (id) => {
      const target = documentIndex.resolveDocumentId(id)
      if (target === null) appAlert.show(MISSING_DOCUMENT_MESSAGE)
      else void openAndFocus(target)
    },
    subscribe: (listener) => documentIndex.subscribe(listener),
  }

  // Unit 28A, O3: what the editor of each session needs for the tags.
  // `showTagDocuments` is a function declaration below, so the call works
  // before its line.
  const tagHost = {
    tags: () => tagIndex.tags(),
    showTag: (key: string) => showTagDocuments(key),
  }

  // Unit 27C: the open document gives its links to the backlink index after
  // each change, at most once every `OPEN_LINKS_DEBOUNCE_MS`. WHY a wait: a
  // read walks the whole document, and a key press must not pay for it.
  const OPEN_LINKS_DEBOUNCE_MS = 300
  let openLinksTimer: ReturnType<typeof setTimeout> | null = null
  function readOpenDocumentLinks(): void {
    if (openLinksTimer !== null) clearTimeout(openLinksTimer)
    openLinksTimer = null
    // Unit 38C: every pane gives its links. WHY not the active pane only: the
    // replication queue skips an open room, so nothing else would read the
    // document of a pane that is not active.
    for (const pane of panes) {
      const session = pane.session
      // Unit 35B: a row of the Opened section is in no list of links or tags.
      if (!session || isLocalOnlyRoom(session.room)) continue
      // Unit 28A, O3: one read of the open document gives its links and its
      // tags.
      const content = session.linkContent()
      backlinks.setSource(session.room, documentBacklinksOf(content))
      tagIndex.setSource(session.room, documentTagsOf(content))
    }
  }
  function scheduleOpenDocumentLinks(): void {
    if (openLinksTimer !== null) clearTimeout(openLinksTimer)
    openLinksTimer = setTimeout(readOpenDocumentLinks, OPEN_LINKS_DEBOUNCE_MS)
  }

  // Unit 27C: the "Linked from" panel, below the document text, inside the
  // document column. Unit 38C: one for each pane (`buildPane`).
  let backlinksPanelTimer: ReturnType<typeof setTimeout> | null = null
  function refreshPaneBacklinks(pane: Pane): void {
    const openRoom = pane.session?.room ?? null
    if (openRoom === null) {
      pane.backlinksPanel.update([])
      return
    }
    pane.backlinksPanel.update(
      linkedFromRows({
        openId: openRoom,
        sources: backlinks.sourcesLinkingTo(documentIndex.documentAliases(openRoom)),
        documents: documentIndex.list(),
      }),
    )
  }
  function refreshBacklinksPanel(): void {
    backlinksPanelTimer = null
    for (const pane of panes) refreshPaneBacklinks(pane)
  }
  // One repaint for a burst of changes, for example a replication pass.
  function scheduleBacklinksPanel(): void {
    if (backlinksPanelTimer === null) backlinksPanelTimer = setTimeout(refreshBacklinksPanel, 0)
  }
  backlinks.subscribe(scheduleBacklinksPanel)
  documentIndex.subscribe(scheduleBacklinksPanel)

  // Every change to the mounted session runs through this one queue, one
  // task at a time. WHY (round 18 audit race): the old design let two
  // overlapping switches both run `openDocumentSession` at once, so for a
  // moment two sessions were both mounted in `#editor-root`. Now a
  // new switch waits until the previous mount or teardown ends, and a
  // switch that a newer switch replaced before it started does not run.
  // Code inside a queued task calls `mountDocument` directly, never
  // `openDocument`, because a task that waits for a task queued behind
  // itself never finishes.
  const switchQueue = createSwitchQueue()

  // Unit 38C: the text of a session goes to its files (the sync folder, and
  // the file of a linked or opened document) through `writeText`. The active
  // pane writes through `openDocumentChanged`, as before. A pane that is not
  // active has no such slot in the two writers, so it uses this.
  function writeSessionFiles(session: DocumentSession): void {
    const text = session.exportMarkdown()
    if (text === null) return
    if (!isLocalOnlyRoom(session.room)) folderWriter?.writeText(session.room, text)
    const link = openedState?.linkOfRoom(session.room) ?? null
    if (link !== null) openedWriter?.writeText(link, text)
  }
  function cancelBackgroundWrite(pane: Pane): boolean {
    if (pane.backgroundWrite === null) return false
    clearTimeout(pane.backgroundWrite)
    pane.backgroundWrite = null
    return true
  }
  // An edit in a pane. The active pane marks its document dirty, and the
  // writer reads it after 2 s. Another pane waits the same time, then writes
  // its own room. WHY nothing when the active pane shows the same room: both
  // panes edit one Y.Doc, so the active pane already sees the change.
  function noteContentChange(pane: Pane, room: string): void {
    if (isActivePane(pane)) {
      markFilesDirty(room)
      return
    }
    if (activePane()?.session?.room === room) return
    if (!folderWriter && !openedWriter) return
    cancelBackgroundWrite(pane)
    pane.backgroundWrite = setTimeout(() => {
      pane.backgroundWrite = null
      if (pane.session) writeSessionFiles(pane.session)
    }, BACKGROUND_WRITE_MS)
  }
  function markFilesDirty(room: string): void {
    if (!isLocalOnlyRoom(room)) folderWriter?.openDocumentChanged()
    // Unit 35B: only a room with a file on this Mac writes to it.
    if (openedState !== null && openedState.linkOfRoom(room) !== null) openedWriter?.openDocumentChanged()
  }
  // The last typing of a session reaches its file before the editor goes
  // (Unit 34C-1 and 35B). The active pane flushes through the writers. A
  // pane that is not active writes at once when a write waited.
  async function flushSessionFiles(pane: Pane, session: DocumentSession): Promise<void> {
    const waited = cancelBackgroundWrite(pane)
    if (!isActivePane(pane)) {
      if (waited) writeSessionFiles(session)
      return
    }
    await folderWriter?.flushOpenDocument(false, () => (isLocalOnlyRoom(session.room) ? null : { id: session.room, text: session.exportMarkdown() }))
    await openedWriter?.flushOpenDocument(() => {
      const link = openedState?.linkOfRoom(session.room) ?? null
      return link === null ? null : { id: link, text: session.exportMarkdown() }
    })
  }
  // A pane gives a room back. The room goes to the replication queue only when
  // no other pane shows it.
  function releasePaneRoom(pane: Pane, room: string): void {
    openRooms.release(pane.id, room)
    if (openRooms.has(room)) return
    // Unit 24C: the closed document goes back to the queue, so its
    // search text and its offline copy follow the last edits.
    if (!isLocalOnlyRoom(room)) replication.enqueue(room)
    // Unit 34H: an edit made while the hub was away is in the local
    // copy only. Before, it reached the hub only at the next open.
    if (indexConnection.getState() !== "synced") unsentRooms.mark(room)
  }
  // The sidebar marks the row of the active pane.
  function syncSidebarSelection(pane: Pane): void {
    const openedRowId = pane.room === null ? null : openedIdOfRoom(pane.room)
    sidebar.setCurrentOpened(openedRowId)
    sidebar.setCurrent(openedRowId === null ? pane.room : null)
  }
  // Unit 38C: the page keeps these for one device: the layout, the sizes, and
  // the document and the view mode of each pane.
  function saveSplitState(): void {
    const state: SplitState = {
      layout: splitLayout,
      col: splitSizes.col,
      row: splitSizes.row,
      panes: panes.map((pane) => ({ room: pane.room, mode: pane.viewMode.get() })),
      active: activeIndex,
    }
    writeSplitState(state)
  }
  // Another pane that shows the same room, for the hand-off of the pending
  // `updatedAt` stamp when a pane closes.
  function otherPaneOfRoom(pane: Pane, room: string): Pane | null {
    return panes.find((other) => other !== pane && other.session?.room === room) ?? null
  }

  // Mounts one document into one pane. Only a queued task calls this.
  async function mountDocument(pane: Pane, id: string, pushHistory: boolean, initialContent?: InitialContent): Promise<void> {
    // A pane that left the layout while this task waited gets no document.
    if (!panes.includes(pane)) return
    const previous = pane.session
    openRooms.claim(pane.id, id)
    pane.room = id
    pane.view.setEmpty(false)
    if (isActivePane(pane)) {
      // An open theme picker belongs to the document that is closing. Closing
      // it shows that document's committed theme until the next one paints.
      themePicker.close()
      // Unit 26A: the hub controls and the theme in Settings belong to the
      // document that is closing.
      hubSection.attach(null)
      themeSection.bind(null)
    }
    // Saves a title that is not saved yet to the old document, while its
    // session can still derive a title. Then the field keeps the old text
    // and takes no edit until the next document is bound, so an edit
    // during the switch cannot reach the wrong document.
    pane.titleField.beginSwitch()
    pane.session = null
    syncCurrentSession()
    try {
      if (previous) {
        await flushSessionFiles(pane, previous)
        await previous.destroy()
        if (previous.room !== id) releasePaneRoom(pane, previous.room)
      }
      // Unit 24C, S1: a replication job for this room ends before the
      // session opens its own provider.
      await replication.yieldRoom(id)
      // Unit 35B: the first time that a row of the Opened section opens, its
      // room is empty, and the text comes from the file. A room that holds
      // text never gets the file text, so no edit is lost.
      const openedId = openedBridge ? openedIdOfRoom(id) : null
      let seededFromFile = false
      const seedWhenEmpty =
        openedBridge && openedId !== null
          ? async () => {
              const fetched = readFetchResult(await openedBridge.fetch(openedId))
              if (!fetched.ok) return null
              const { theme, body, frontmatterExtras } = parseImportedMarkdown(fetched.text)
              seededFromFile = true
              return { markdown: body, theme, frontmatterExtras }
            }
          : undefined
      const session = await openDocumentSession({
        room: id,
        toolbarRoot: pane.view.toolbarRoot,
        editorRoot: pane.view.editorRoot,
        documentIndex,
        outlinePanel: pane.outlineGate,
        viewMode: pane.viewMode,
        sourceRoot: pane.view.sourceRoot,
        themeDisplay: pane.themeGate,
        themePicker,
        toolbarPrefs,
        themeChoice,
        lineNumbers,
        leftMargin,
        initialContent,
        ...(seedWhenEmpty ? { seedWhenEmpty } : {}),
        onImportFile: importMarkdownFile,
        onNotice: (message) => appAlert.show(message),
        openConnectionSettings: () => settingsDialog.open(HUB_SECTION_ID),
        mirroredClients: [filesIndex.syncClient],
        documentLinks: documentLinkHost,
        splitLayout: pane.layoutButton.element,
        statusPath: statusPathSourceFor(id),
        // WHY a pool: two panes of one room share one client and one `Y.Doc`,
        // so their edits are the same text, not two texts to merge.
        acquireClient: (room) => roomPool.acquire(room),
        // The pending `updatedAt` stamp of a closing pane goes to a pane that
        // still shows the room, so the stamp is never lost.
        handOffBodyChange: () => otherPaneOfRoom(pane, id)?.session?.noteBodyChanged(),
        onContentChange: () => {
          // Unit 37A: the Web view shows the new text after 300 ms.
          pane.webView.notifyChange()
          scheduleOpenDocumentLinks()
          noteContentChange(pane, id)
        },
        tags: tagHost,
      })
      pane.session = session
      syncCurrentSession()
      pane.webView.refresh()
      // Unit 35B: the text that the file gave is the text that the file holds
      // now (after the conversion to the document and back). Telling the main
      // process makes sure that an unedited row never rewrites the file.
      if (seededFromFile && openedBridge && openedId !== null) {
        const exported = session.exportMarkdown()
        if (exported !== null) void openedBridge.noteExport(openedId, exported)
      }
      // Unit 34C-1: the file of the new open document, and the documents
      // that waited for an editor to convert them.
      if (isActivePane(pane)) void folderWriter?.flushOpenDocument(true)
      else writeSessionFiles(session)
      for (const waiting of folderUnconverted) replication.enqueue(waiting)
      folderUnconverted.clear()
      if (isActivePane(pane)) {
        hubSection.attach(session.connectionSettings)
        themeSection.bind(session.themeState)
        settingsDialog.keepFocusInside()
      }
    } catch (error) {
      // WHY: a teardown or a mount that failed half-way can leave an
      // editor or a toolbar behind. These roots hold only session-owned
      // elements, so emptying them keeps the rule "one session in
      // `#editor-root` at a time" true for the next switch.
      showEmptyPane(pane)
      throw error
    }
    appAlert.clear()
    // Unit 35B: a row of the Opened section is the current row of its own
    // section, and its title is the file name, read only.
    const openedRowId = openedIdOfRoom(id)
    if (openedRowId === null) pane.titleField.setDocument(id)
    else pane.titleField.setFixedTitle(openedState?.entry(openedRowId)?.name ?? "")
    if (isActivePane(pane)) syncSidebarSelection(pane)
    refreshWindowTitle()
    // Unit 27C: the links of the open document, and the panel of the
    // documents that link to it.
    readOpenDocumentLinks()
    scheduleBacklinksPanel()
    saveSplitState()
    if (pushHistory && isActivePane(pane)) history.pushState(null, "", urlWithRoom(id))
  }

  // The pane shows the hint "Pick a document" and holds no editor. Both
  // roots hold only session-owned elements, except the bar of the empty pane.
  function showEmptyPane(pane: Pane): void {
    pane.view.editorRoot.replaceChildren()
    pane.view.sourceRoot.replaceChildren()
    pane.view.toolbarRoot.replaceChildren(pane.view.emptyBar)
    pane.view.emptyBar.replaceChildren(pane.layoutButton.element)
    openRooms.releaseAll(pane.id)
    pane.room = null
    pane.session = null
    pane.view.setEmpty(true)
    pane.titleField.setDocument(null)
    syncCurrentSession()
    pane.backlinksPanel.update([])
    pane.webView.refresh()
  }

  // Closes the document of a pane and keeps the pane. Only a queued task calls
  // this. The pane keeps its view mode.
  async function emptyPaneDocument(pane: Pane): Promise<void> {
    const previous = pane.session
    const room = pane.room
    pane.titleField.beginSwitch()
    pane.session = null
    syncCurrentSession()
    if (previous) {
      await flushSessionFiles(pane, previous)
      await previous.destroy()
    }
    showEmptyPane(pane)
    for (const held of new Set([previous?.room, room])) if (held) releasePaneRoom(pane, held)
    if (isActivePane(pane)) {
      themePicker.close()
      hubSection.attach(null)
      themeSection.bind(null)
      syncSidebarSelection(pane)
    }
    refreshWindowTitle()
    scheduleBacklinksPanel()
    saveSplitState()
  }

  // The one entry point for a document switch from outside the queue.
  // It never rejects: a failure shows in the alert instead. WHY never
  // reject: every caller (a sidebar click, the Back button, an import, the
  // first page load) has no better place to show a failure than the alert.
  // Unit 38C: the document opens in `target`, the active pane by default.
  async function openDocument(id: string, pushHistory: boolean, initialContent?: InitialContent, target: Pane | null = activePane()): Promise<void> {
    try {
      if (!target) throw new Error("No pane is ready.")
      const pane = target
      // WHY an import switch is not skippable: the imported text exists
      // only in `initialContent`. A skipped import switch loses that text
      // for good, while a skipped plain switch loses nothing. WHY the lane:
      // a switch only skips for a newer switch of the same pane.
      await switchQueue.runSwitch(() => mountDocument(pane, id, pushHistory, initialContent), initialContent === undefined, String(pane.id))
    } catch (error) {
      appAlert.show(`The document did not open. ${describeError(error)}`)
      console.error(`[x-editor] failed to open document "${id}": ${describeError(error)}`)
    }
  }

  // Section 2.2 of the brief: import always creates a new document instead
  // of overwriting the open one, because overwriting a synced document
  // destroys every other machine's copy with no undo.
  async function importMarkdownFile(seed: ImportedDocumentSeed): Promise<void> {
    const id = documentIndex.createDocument(seed.title)
    await openDocument(id, true, {
      markdown: seed.markdown,
      theme: seed.theme,
      frontmatterExtras: seed.frontmatterExtras,
    })
  }

  // Unit 35B: opens a row of the Opened section. It never rejects.
  // WHY no history entry: the room has no address of its own, so the URL of
  // the document before stays valid for a reload.
  async function openOpenedRow(entryId: string): Promise<void> {
    filesWorkspace.close()
    if (currentSession?.room === openedRoomName(entryId)) return
    await openDocument(openedRoomName(entryId), false)
  }

  // Unit 28D, D3 and Unit 35B: one Markdown file that the desktop app opened
  // (Finder, Open With, the Dock icon, a second start with a path, File >
  // Open). The main process listed it in the Opened section on this Mac
  // (Q-A 14.7). The same file never makes a second entry. Never rejects: a
  // failure shows in the alert.
  async function openHostFile(message: HostOpenFileMessage): Promise<void> {
    if (!message.ok) {
      appAlert.show(message.message)
      return
    }
    try {
      await openedState?.refresh()
      if (message.kind === "linked") {
        if (documentIndex.documents.has(message.id)) {
          await openAndFocus(message.id)
        } else {
          // The document is gone, so the link ends. The next open of the
          // file makes a new row.
          await openedBridge?.remove(message.id)
          await openedState?.refresh()
          appAlert.show(`The document of "${message.name}" is not in x-editor any more, so x-editor ended the link. Open the file again.`)
        }
        return
      }
      await openOpenedRow(message.id)
      currentSession?.focusEditor()
    } catch (error) {
      appAlert.show(`x-editor did not open "${message.name}". ${describeError(error)}`)
      console.error(`[x-editor] failed to open a file that the system gave: ${describeError(error)}`)
    }
  }

  // Unit 35B: Close in the row menu. The file stays on disk. The last typing
  // reaches the file first. A change that the file did not take (the file
  // changed outside, or a write waits) stops the close, so no text is lost.
  // Never rejects: a failure shows in the alert.
  async function closeOpenedRow(entryId: string): Promise<void> {
    if (!openedBridge || !openedState || !openedWriter) return
    const room = openedRoomName(entryId)
    const name = openedState.entry(entryId)?.name ?? "the file"
    try {
      let keepRoom = false
      // Unit 38C: the row can show in any pane.
      const live = sessionOfRoom(room)
      if (live) {
        live.flushSource()
        const text = live.exportMarkdown()
        if (text !== null) {
          const answer = readWriteResult(await openedBridge.write(entryId, text))
          if (answer === "skipped" || answer === "waiting") {
            appAlert.show(`x-editor did not close "${name}", because the last change is not in the file yet. Try again in a moment.`)
            return
          }
          // A failed write keeps the local text, so a later fix loses nothing.
          keepRoom = answer === "failed"
        }
      }
      if ((await openedBridge.remove(entryId)) !== true) {
        appAlert.show(`x-editor did not close "${name}".`)
        return
      }
      await openedState.refresh()
      await switchQueue.run(() => leaveRoomInPanes(room))
      if (!keepRoom) await clearLocalRoomData(room)
    } catch (error) {
      appAlert.show(`x-editor did not close "${name}". ${describeError(error)}`)
      console.error(`[x-editor] opened files: failed to close "${entryId}": ${describeError(error)}`)
    }
  }

  // Unit 35B: Show in Finder for a row of the Opened section.
  async function revealOpenedRow(entryId: string): Promise<void> {
    if (!openedBridge) return
    try {
      const answer = readOpenedRevealAnswer(await openedBridge.reveal(entryId))
      if (!answer.ok) appAlert.show(answer.message)
    } catch (error) {
      appAlert.show(`The folder did not open. ${describeError(error)}`)
    }
  }

  // Unit 35B: the Yjs state and the Export Markdown text of the local room of
  // a row. The open row gives its live editor. A closed row gives its local
  // copy, read in a short client. A row that never opened has an empty room,
  // so its text comes from the file, as the first open does.
  async function readOpenedRoom(entryId: string, converter: FolderConverter): Promise<RoomCopy | null> {
    const room = openedRoomName(entryId)
    const live = sessionOfRoom(room)
    if (live) {
      const text = live.exportMarkdown()
      return text === null ? null : { state: live.encodeState(), text }
    }
    const result: { copy: RoomCopy | null } = { copy: null }
    await switchQueue.run(async () => {
      const client = createSyncClient({ room })
      try {
        await client.whenIndexedDbSynced
        if (converter.markdownOf(client.doc).trim().length === 0 && openedBridge) {
          const fetched = readFetchResult(await openedBridge.fetch(entryId))
          if (!fetched.ok) return
          converter.applyMarkdown(client.doc, fetched.text)
        }
        result.copy = { state: encodeStateAsUpdate(client.doc), text: converter.markdownOf(client.doc) }
      } finally {
        await client.destroy().catch((error: unknown) => {
          console.error(`[x-editor] opened files: the local copy of "${room}" did not close: ${describeError(error)}`)
        })
      }
    })
    return result.copy
  }

  // Unit 35B: the drag of a row into a group or into Ungrouped (Q-A 14.7).
  // `opened/opened-convert.ts` holds the order of the steps and why. Never
  // rejects: a failure shows in the alert, and the row stays.
  async function convertOpenedRow(entryId: string, target: ConvertTarget): Promise<void> {
    if (!openedBridge || !openedState || !openedWriter) return
    const bridge = openedBridge
    const state = openedState
    const writer = openedWriter
    try {
      const converter = await folderConverter()
      const result = await convertOpenedEntry(entryId, target, {
        nameOf: (id) => {
          const entry = state.entry(id)
          return entry && entry.kind === "opened" ? entry.name : null
        },
        hasGroup: (groupId) => documentIndex.listGroups().some((group) => group.id === groupId),
        newId: () => crypto.randomUUID(),
        flushOpen: async (id) => {
          const live = sessionOfRoom(openedRoomName(id))
          if (!live) return
          live.flushSource()
          if (live === currentSession) {
            await writer.flushOpenDocument()
            return
          }
          // Unit 38C: a pane that is not active has no slot in the writer.
          const text = live.exportMarkdown()
          if (text !== null) writer.writeText(id, text)
        },
        readRoom: (id) => readOpenedRoom(id, converter),
        seedRoom: (documentId, bytes) => seedRoomWithResend(documentId, bytes),
        moveLink: async (id, documentId, text) => (await bridge.convert(id, documentId, text)) === true,
        discardRoom: (documentId) => clearLocalRoomData(documentId),
        addToIndex: (documentId, title, groupId) => {
          documentIndex.createDocument(title, { id: documentId })
          if (groupId !== null) documentIndex.setDocumentGroup(documentId, groupId)
        },
        openDocument: async (documentId) => {
          filesWorkspace.close()
          await openDocument(documentId, true)
          if (currentSession?.room !== documentId) throw new Error("The new document did not open.")
          // The text between the flush and the read reaches the file too.
          writer.openDocumentChanged()
        },
        clearOldRoom: async (id) => {
          try {
            // Unit 38C: a pane that still shows the old room lets it go first.
            await switchQueue.run(() => leaveRoomInPanes(openedRoomName(id)))
            await clearLocalRoomData(openedRoomName(id))
          } catch (error) {
            console.error(`[x-editor] opened files: failed to clear the local copy of "${id}": ${describeError(error)}`)
          }
        },
        titleOfFile: deriveImportTitle,
        log: (message) => console.error(message),
      })
      await state.refresh()
      if (!result.ok) appAlert.show(result.message)
    } catch (error) {
      appAlert.show(`x-editor did not move the file to the group. ${describeError(error)}`)
      console.error(`[x-editor] opened files: failed to move a row: ${describeError(error)}`)
    }
  }

  // Switches away from `removedId` to the newest other document, or to a
  // new empty one when no other document exists. Only a queued task calls
  // this, and only while `removedId` is the mounted document.
  // Unit 24B: `nextDocumentIdAfter` holds the rule, so a unit test covers it.
  // Unit 27D: the entry of the removed document, while the index still has
  // it, gives its group to the rule.
  async function mountNextDocumentAfter(removedId: string): Promise<void> {
    // Unit 38C: the active pane gets the next document.
    const pane = activePane()
    if (!pane) return
    const nextId = nextDocumentIdAfter(removedId, documentIndex.list(), documentIndex.snapshotDocument(removedId)) ?? documentIndex.createDocument()
    await mountDocument(pane, nextId, true)
  }

  // Unit 38C: a document that leaves must leave every pane. The active pane
  // takes the next document. Another pane shows the hint "Pick a document".
  // Only a queued task calls this.
  async function leaveRoomInPanes(room: string): Promise<void> {
    for (const pane of [...panes]) {
      if (pane.room !== room) continue
      if (isActivePane(pane)) await mountNextDocumentAfter(room)
      else await emptyPaneDocument(pane)
    }
  }

  // Unit 25A: the hub deletes of this machine, kept in `localStorage` until
  // the hub takes them (`workspace/hub-delete-queue.ts`).
  const hubDeletes = createHubDeleteQueue({
    storage: pageStorage(),
    send: (entry) => deleteRoomOnHub(documentIndex.syncClient.getHubUrl(), entry.room, entry.body),
    hasDocument: (id) => documentIndex.documents.has(id),
    canSend: () => indexConnection.getState() === "synced",
    onKept: (entry) => {
      // The room holds a change from another machine after this delete, so
      // the document comes back to the list under its old id.
      if (!documentIndex.documents.has(entry.room)) documentIndex.restoreDocument(summaryOfQueuedDelete(entry), entry.room)
      appAlert.show(`"${entry.body.title}" is back in the list, because another machine changed it after your delete.`)
    },
  })
  indexConnection.subscribe((state) => {
    if (state === "synced") void hubDeletes.flush()
  })
  setInterval(() => void hubDeletes.flush(), HUB_DELETE_RETRY_MS)

  // Round 22: one undo toast for the whole page. When the toast closes
  // with the focus inside it, the focus goes back to the open document.
  // Unit 26B: in the Files view, the focus goes back to the view.
  const undoToast = createUndoToast(() => focusOpenView())
  document.body.appendChild(undoToast.element)
  // The ids of the deletes that the keyboard started. Their toast takes the
  // focus, because the focused row leaves the list.
  const keyboardDeletes = new Set<string>()

  // Unit 34B: a group delete sends each document of the group to the Trash
  // (`documents/group-delete.ts`). The toast of each single delete would
  // replace the one before it, so this flag keeps them off, and one toast
  // shows at the end.
  let groupDeleteRunning = false

  // Round 22: a delete runs at once and shows a toast with Undo.
  // `workspace/delete-undo.ts` holds the order of the steps and why.
  const deleteUndo = createDeleteUndo({
    snapshot: (id) => documentIndex.snapshotDocument(id),
    openRoom: () => currentSession?.room ?? null,
    encodeOpenState: () => currentSession?.encodeState() ?? new Uint8Array(),
    // Unit 38C: a document that shows in a pane that is not active gives its
    // live state, so no second client opens on its room.
    captureState: async (id) => sessionOfRoom(id)?.encodeState() ?? captureRoomState(id),
    switchAway: (id) => mountNextDocumentAfter(id),
    removeEntry: (id) => documentIndex.deleteDocument(id),
    // Unit 25A: the hub delete goes through the persisted queue, so an
    // unreachable hub never blocks the local removal, and the delete still
    // reaches the hub trash when the hub is back.
    // Unit 24B: the index fields go with the delete, so the hub trash can
    // show the title.
    // With no hub address, no hub ever had the room, so nothing is queued.
    queueHubDelete: (id, snapshot, state) => {
      if (documentIndex.syncClient.getHubUrl() !== null) hubDeletes.add(id, roomDeleteMetadata(snapshot), state)
    },
    releaseHubDelete: (id) => {
      hubDeletes.release(id)
      void hubDeletes.flush()
    },
    discardHubDelete: (id, copiedTo) => {
      hubDeletes.discard(id, copiedTo)
      void hubDeletes.flush()
    },
    newId: () => crypto.randomUUID(),
    // Unit 25A: the queue asks the hub again once the restored copy reached
    // it, for the drop of the old room after an undo.
    seedState: (id, state) => seedRoomWithResend(id, state, () => void hubDeletes.flush()),
    restoreEntry: (snapshot, id) => {
      documentIndex.restoreDocument(snapshot, id)
    },
    runExclusive: (task) => switchQueue.run(task),
    onDeleted: (snapshot) => {
      // Unit 26B: this toast replaces the toast of a file Remove.
      filesWorkspace.forgetRemove()
      // Unit 34B: a group delete shows one toast at its end.
      if (groupDeleteRunning) return
      undoToast.show({
        message: `Deleted ${snapshot.title}`,
        actionLabel: "Undo",
        onAction: () => void undoDelete(),
        onExpire: () => deleteUndo.discard(),
        focusAction: keyboardDeletes.delete(snapshot.id),
      })
    },
  })

  // Never rejects, for the same reason as `openDocument`: a failure shows
  // in the alert.
  async function deleteDocument(id: string, byKeyboard = false): Promise<void> {
    try {
      if (byKeyboard) keyboardDeletes.add(id)
      await deleteUndo.deleteDocument(id)
    } catch (error) {
      appAlert.show(`The document delete failed. ${describeError(error)}`)
      console.error(`[x-editor] failed to delete document "${id}": ${describeError(error)}`)
    } finally {
      keyboardDeletes.delete(id)
    }
  }

  // Never rejects: a failure shows in the alert.
  async function undoDelete(): Promise<void> {
    try {
      const restored = await deleteUndo.undo()
      if (!restored) return
      if (restored.wasOpen) await openAndFocus(restored.id)
      else sidebar.focusDocument(restored.id)
    } catch (error) {
      appAlert.show(`The undo of the delete failed. ${describeError(error)}`)
      console.error(`[x-editor] failed to undo a document delete: ${describeError(error)}`)
    }
  }

  // Round 18, part 2.5: a deleted document used to keep its IndexedDB
  // database in this browser forever. This runs for every id that leaves
  // the index, from a local delete (`deleteDocument` above) or from
  // another machine through the `__index` sync. It never rejects.
  async function removeLocalCopy(id: string): Promise<void> {
    try {
      // A remote delete of the open document: switch away first, the same
      // way a local delete does. The teardown closes this room's IndexedDB
      // connection, which an IndexedDB delete must wait for.
      await switchQueue.run(() => leaveRoomInPanes(id))
    } catch (error) {
      appAlert.show(`A document was deleted, and the next document did not open. ${describeError(error)}`)
      console.error(`[x-editor] failed to switch away from deleted document "${id}": ${describeError(error)}`)
    }

    // WHY outside the queue: a delete request waits while any other tab
    // still holds this database open. Awaited inside the queue, that wait
    // blocks every later document switch in this tab.
    try {
      await clearLocalRoomData(id)
    } catch (error) {
      // A leftover local copy costs disk space only. It never shows up
      // again, because the document left the index, so a log line is
      // enough here.
      console.error(`[x-editor] failed to clear the local copy of deleted document "${id}": ${describeError(error)}`)
    }
  }

  documentIndex.onDocumentsRemoved((ids) => {
    for (const id of ids) {
      // Unit 24C, S1: the queue stops a running job for the document first,
      // so the delete of its local copy does not wait for that job.
      replication.remove(id)
      searchTexts.delete(id)
      // Unit 27C: a removed document links to nothing any more.
      backlinks.removeSource(id)
      // Unit 28A, O3: and holds no tag any more.
      tagIndex.removeSource(id)
      void removeLocalCopy(id)
      // Unit 35B: a deleted document ends its link to the file. The file
      // stays on disk.
      if (openedState?.isLinked(id) === true) void openedBridge?.remove(id)
    }
    // Unit 34C-1: the files go to the system trash (Q-A 9.6).
    folderWriter?.removed(ids)
  })

  // Unit 24B, S2: a restore from the hub trash. The hub puts the state into
  // a NEW room and answers with its name, the index fields, and the state.
  // Then, in the same order as the undo of a delete: the local copy gets
  // the state first, so the new entry never opens an empty copy, and the
  // index entry comes second. Resolves null after a restore that worked,
  // or the message of a failure for the dialog.
  async function restoreFromTrash(item: TrashListItem): Promise<string | null> {
    const result = await restoreTrashOnHub(documentIndex.syncClient.getHubUrl(), item.id)
    if (!result.ok) return result.message
    const { room, snapshot, state } = result.value
    try {
      await seedRoomWithResend(room, state)
      documentIndex.restoreDocument(snapshot, room)
    } catch (error) {
      console.error(`[x-editor] failed to add restored document "${room}": ${describeError(error)}`)
      return `The hub restored the document, but this window could not add it to the list. ${describeError(error)}`
    }
    await openAndFocus(room)
    return null
  }

  // Unit 26A: a dialog that opens above Settings gives the focus back to
  // Settings when it closes, and to the open document otherwise.
  function focusAfterDialog(): void {
    if (settingsDialog.isOpen()) settingsDialog.keepFocusInside()
    else focusOpenView()
  }

  // Unit 26B: the Files view, or the open document.
  function focusOpenView(): void {
    if (filesWorkspace.isOpen()) filesWorkspace.focus()
    else currentSession?.focusEditor()
  }

  const trashPanel = createTrashPanel({
    load: () => listTrashOnHub(documentIndex.syncClient.getHubUrl()),
    restore: (item) => restoreFromTrash(item),
    onClose: focusAfterDialog,
  })
  document.body.appendChild(trashPanel.element)

  // Unit 27B, S4: a restore of a version of the open document. The order is
  // the one that the user chose: the hub first saves the document now as a
  // version, so the restore can be undone with it. Then the body of the
  // version replaces the body of the open document as one synced edit, and
  // every machine gets it through Yjs. Nothing changes when the hub does not
  // save. Resolves null after a restore that worked, or the message of a
  // failure for the dialog.
  async function restoreVersion(room: string, version: VersionContent): Promise<string | null> {
    const session = currentSession
    if (session?.room !== room) return "Another document is open now. Nothing changed. Open the version history of this document again."
    if (!session.isSynced()) return "Nothing changed. Connect to the hub first, so the hub can save the document as a version before the restore."
    const saved = await saveVersionOnHub(documentIndex.syncClient.getHubUrl(), room)
    if (!saved.ok) return `Nothing changed, because the hub did not save the document as a version first. ${saved.message}`
    if (currentSession !== session) return "Another document opened during the restore. Nothing changed."
    try {
      session.restoreVersion(version.state)
    } catch (error) {
      console.error(`[x-editor] failed to restore a version of "${room}": ${describeError(error)}`)
      return `The restore failed, and nothing changed. ${describeError(error)}`
    }
    return null
  }

  const historyPanel = createHistoryPanel({
    document: () => {
      const room = currentSession?.room
      // Unit 35B: the hub keeps no versions of a local-only room.
      if (!room || isLocalOnlyRoom(room)) return null
      return { room, title: documentIndex.snapshotDocument(room)?.title ?? UNTITLED }
    },
    load: (room) => listVersionsOnHub(documentIndex.syncClient.getHubUrl(), room),
    read: (room, id) => readVersionOnHub(documentIndex.syncClient.getHubUrl(), room, id),
    currentText: () => currentSession?.searchText() ?? null,
    restore: (room, version) => restoreVersion(room, version),
    onClose: focusAfterDialog,
  })
  document.body.appendChild(historyPanel.element)

  const isMac = isMacPlatform(navigator.platform)

  // Unit 28A: the user chose "Confirm before a group delete". One dialog for
  // the whole page, for the delete button of a group header and for the
  // palette command "Delete group". The dialog names the group and the
  // number of documents that go to Trash (Unit 34B, Q-A 6.4). Cancel has the
  // focus first.
  const confirmDialog = createConfirmDialog()
  document.body.appendChild(confirmDialog.element)

  // Unit 38E (Q-A 34.2): the palette command "Repair escaped math". An older
  // build saved math as plain text, so the file held `\$X\$`. The command
  // counts those runs in ALL documents, then writes them as real math after
  // a click on Repair (`markdown/math-repair.ts`, `math-repair-flow.ts`).
  const mathRepairDialog = createMathRepairDialog()
  document.body.appendChild(mathRepairDialog.element)

  // Counts the runs of one document (`write` false), or repairs them (`write`
  // true). Gives the number of runs, or null for a document that is skipped.
  // - The live document of an open pane is used as it is.
  // - A closed document opens in a short sync client, as `mergeFolderEdit`
  //   does. A repair then reaches the hub, the other machines, and the iPad.
  // - WHY "refused" skips the document: the hub closes a deleted room for
  //   good. A write here would only fill the local copy of a deleted room.
  // - WHY the hub saves a version first (as `restoreVersion` does): the user
  //   decided (Q-A 34.2) that the version history keeps the old text. A
  //   document with no hub answer, or with no saved version, stays as it is.
  async function withRoomDoc(room: string, converter: FolderConverter, write: boolean): Promise<number | null> {
    const result: { count: number | null } = { count: null }
    const work = async (doc: Y.Doc, synced: boolean): Promise<number | null> => {
      const count = converter.countMath(doc)
      if (!write || count === 0) return count
      if (!synced) return null
      const saved = await saveVersionOnHub(documentIndex.syncClient.getHubUrl(), room)
      if (!saved.ok) {
        console.error(`[x-editor] repair escaped math: the hub saved no version of "${room}", so the document stays as it is. ${saved.message}`)
        return null
      }
      return converter.repairMath(doc)
    }
    // WHY in the switch queue: no document opens or closes during the work.
    await switchQueue.run(async () => {
      const live = sessionOfRoom(room)
      if (live) {
        result.count = await work(live.doc, live.isSynced())
        return
      }
      await replication.yieldRoom(room)
      const client = createSyncClient({ room })
      try {
        await client.whenIndexedDbSynced
        if (client.getHubUrl() === null) {
          result.count = await work(client.doc, false)
          return
        }
        const outcome = await waitForSyncedOrClosed(client.connectionState, FOLDER_HUB_WAIT_MS)
        if (outcome === "refused") return
        result.count = await work(client.doc, outcome === "synced")
      } finally {
        await client.destroy().catch((error: unknown) => {
          console.error(`[x-editor] repair escaped math: the sync client of "${room}" did not close: ${describeError(error)}`)
        })
      }
    })
    // The offline copy, the search text, and the sync folder file follow
    // the repaired text of a closed document.
    if (write && result.count !== null && result.count > 0 && !openRooms.has(room)) replication.enqueue(room)
    return result.count
  }

  // Never rejects: a failure shows in the alert.
  async function runMathRepair(): Promise<void> {
    if (mathRepairDialog.isOpen()) return
    let cancelled = false
    mathRepairDialog.showScanning(() => {
      cancelled = true
    })
    try {
      const converter = await folderConverter()
      const steps = {
        // A local-only room (the Opened section) is a file outside the app. The command never edits it.
        listDocuments: () => documentIndex.list().filter((summary) => !isLocalOnlyRoom(summary.id)).map((summary) => ({ id: summary.id, title: summary.title })),
        countDocument: (id: string) => withRoomDoc(id, converter, false),
        repairDocument: (id: string) => withRoomDoc(id, converter, true),
      }
      const onError = (id: string, error: unknown): void => {
        console.error(`[x-editor] repair escaped math: the document "${id}" was skipped: ${describeError(error)}`)
      }
      const scan = await scanEscapedMath(steps, {
        isCancelled: () => cancelled,
        // WHY the guard: a scan that the user cancelled must not write into a window that a new run opened.
        onProgress: (done, total) => {
          if (!cancelled) mathRepairDialog.updateProgress(done, total)
        },
        onError,
      })
      // WHY both: a click on Cancel during the last document ends the loop with `scan.cancelled` false.
      if (scan.cancelled || cancelled) return
      if (scan.runs === 0) {
        mathRepairDialog.showNone(scan)
        return
      }
      mathRepairDialog.showFound(scan, {
        onRepair: () => {
          void (async () => {
            mathRepairDialog.showRepairing(scan.documents.length)
            try {
              const result = await repairEscapedMathDocuments(steps, scan, {
                onProgress: (done, total) => mathRepairDialog.updateProgress(done, total),
                onError,
              })
              mathRepairDialog.showDone(result)
            } catch (error) {
              mathRepairDialog.close()
              appAlert.show(`Repair escaped math failed: ${describeError(error)}`)
            }
          })()
        },
        onCancel: () => undefined,
      })
    } catch (error) {
      mathRepairDialog.close()
      appAlert.show(`Repair escaped math failed: ${describeError(error)}`)
    }
  }

  // Never rejects: a failure shows in the alert.
  async function runGroupDelete(group: { id: string; name: string }, from: { index: number; opener: HTMLElement } | null): Promise<void> {
    groupDeleteRunning = true
    let result: { deleted: number; failed: number } | null = null
    try {
      result = await deleteGroupWithDocuments(
        {
          list: () => documentIndex.list(),
          openRoom: () => currentSession?.room ?? null,
          deleteDocument: (id) => deleteDocument(id),
          discardUndo: () => deleteUndo.discard(),
          deleteGroup: (groupId) => documentIndex.deleteGroup(groupId),
        },
        group.id,
      )
    } catch (error) {
      appAlert.show(`The group delete failed. ${describeError(error)}`)
      console.error(`[x-editor] failed to delete group "${group.id}": ${describeError(error)}`)
    } finally {
      groupDeleteRunning = false
    }
    if (result !== null && result.deleted > 0) {
      undoToast.show({
        message: groupDeletedNotice(group.name, result.deleted),
        actionLabel: "Open Trash",
        onAction: () => trashPanel.open(),
        onExpire: () => undefined,
      })
    }
    if (result !== null && result.failed > 0) {
      appAlert.show(`${result.failed} ${result.failed === 1 ? "document stayed" : "documents stayed"} in the list, in Ungrouped, because the delete failed.`)
    }
    if (from) sidebar.focusAfterGroupDelete(from.index)
    else focusAfterDialog()
  }

  // `from` is the header button that started the delete, with the place of
  // the group, or null for the palette.
  function confirmGroupDelete(groupId: string, from: { index: number; opener: HTMLElement } | null): void {
    const group = documentIndex.listGroups().find((candidate) => candidate.id === groupId)
    if (!group) return
    const count = documentIndex.list().filter((summary) => summary.groupId === groupId).length
    confirmDialog.open({
      title: groupDeleteTitle(group.name, count),
      message: groupDeleteMessage(group.name, count),
      confirmLabel: "Delete group",
      onConfirm: () => {
        void runGroupDelete({ id: group.id, name: group.name }, from)
      },
      onClose: (confirmed) => {
        // After a confirm, `runGroupDelete` moves the focus when it ends.
        if (confirmed) return
        if (from && from.opener.isConnected) from.opener.focus()
        else focusAfterDialog()
      },
    })
  }

  const sidebar = createSidebar({
    root: sidebarRoot,
    documentIndex,
    // Unit 26B: a document row leaves the Files view.
    onOpen: (id) => {
      const wasFiles = filesWorkspace.isOpen()
      filesWorkspace.close()
      if (wasFiles && currentSession?.room === id) currentSession.focusEditor()
      else void openDocument(id, true)
    },
    onOpenFiles: () => filesWorkspace.open(),
    onDelete: (id, request) => void deleteDocument(id, request.byKeyboard),
    onOpenTrash: () => trashPanel.open(),
    onOpenSettings: () => settingsDialog.open(),
    settingsShortcutText: formatShortcut(OPEN_SETTINGS_SHORTCUT, isMac),
    // Unit 27A: the visible way to the palette, for a touch screen with no
    // keyboard (the iPad web app).
    onOpenPalette: () => openPalette(false),
    paletteShortcutText: formatShortcut(QUICK_OPEN_SHORTCUT, isMac),
    // Unit 27D, W2: the picker of the places, with the focus back on the
    // "..." button of the row when it closes (Unit 34B).
    onMoveDocument: (id) => openMovePicker(id, () => sidebar.focusRowAction(id, "menu")),
    // Unit 38F (Q-A 34.4 c): "Open in split view" of the row menu.
    onOpenInSplit: (id) => void openInSplitView(id),
    // Unit 28A: the delete of a group asks first.
    onDeleteGroup: (group, opener) => confirmGroupDelete(group.id, { index: group.index, opener }),
    // Unit 34C-1: Show in Finder, in the desktop app only.
    ...(folderBridge ? { reveal: { label: revealLabelFor(isMac ? "darwin" : "linux"), run: (target) => void revealInFolder(target) } } : {}),
    // Unit 35B: the Opened section, in the desktop app only (Q-A 14.7).
    ...(openedState
      ? {
          opened: {
            rows: () => openedState.rows(),
            subscribe: (listener: () => void) => openedState.subscribe(listener),
            onOpen: (id: string) => void openOpenedRow(id),
            onClose: (id: string) => void closeOpenedRow(id),
            onReveal: (id: string) => void revealOpenedRow(id),
            revealLabel: revealLabelFor(isMac ? "darwin" : "linux"),
            onDrop: (id: string, target: ConvertTarget) => void convertOpenedRow(id, target),
          },
        }
      : {}),
  })
  // Unit 24C, S1: below the document list, above the outline.
  sidebarRoot.appendChild(offlineStatus.element)

  // Unit 26B: the Files table, in place of the document when it shows.
  const filesWorkspace = createFilesWorkspace({
    root: filesRoot,
    mainRoot,
    filesIndex,
    bridge: getHostFilesBridge(),
    undoToast,
    beforeToast: () => deleteUndo.discard(),
    insertIntoDocument: (insertion) => currentSession?.insertFile(insertion) ?? false,
    showDocument: () => currentSession?.focusEditor(),
    openSettings: () => settingsDialog.open(FILE_STORAGE_SECTION_ID),
    onViewChange: (active) => sidebar.setFilesView(active),
    onCountChange: (count) => sidebar.setFilesCount(count),
  })

  // Section 2.3 (document outline): created once, outside any single
  // document session, and appended right after the sidebar's own
  // element, inside the same `#sidebar-root` (both share the literal
  // `.x-sidebar` root `sidebar.ts` builds, since `createSidebar` adds
  // its header and list directly onto the `root` element it is given,
  // which is `sidebarRoot` itself, not a child of it). `document-session.ts`
  // attaches and detaches this panel to the current session's `ctx` on
  // every document switch; the panel's own DOM element never moves.
  const outlinePanel = createOutlinePanel()
  sidebarRoot.appendChild(outlinePanel.element)

  // Round 22: the resize handle sits between the sidebar and the editor
  // column, outside `#sidebar-root`, so the scroll of the document list
  // never moves it.
  const sidebarResizer = createSidebarResizer(sidebarRoot)
  sidebarRoot.after(sidebarResizer.element)

  // Round 19, I1 and I2: one palette for the whole page, created once like
  // the outline panel, because quick open must keep working across a
  // document switch. Closing it puts focus back into the open editor.
  const palette = createCommandPalette({ isMac, onClose: focusAfterDialog })
  document.body.appendChild(palette.element)

  // Round 22 (Unit 22C): the theme on the page, and the theme picker with
  // its live preview. Both are created once for the whole page, like the
  // palette. Each session gives its committed theme to the display.
  const themeDisplay = createThemeDisplay(applyThemeToDocument)
  // Unit 32C: a change of the theme, a font, the font size, or the line
  // height makes CodeMirror measure its lines again, so the line numbers of a
  // code block and of the Markdown source stay on their lines.
  watchCodeMirrorMeasure()
  // Unit 30C: the Color theme, the Text font, and the Code font of this
  // machine (`x-editor.theme-choice`), in the Page setup section. It applies
  // to the page at once, before the first document opens, and wins over the
  // theme of each document. "Document theme" in a list gives the part of
  // the document theme back.
  const themeChoice = createThemeChoiceSetting()
  const themePicker = createThemePicker(themeDisplay, { machineColorsHint: () => machineColorsHint(themeChoice.get()) })
  document.body.appendChild(themePicker.element)

  // ---- Unit 38C: the split view -------------------------------------------
  // One pane holds one document, its own view mode, its own title field, Web
  // view, "Linked from" panel, and print heading. The layout (Single, 1x2,
  // 2x1, 2x2), the sizes, and the document and mode of each pane stay in
  // `localStorage` (`x-editor.split-layout`, `split/split-prefs.ts`).
  // WHY `currentSession` stays: it is the session of the ACTIVE pane, so the
  // toolbar, the palette, Export, Find, the status line, and the title act on
  // the pane that the user works in.
  const layoutMenu = createChoiceMenu({ onChange: () => refreshLayoutButtons() })
  let paneCounter = 0

  function paneOfView(view: PaneView): Pane | null {
    return panes.find((pane) => pane.view === view) ?? null
  }

  function refreshLayoutButtons(): void {
    for (const pane of panes) pane.layoutButton.refresh()
  }

  // Single layout: the one pane is as wide as `#main-root`, and its `.x-pane`
  // has no box (`display: contents`), so its own observer reports nothing.
  function applyStackedFromMain(): void {
    const stacked = sideBySideLayout(mainRoot.clientWidth) === "stacked"
    for (const pane of panes) pane.view.documentRow.classList.toggle("is-stacked", stacked)
  }

  const splitView: SplitView = createSplitView({
    mainRoot,
    host: splitRoot,
    toolbarHost: toolbarRoot,
    emptyHint: "Pick a document",
    onActivate: (view) => {
      const pane = paneOfView(view)
      if (pane) activatePane(pane)
    },
    onPick: (view) => {
      const pane = paneOfView(view)
      if (!pane) return
      activatePane(pane)
      // The palette opens the picked document in the active pane.
      openPalette(false)
    },
    onSizes: (sizes) => {
      splitSizes = sizes
      saveSplitState()
    },
    onPaneSize: (view, width) => {
      const pane = paneOfView(view)
      if (pane && displayLayout(splitLayout, window.innerWidth) !== "single") {
        pane.view.documentRow.classList.toggle("is-stacked", sideBySideLayout(width) === "stacked")
      }
    },
  })

  // Builds the parts of one pane. Only the arrays below own a pane.
  function buildPane(mode: ViewMode): Pane {
    const view = splitView.createPane()
    const id = paneCounter
    paneCounter += 1
    // Unit 28B: the view mode of the pane. The first pane keeps the old key
    // `x-editor.view-mode`, so Single behaves as before.
    const viewMode = createViewMode(view.documentRow, {
      initial: mode,
      persist: (value) => {
        if (panes[0] === pane) writeStoredViewMode(value)
        saveSplitState()
      },
    })
    const pane: Pane = {
      id,
      view,
      viewMode,
      // Unit 37A (Q-A 25.3): the Web view mode and Export HTML. The pane shows
      // its document as a web page from the same Markdown that Export
      // Markdown writes.
      webView: createWebView({
        documentRow: view.documentRow,
        viewMode,
        documentId: () => pane.session?.room ?? null,
        markdown: () => {
          pane.session?.flushSource()
          return pane.session?.exportMarkdown() ?? null
        },
        title: () => (pane.room ? titleOfRoom(pane.room) : null) ?? UNTITLED,
        onNotice: (message) => appAlert.show(message),
      }),
      // Round 22, title above the editor. It sits in `#title-root` of the
      // pane, outside `#editor-root`, so a failed mount that empties
      // `#editor-root` never removes it.
      titleField: createTitleField({
        documentIndex,
        deriveTitle: () => pane.session?.deriveTitle() ?? UNTITLED,
        enterBody: () => pane.session?.focusEditorAtStart(),
      }),
      // Unit 27C: the "Linked from" panel, below the document text.
      backlinksPanel: createBacklinksPanel({
        onOpen: (target) => {
          const openRoom = pane.session?.room
          void openAndRevealLink(target, openRoom ? documentIndex.documentAliases(openRoom) : [])
        },
      }),
      // Unit 28D, D4: "Export as PDF" of this pane.
      print: createPrintDocument({
        column: view.editorColumn,
        beforePrint: () => pane.session?.flushSource(),
        title: () => (pane.room ? titleOfRoom(pane.room) : null) ?? UNTITLED,
        onNotice: (message) => appAlert.show(message),
      }),
      layoutButton: createSplitLayoutButton({
        menu: layoutMenu,
        layout: () => splitLayout,
        setLayout: (next) => void setLayout(next),
      }),
      // WHY gates: the outline and the theme of the page follow one pane.
      themeGate: createGatedThemeDisplay(themeDisplay, () => isActivePane(pane)),
      outlineGate: createGatedOutline(outlinePanel, () => isActivePane(pane)),
      room: null,
      session: null,
      backgroundWrite: null,
    }
    view.titleRoot.appendChild(pane.titleField.element)
    view.editorRoot.after(pane.backlinksPanel.element)
    // A fresh pane holds no document. Its bar holds the layout button, so
    // the user can change the layout of an empty pane.
    view.emptyBar.replaceChildren(pane.layoutButton.element)
    view.setEmpty(true)
    return pane
  }

  // The part of a pane that must go when the pane leaves the layout. The
  // session is gone already (`emptyPaneDocument`).
  function disposePane(pane: Pane): void {
    cancelBackgroundWrite(pane)
    openRooms.releaseAll(pane.id)
    pane.webView.destroy()
    pane.titleField.destroy()
    pane.backlinksPanel.element.remove()
    pane.view.destroy()
  }

  // Puts the panes in the grid. The layout that shows can differ from the
  // saved one: a window under 900 px folds 1x2 and 2x2 to two stacked panes.
  function arrangePanes(): void {
    const shown = displayLayout(splitLayout, window.innerWidth)
    const visible = visiblePanes(splitLayout, shown, activeIndex)
    splitView.arrange({
      shown,
      panes: panes.map((pane) => pane.view),
      visible,
      active: activeIndex,
      col: splitSizes.col,
      row: splitSizes.row,
      folded: shown !== splitLayout,
    })
    refreshLayoutButtons()
    if (shown === "single") applyStackedFromMain()
  }

  // The user clicks or focuses a pane, or a command moves to it.
  function activatePane(pane: Pane): void {
    const index = panes.indexOf(pane)
    if (index < 0 || index === activeIndex) return
    const leaving = activePane()
    // WHY first: the writers read the active pane. The last typing of the pane
    // that leaves reaches its files before the active pane changes.
    if (leaving?.session) void flushSessionFiles(leaving, leaving.session)
    leaving?.outlineGate.deactivate()
    themePicker.close()
    activeIndex = index
    syncCurrentSession()
    arrangePanes()
    pane.themeGate.activate()
    pane.outlineGate.activate()
    hubSection.attach(pane.session?.connectionSettings ?? null)
    themeSection.bind(pane.session?.themeState ?? null)
    syncSidebarSelection(pane)
    refreshWindowTitle()
    // A text that waited in this pane now goes through the writers of the
    // active pane.
    if (cancelBackgroundWrite(pane) && pane.room !== null) markFilesDirty(pane.room)
    // The address names the document of the active pane (the same address a
    // reload opens). A row of the Opened section has no address.
    if (pane.room !== null && !isLocalOnlyRoom(pane.room)) history.replaceState(null, "", urlWithRoom(pane.room))
    saveSplitState()
  }

  // The layout changes. A pane that leaves closes its document, destroys its
  // editor, and gives its room client back. A new pane starts empty. The
  // active pane stays, with its editor, so the user keeps the text and the
  // caret.
  async function setLayout(next: SplitLayout): Promise<void> {
    if (next === splitLayout) return
    try {
      await switchQueue.run(async () => {
        const old = [...panes]
        const mode = activePane()?.viewMode.get() ?? "editor"
        const result = resizePanes(
          old.map((pane) => ({ room: pane.room, mode: pane.viewMode.get() })),
          activeIndex,
          paneCount(next),
          mode,
        )
        for (const index of result.dropped) {
          const dropped = old[index]
          if (dropped) await emptyPaneDocument(dropped)
        }
        const kept = result.kept.flatMap((index) => (old[index] ? [old[index]] : []))
        const fresh = result.panes.slice(kept.length).map((saved) => buildPane(saved.mode))
        panes.splice(0, panes.length, ...kept, ...fresh)
        splitLayout = next
        activeIndex = result.active
        for (const index of result.dropped) {
          const dropped = old[index]
          if (dropped) disposePane(dropped)
        }
        syncCurrentSession()
        arrangePanes()
        saveSplitState()
      })
    } catch (error) {
      appAlert.show(`The layout did not change. ${describeError(error)}`)
      console.error(`[x-editor] failed to change the layout: ${describeError(error)}`)
    }
  }

  // Unit 38F (Q-A 34.4 c): "Open in split view" of a sidebar row. In Single,
  // the layout becomes 1x2 and the file opens in the right pane. In a split
  // layout, the file opens in the next pane after the active one
  // (`openInSplitTarget`). The target pane becomes the active pane, so the
  // user can type at once. A pane that already shows the file only takes the
  // focus: a second open would build the same editor again.
  async function openInSplitView(id: string): Promise<void> {
    filesWorkspace.close()
    const shown = displayLayout(splitLayout, window.innerWidth)
    const target = openInSplitTarget(splitLayout, activeIndex, visiblePanes(splitLayout, shown, activeIndex))
    await setLayout(target.layout)
    const pane = panes[target.pane]
    if (!pane) return
    if (pane.room !== id) await openDocument(id, true, undefined, pane)
    activatePane(pane)
    pane.session?.focusEditor()
  }

  // Unit 38H (Q-A 36.2, 36.3): the format guide makes itself. When the index
  // is synced with the hub and holds no guide and no flag, the app makes the
  // document "x-editor format guide" in Ungrouped from the bundled file. It
  // shows in the sidebar on every machine and lands in the sync folder as a
  // .md. The rules are in `guide/guide-seed-logic.ts`, and the flag is in
  // the `guide` map of the index (`documents/guide-state.ts`).
  // - WHY the flag: a delete of the guide leaves no entry, and the flag keeps
  //   the guide from coming back.
  // - WHY "synced" only: an offline machine cannot see the guide of another
  //   machine, so it would make a second one.
  // - WHY a fixed Yjs client id: two machines that seed at the same moment
  //   write the same structs, so the text does not double.
  const guideMap: GuideMap = documentIndex.syncClient.doc.getMap(GUIDE_MAP_NAME)
  const GUIDE_TEXT_HASH = hashText(FORMAT_GUIDE_MARKDOWN)
  // How long a machine waits for the claims of the other machines (one hub
  // round trip on a LAN) before it updates the text.
  const GUIDE_CLAIM_SETTLE_MS = 1500
  let guideKeeperRun: Promise<void> | null = null
  let guideKeeperAgain = false

  function guideSwitch(): GuideSeedSwitch {
    let override: string | null = null
    try {
      override = localStorage.getItem(GUIDE_SEED_SWITCH_KEY)
    } catch {
      override = null
    }
    return { automated: navigator.webdriver === true, override }
  }

  // The Yjs state and the export hash of the bundled text. The client id
  // comes from the hash of the text, so the same version gives the same bytes.
  async function buildGuideState(): Promise<{ update: Uint8Array; exportHash: string }> {
    const converter = await folderConverter()
    const doc = new Doc()
    doc.clientID = guideClientId(GUIDE_TEXT_HASH)
    try {
      converter.applyMarkdown(doc, FORMAT_GUIDE_MARKDOWN)
      return { update: encodeStateAsUpdate(doc), exportHash: hashText(converter.markdownOf(doc)) }
    } finally {
      doc.destroy()
    }
  }

  // Makes the room and then the entry with the flags (one transaction). The
  // room comes first, so no row shows before its text exists locally.
  // `fresh` gives the guide a new id and keeps the fixed id as a former id, so
  // the link of the guide to itself still resolves. WHY: after a delete the
  // hub closes the old room for good (ADR 0001, Decision 9).
  async function createGuideDocument(fresh: boolean): Promise<string> {
    const built = await buildGuideState()
    const id = fresh ? crypto.randomUUID() : FORMAT_GUIDE_ID
    await seedRoomWithResend(id, built.update)
    // WHY the second look: the await above can take a while, and another
    // machine can make the guide in that time.
    const found = findFormatGuide(documentIndex.list())
    if (found !== null) {
      adoptGuide(documentIndex.syncClient.doc, guideMap)
      return found
    }
    seedGuideEntry(documentIndex.syncClient.doc, documentIndex.documents, guideMap, {
      id,
      title: FORMAT_GUIDE_TITLE,
      textHash: GUIDE_TEXT_HASH,
      exportHash: built.exportHash,
      ...(fresh ? { formerId: FORMAT_GUIDE_ID } : {}),
    })
    return id
  }

  type GuideTextOutcome = { kind: "failed" } | { kind: "left" } | { kind: "current" } | { kind: "replaced"; exportHash: string }

  // Reads the text of the guide and replaces it with the bundled text when
  // the user did not edit it (`decideGuideUpdate`). An open pane uses its live
  // document. A closed guide opens in a short sync client, as `withRoomDoc`
  // does. The hub saves the old text as a version first.
  async function updateGuideText(room: string): Promise<GuideTextOutcome> {
    const box: { outcome: GuideTextOutcome } = { outcome: { kind: "failed" } }
    const work = async (doc: Y.Doc, synced: boolean): Promise<void> => {
      if (!synced) return
      const converter = await folderConverter()
      const state = readGuideState(guideMap)
      const decision = decideGuideUpdate({
        bundledHash: GUIDE_TEXT_HASH,
        textHash: state.textHash,
        exportHash: state.exportHash,
        currentExportHash: hashText(converter.markdownOf(doc)),
      })
      if (decision !== "replace") {
        box.outcome = decision === "leave" ? { kind: "left" } : { kind: "current" }
        return
      }
      const saved = await saveVersionOnHub(documentIndex.syncClient.getHubUrl(), room)
      if (!saved.ok) {
        console.error(`[x-editor] format guide: the hub saved no version of "${room}", so the text stays. ${saved.message}`)
        return
      }
      // One diff of the fragment: the blocks that did not change keep their
      // Yjs identity, and an open pane shows the change like a remote edit.
      converter.applyMarkdown(doc, FORMAT_GUIDE_MARKDOWN)
      box.outcome = { kind: "replaced", exportHash: hashText(converter.markdownOf(doc)) }
    }
    // WHY in the switch queue: no document opens or closes during the work.
    await switchQueue.run(async () => {
      const live = sessionOfRoom(room)
      if (live) {
        await work(live.doc, live.isSynced())
        return
      }
      await replication.yieldRoom(room)
      const client = createSyncClient({ room })
      try {
        await client.whenIndexedDbSynced
        if (client.getHubUrl() === null) return
        const answer = await waitForSyncedOrClosed(client.connectionState, FOLDER_HUB_WAIT_MS)
        if (answer === "synced") await work(client.doc, true)
      } finally {
        await client.destroy().catch((error: unknown) => {
          console.error(`[x-editor] format guide: the sync client of "${room}" did not close: ${describeError(error)}`)
        })
      }
    })
    if (box.outcome.kind === "replaced" && !openRooms.has(room)) replication.enqueue(room)
    return box.outcome
  }

  // A new version of the bundled text. The machine with the claim does the
  // work, so two machines do not write the same diff twice.
  async function updateFormatGuide(room: string): Promise<void> {
    if (readGuideState(guideMap).textHash === GUIDE_TEXT_HASH) return
    const token = crypto.randomUUID()
    claimGuideUpdate(documentIndex.syncClient.doc, guideMap, GUIDE_TEXT_HASH, token)
    await new Promise<void>((resolve) => setTimeout(resolve, GUIDE_CLAIM_SETTLE_MS))
    const after = readGuideState(guideMap)
    if (after.textHash === GUIDE_TEXT_HASH || !ownsClaim(after.claimToken, token) || indexConnection.getState() !== "synced") return
    const outcome = await updateGuideText(room)
    if (outcome.kind === "replaced") recordGuideText(documentIndex.syncClient.doc, guideMap, GUIDE_TEXT_HASH, outcome.exportHash)
    else if (outcome.kind === "left") recordGuideText(documentIndex.syncClient.doc, guideMap, GUIDE_TEXT_HASH, null)
  }

  async function keepFormatGuide(): Promise<void> {
    await documentIndex.whenReady()
    if (!guideSeedAllowed(guideSwitch())) return
    const state = readGuideState(guideMap)
    const found = findFormatGuide(documentIndex.list())
    const synced = indexConnection.getState() === "synced"
    const decision = decideGuideSeed({ synced, found: found !== null, seeded: state.seeded })
    if (decision === "seed") await createGuideDocument(false)
    else if (decision === "adopt") adoptGuide(documentIndex.syncClient.doc, guideMap)
    else if (decision === "none" && found !== null && synced) await updateFormatGuide(found)
  }

  // One run at a time. A trigger during a run asks for one more run after it.
  function runFormatGuideKeeper(): void {
    if (guideKeeperRun !== null) {
      guideKeeperAgain = true
      return
    }
    guideKeeperRun = keepFormatGuide()
      .catch((error: unknown) => {
        console.error(`[x-editor] format guide: ${describeError(error)}`)
      })
      .finally(() => {
        guideKeeperRun = null
        if (guideKeeperAgain) {
          guideKeeperAgain = false
          runFormatGuideKeeper()
        }
      })
  }

  function startFormatGuideKeeper(): void {
    indexConnection.subscribe((state) => {
      if (state === "synced") runFormatGuideKeeper()
    })
    if (indexConnection.getState() === "synced") runFormatGuideKeeper()
  }

  // Unit 38F (Q-A 34.5): "Open the format guide". It opens the guide that the
  // list holds. Else it makes the guide, also offline (Unit 38H). The same
  // text then syncs and lands in the sync folder as a .md like any document.
  async function openFormatGuide(): Promise<void> {
    if (guideKeeperRun !== null) await guideKeeperRun
    const existing = findFormatGuide(documentIndex.list())
    if (existing !== null) {
      await openAndFocus(existing)
      return
    }
    filesWorkspace.close()
    // A flag with no guide means that the user deleted it: the old id is dead.
    const id = await createGuideDocument(readGuideState(guideMap).seeded)
    await openAndFocus(id)
  }

  // Moves the focus to the next or the previous pane that shows.
  function focusNextPane(step: -1 | 1): void {
    const shown = displayLayout(splitLayout, window.innerWidth)
    const next = nextActivePane(visiblePanes(splitLayout, shown, activeIndex), activeIndex, step)
    const pane = panes[next]
    if (!pane) return
    activatePane(pane)
    pane.session?.focusEditor()
  }

  // The last typing of every pane reaches its source and its file (the quit
  // of the app, the Folder request).
  function flushPaneSources(): void {
    for (const pane of panes) {
      pane.session?.flushSource()
      if (!isActivePane(pane) && cancelBackgroundWrite(pane) && pane.session) writeSessionFiles(pane.session)
    }
  }

  // Unit 26A: the Settings dialog, created once for the whole page, like
  // the palette. Each section is one module, and the list shows them in
  // the order of the `register` calls below. Unit 26B adds "File storage"
  // with one more `register` call.
  const hubSection = createHubSection()
  // Unit 27A: the "Left margin" setting of this machine, in
  // `localStorage` (`x-editor.left-margin`), Normal by default. It lives
  // here, before the sessions, because the Theme section shows it.
  const leftMargin = createLeftMarginSetting()
  // Unit 38A: the order, the hidden buttons, and the floating toolbar of this
  // device (`x-editor.toolbar-*`). Each session draws its bars from it, and
  // Settings, Toolbar edits it.
  const toolbarPrefs = createToolbarPrefs()
  const themeSection = createThemeSection({ openPicker: (state) => themePicker.open(state), leftMargin, themeChoice })
  // Unit 28C: the Page setup of this machine, in `localStorage`
  // (`x-editor.page-setup`), for every document. It applies to the page at
  // once, before the first document opens.
  const pageSetup = createPageSetupSetting()
  // Unit 28C: the indent guides of this machine (`x-editor.indent-guides`),
  // in the same section. The code blocks and the Markdown source read the
  // shared setting.
  const indentGuides = createIndentGuidesSetting()
  setSharedIndentGuides(indentGuides)
  const settingsRegistry = createSettingsRegistry()
  settingsRegistry.register(hubSection.section)
  settingsRegistry.register(themeSection.section)
  settingsRegistry.register(createPageSetupSection({ pageSetup, extraRows: [createThemeChoiceRows(themeChoice), createIndentGuidesRows(indentGuides)] }))
  settingsRegistry.register(createToolbarSection(toolbarPrefs))
  settingsRegistry.register(createOfflineSection(offlineStatus))
  settingsRegistry.register(
    createFileStorageSection({
      bridge: getHostFilesBridge(),
      folderId: () => filesIndex.folderId(),
      subscribeFolder: (callback) => filesIndex.subscribe(callback),
    })
  )
  // Unit 28D, D2: the Spelling section, in the desktop app only.
  const spellingBridge = getHostSpellingBridge()
  const spelling: SpellingSetting | null = spellingBridge ? createSpellingSetting(spellingBridge) : null
  if (spelling) settingsRegistry.register(createSpellingSection(spelling))
  // Unit 34C-1: the Folder section, in the desktop app only. After a new
  // folder, every document goes to it again.
  if (folderBridge) {
    settingsRegistry.register(
      createFolderSection(
        createFolderSetting(folderBridge, () => {
          void folderWriter?.flushOpenDocument(true)
          replication.refreshAll()
        }),
        openedBridge ? createOpenedBackupSetting(openedBridge) : null
      )
    )
    // The quit of the app waits for the last texts (`folder-link-electron.ts`).
    folderBridge.onFlushRequest(() => {
      flushPaneSources()
      void (folderWriter?.flushAll() ?? Promise.resolve()).finally(() => void folderBridge.flushDone())
    })
    // Unit 34C-2: the changes of the folder flow back into x-editor. A scan
    // of the main process says when changes wait. The page also takes them
    // once at the start, for the changes made while the app was closed.
    const folderChanges = createFolderChangeRunner({
      bridge: folderBridge,
      hasDocument: (id) => documentIndex.documents.has(id),
      hasGroup: (id) => documentIndex.listGroups().some((group) => group.id === id),
      createGroup: (name) => documentIndex.createGroup(name),
      createFolderGroup: (name) => documentIndex.createFolderGroup(name),
      renameGroup: (id, name) => documentIndex.renameGroup(id, name),
      renameDocument: (id, title) => documentIndex.renameDocument(id, title),
      setDocumentGroup: (id, groupId) => documentIndex.setDocumentGroup(id, groupId),
      createDocument: (id, title) => void documentIndex.createDocument(title, { id }),
      flushLayout: () => folderWriter?.flushLayout() ?? Promise.resolve(),
      deleteDocument: (id) => deleteDocument(id),
      deleteGroup: async (id) => {
        const group = documentIndex.listGroups().find((candidate) => candidate.id === id)
        if (group) await runGroupDelete({ id: group.id, name: group.name }, null)
      },
      mergeEdit: (change) => mergeFolderEdit(change),
      seedDocument: async (id, text) => seedRoomWithResend(id, (await folderConverter()).newDocumentState(text)),
      newId: () => crypto.randomUUID(),
      log: (message) => console.error(message),
    })
    folderBridge.onChangesReady(() => void folderChanges.run())
    void folderChanges.run()
  }
  // Unit 35B: the files of the Opened section and the linked documents flow
  // both ways. The quit of the app waits for the last texts
  // (`opened-electron.ts`). A scan of the main process says when an outside
  // edit of a file waits. The page also takes them once at the start, for the
  // edits made while the app was closed.
  if (openedBridge && openedState && openedWriter) {
    const writer = openedWriter
    const bridge = openedBridge
    bridge.onFlushRequest(() => {
      flushPaneSources()
      void writer.flushAll().finally(() => void bridge.flushDone())
    })
    const openedChanges = createOpenedChangeRunner({
      bridge,
      hasTarget: (change) => (change.entryKind === "opened" ? openedState.entry(change.id)?.kind === "opened" : documentIndex.documents.has(change.id)),
      mergeEdit: (change) => mergeOpenedEdit(change),
      log: (message) => console.error(message),
    })
    // WHY after the first read of the list: a change for a row that the page
    // does not know yet would end as "not in x-editor".
    const listLoaded = openedState.refresh()
    bridge.onChangesReady(() => void listLoaded.then(() => openedChanges.run()))
    void listLoaded.then(() => openedChanges.run())
  }
  // Unit 34E: the reports of the visual issue tool, read from the hub.
  settingsRegistry.register(createVisualIssuesSection({ hubUrl: () => documentIndex.syncClient.getHubUrl() }))
  settingsRegistry.register(createShortcutsSection(shortcutRows(buildToolbarItems()), isMac))
  settingsRegistry.register(
    createAboutSection({
      version: APP_VERSION,
      hubUrl: () => documentIndex.syncClient.getHubUrl(),
      state: () => indexConnection.getState(),
      subscribe: (callback) => indexConnection.subscribe(callback),
    })
  )
  const settingsDialog = createSettingsDialog({
    registry: settingsRegistry,
    isMac,
    onCloseWithoutOpener: () => focusOpenView(),
  })
  document.body.appendChild(settingsDialog.element)
  // Unit 34E (Q-A 10.5): the round "Report a visual issue" button at the
  // bottom right of the page, on the desktop app, the browser page, and the
  // iPad web app. Focus mode and print hide it by CSS.
  const issueToast = createIssueToast()
  document.body.appendChild(issueToast.element)
  createIssueReporter({
    toast: issueToast,
    hubUrl: () => documentIndex.syncClient.getHubUrl(),
    page: () => ({
      screen: screenOf({
        palette: palette.isOpen(),
        trash: trashPanel.isOpen(),
        history: historyPanel.isOpen(),
        settings: settingsDialog.isOpen(),
        files: filesWorkspace.isOpen(),
      }),
      document: currentSession ? (documentIndex.snapshotDocument(currentSession.room)?.title ?? UNTITLED) : null,
      viewMode: currentSession ? VIEW_MODE_LABELS[activePane()?.viewMode.get() ?? "editor"] : null,
    }),
  })
  // Unit 26A: the desktop app menu item "Settings…".
  getHostMenuBridge()?.onOpenSettings(() => settingsDialog.open())
  // Unit 35A: the hub address and "Show images" go to the desktop app, which
  // copies the images with the hub and keeps the View menu item in step.
  startImageHostSync(getHostImagesBridge(), {
    connection: indexConnection,
    getHubUrl: () => documentIndex.syncClient.getHubUrl(),
    visibility: getImageVisibility(),
  })
  // Unit 35C: a picture path in a document is relative to the folder of its
  // .md file. The desktop app knows that folder. The web app and the iPad
  // find it from the group name, as the desktop app names the group folder.
  configurePictureContext({
    folderOfDocument: (id) => {
      const summary = documentIndex.snapshotDocument(id)
      if (!summary) return null
      const groups = documentIndex.listGroups()
      const groupId = effectiveGroupId(summary.groupId, new Set(groups.map((group) => group.id)))
      if (groupId === null) return ""
      const group = groups.find((candidate) => candidate.id === groupId)
      return group ? groupFolderNameOf(group.name) : ""
    },
  })
  // Unit 28D: the File menu item "Export as PDF…", and the items of the
  // right-click menu that the page runs.
  getHostPrintBridge()?.onMenuExportPdf(() => void activePane()?.print.run())
  getHostMenuBridge()?.onContextCommand?.((value) => {
    const command = readContextMenuCommand(value)
    if (command?.kind === "paste-plain-text") currentSession?.pastePlainTextAtFocus()
    else if (command?.kind === "open-document-link") documentLinkHost.openLink(command.id)
  })

  // Round 22 (Unit 22C): one "Line numbers" toggle for the whole page. Its
  // state stays in `localStorage` (`x-editor.line-numbers`), off by
  // default. Each session draws its own document gutter and the numbers of
  // its Markdown source.
  const lineNumbers = createLineNumbersToggle()

  // Unit 28B: the source sticks below the sticky toolbar while the
  // document scrolls, so it needs the height of the toolbar rows, which
  // wrap in a narrow window. In a main column too narrow for two columns,
  // Side by side puts the source above the editor (`view-mode-logic.ts`).
  const layoutObserver = new ResizeObserver(() => {
    mainRoot.style.setProperty("--x-toolbar-height", `${toolbarRoot.offsetHeight}px`)
    // Unit 38C: the bar of an empty pane keeps the height of a full toolbar.
    // WHY: a click on "Pick a document" activates the pane on pointer down.
    // A shorter bar would move the button before the pointer goes up, and
    // the browser would lose the click.
    if (activePane()?.session) mainRoot.style.setProperty("--x-pane-bar-min", `${toolbarRoot.offsetHeight}px`)
    // Unit 38C: a split layout sets this for each pane from the width of the pane.
    if (displayLayout(splitLayout, window.innerWidth) === "single") applyStackedFromMain()
  })
  layoutObserver.observe(toolbarRoot)
  layoutObserver.observe(mainRoot)

  // Round 22: focus mode, created once for the whole page, like the palette.
  // Unit 28B: the view mode stays in focus mode, so Source mode shows the
  // source alone, and Side by side shows both.
  const focusMode = createFocusMode({
    isMac,
    focusEditor: () => currentSession?.focusEditor(),
  })

  // Opens a document through `openDocument`, the same path and the same
  // switch queue a sidebar click uses, then focuses the new editor. A
  // pick of the document that is already open only focuses it, because a
  // switch to the same id tears the editor down and builds it again.
  async function openAndFocus(id: string): Promise<void> {
    // Unit 26B: a document that opens leaves the Files view.
    filesWorkspace.close()
    if (currentSession?.room !== id) await openDocument(id, true)
    currentSession?.focusEditor()
  }

  // Unit 27A: every palette command that is not a toolbar command, from
  // `palette/command-catalog.ts`. A handler of null leaves the command out
  // of the list for now, for example Delete with no document open. The
  // label names the action that the command does now.
  function commandPaletteItems(): PaletteItem[] {
    // Unit 35B: a row of the Opened section is no document of the list. The
    // commands that act on a document of the list (history, pin, delete,
    // move) stay out while such a row is open.
    const openRoom = currentSession && !isLocalOnlyRoom(currentSession.room) ? currentSession.room : null
    const openSummary = openRoom ? documentIndex.snapshotDocument(openRoom) : null
    const groups = documentIndex.listGroups()
    const groupIds = new Set(groups.map((group) => group.id))
    const hasGroups = groups.length > 0
    const templates = listTemplates(documentIndex.list())
    const hasTemplates = templates.length > 0
    const paneMode = activePane()?.viewMode ?? null
    const appCommands = buildCommands(APP_COMMANDS, {
      "app:new-document": () => void openAndFocus(documentIndex.createDocument()),
      // Unit 26B: the Files table, the same as the "Files" row of the sidebar.
      "app:open-files": () => filesWorkspace.open(),
      "app:upload-files": () => filesWorkspace.chooseUploadFiles(),
      "app:open-trash": () => trashPanel.open(),
      // Unit 27B, S4: the History dialog of the open document.
      "app:version-history": openRoom ? () => historyPanel.open() : null,
      "app:toggle-sidebar": () => sidebar.toggleCollapsed(),
      "app:toggle-outline": () => outlinePanel.toggleCollapsed(),
      "app:toggle-focus-mode": { label: focusMode.isActive() ? "Leave focus mode" : "Enter focus mode", run: () => focusMode.toggle() },
      "app:left-margin-normal": leftMargin.get() === "normal" ? null : () => leftMargin.set("normal"),
      "app:left-margin-minimal": leftMargin.get() === "minimal" ? null : () => leftMargin.set("minimal"),
      // Unit 24A, O2: pin or unpin the open document.
      "app:toggle-pin":
        openRoom && openSummary
          ? {
              label: openSummary.pinned ? "Unpin this document" : "Pin this document",
              run: () => documentIndex.setDocumentPinned(openRoom, !openSummary.pinned),
            }
          : null,
      "app:rename-document": openRoom ? () => activePane()?.titleField.focusForRename() : null,
      "app:delete-document": openRoom ? () => void deleteDocument(openRoom, true) : null,
      // Unit 27C: only while the panel shows a row.
      "app:show-linked": activePane()?.backlinksPanel.isShown() ? () => activePane()?.backlinksPanel.focusFirst() : null,
      // Unit 27D, W2: the daily note, the templates, and the groups.
      "app:open-today": () => void openTodayNote(),
      "app:new-from-template": () => openTemplatePicker(),
      "app:toggle-template":
        openRoom && openSummary
          ? {
              label: openSummary.template === true ? "Unmark as template" : "Mark as template",
              run: () => documentIndex.setDocumentTemplate(openRoom, openSummary.template !== true),
            }
          : null,
      "app:new-group": () => openGroupNameStep({ title: "New group", placeholder: "Type the name of the new group", initial: "", verb: "Create the group", submit: (name) => documentIndex.createGroup(name) !== null }),
      "app:move-to-group": openRoom && hasGroups ? () => openMovePicker(openRoom, focusAfterDialog) : null,
      "app:move-out-of-group":
        openRoom && openSummary && (openSummary.template === true || (openSummary.groupId !== undefined && groupIds.has(openSummary.groupId)))
          ? () => sidebar.moveDocument(openRoom, { kind: "ungrouped" })
          : null,
      "app:collapse-groups": hasGroups || hasTemplates ? () => sidebar.collapseAllGroups() : null,
      "app:expand-groups": hasGroups || hasTemplates ? () => sidebar.expandAllGroups() : null,
      // Unit 28A, O3: the tags.
      "app:show-tags": () => openPalette(false, TAG_PREFIX),
      "app:show-tag-documents": () => {
        const key = currentSession?.tagAtCursor() ?? null
        if (key !== null) showTagDocuments(key)
        else openPalette(false, TAG_PREFIX)
      },
      // Unit 28B: the command of the mode that shows now stays out.
      // Unit 38C: they act on the active pane.
      "app:view-editor": paneMode === null || paneMode.get() === "editor" ? null : () => paneMode.set("editor"),
      "app:view-source": paneMode === null || paneMode.get() === "source" ? null : () => paneMode.set("source"),
      "app:view-side-by-side": paneMode === null || paneMode.get() === "side" ? null : () => paneMode.set("side"),
      "app:view-web": paneMode === null || paneMode.get() === "web" ? null : () => paneMode.set("web"),
      "app:view-next": () => activePane()?.viewMode.cycle(),
      // Unit 38C: the split view.
      "app:split-single": splitLayout === "single" ? null : () => void setLayout("single"),
      "app:split-1x2": splitLayout === "1x2" ? null : () => void setLayout("1x2"),
      "app:split-2x1": splitLayout === "2x1" ? null : () => void setLayout("2x1"),
      "app:split-2x2": splitLayout === "2x2" ? null : () => void setLayout("2x2"),
      "app:split-next": () => void setLayout(nextLayout(splitLayout)),
      "app:pane-next": splitLayout === "single" ? null : () => focusNextPane(1),
      // Unit 28C: only while a field differs from its default.
      "app:reset-page-setup":
        isDefaultPageSetup(pageSetup.get()) && indentGuides.isDefault() && themeChoice.isDefault()
          ? null
          : () => {
              pageSetup.reset()
              themeChoice.reset()
              indentGuides.reset()
            },
      "app:toggle-indent-guides": {
        label: indentGuides.get().on ? "Hide indent guides" : "Show indent guides",
        run: () => indentGuides.set({ ...indentGuides.get(), on: !indentGuides.get().on }),
      },
      // Unit 28D, D4 and D2.
      "app:export-pdf": () => void activePane()?.print.run(),
      // Unit 37A (Q-A 25.3): the web page of the document as a .html file.
      "app:export-html": () => void activePane()?.webView.exportHtml(),
      // Unit 38E (Q-A 34.2): count the escaped math of all documents, then repair it.
      "app:repair-math": () => void runMathRepair(),
      // Unit 38F: the icon, the split item, and the format guide.
      "app:choose-icon": openRoom && openSummary ? () => sidebar.chooseIcon(openRoom) : null,
      "app:remove-icon": openRoom && openSummary && openSummary.icon !== undefined ? () => documentIndex.setDocumentIcon(openRoom, null) : null,
      "app:open-in-split": openRoom ? () => void openInSplitView(openRoom) : null,
      "app:open-format-guide": () => void openFormatGuide(),
      // Unit 35A (Q-A 16.4): "Show images" for the whole page.
      "app:toggle-images": {
        label: getImageVisibility().showAll() ? "Show images: On" : "Show images: Off",
        run: () => getImageVisibility().setShowAll(!getImageVisibility().showAll()),
      },
      "app:toggle-spellcheck":
        spelling && spelling.current() !== null
          ? {
              label: spelling.current()?.enabled ? "Turn spellcheck off" : "Turn spellcheck on",
              run: () => void spelling.setEnabled(!(spelling.current()?.enabled ?? true)),
            }
          : null,
    })
    // Unit 27D: one row for each group and each template.
    const groupCommands = groups.flatMap((group, index) => [
      ...(openRoom ? [familyCommand("groups:move", group.id, group.name, () => void sidebar.moveDocument(openRoom, { kind: "group", groupId: group.id }))] : []),
      familyCommand("groups:rename", group.id, group.name, () =>
        openGroupNameStep({ title: `Rename the group ${group.name}`, placeholder: "Type the new name of the group", initial: group.name, verb: "Rename the group to", submit: (name) => documentIndex.renameGroup(group.id, name) }),
      ),
      familyCommand("groups:delete", group.id, group.name, () => confirmGroupDelete(group.id, null)),
      ...(index > 0 ? [familyCommand("groups:up", group.id, group.name, () => void documentIndex.moveGroup(group.id, index - 1))] : []),
      ...(index < groups.length - 1 ? [familyCommand("groups:down", group.id, group.name, () => void documentIndex.moveGroup(group.id, index + 1))] : []),
    ])
    const templateCommands = templates.map((template) => familyCommand("templates:new", template.id, template.title, () => void newFromTemplate(template)))
    // Unit 27A: Insert, Download, and Remove for each file of the Files
    // table that is in Drive. Insert needs an open document.
    const fileCommands = filesWorkspace.rows().flatMap((row) => {
      if (row.state !== "ready" || !row.driveId) return []
      return [
        ...(currentSession ? [familyCommand("files:insert", row.id, row.name, () => filesWorkspace.runRowAction("insert", row.id))] : []),
        familyCommand("files:download", row.id, row.name, () => filesWorkspace.runRowAction("download", row.id)),
        familyCommand("files:remove", row.id, row.name, () => filesWorkspace.runRowAction("remove", row.id)),
      ]
    })
    // Unit 26A: "Open settings", one command for each section, and "About
    // x-editor", which opens Settings at the About section.
    const settingsCommands = settingsPaletteCommands(
      (sectionId) => settingsDialog.open(sectionId),
      (sectionId) => settingsRegistry.has(sectionId),
    )
    return [...(currentSession?.paletteCommands() ?? []), ...appCommands, ...settingsCommands, ...groupCommands, ...templateCommands, ...fileCommands]
  }

  // Unit 24C, O1: opens a document for a text match, and selects the match.
  async function openAndReveal(id: string, query: string): Promise<void> {
    await openAndFocus(id)
    if (currentSession?.room === id) currentSession.revealText(query)
  }

  // Unit 27C: opens a document from the "Linked from" panel, and selects its
  // first link to the document that was open.
  async function openAndRevealLink(id: string, targets: readonly string[]): Promise<void> {
    await openAndFocus(id)
    if (currentSession?.room === id) currentSession.revealDocumentLink(targets)
  }

  // Unit 27A: the one list of `Mod-p`: the commands, then the documents
  // with a title match, then the text matches (`unifiedPaletteRows`). Unit
  // 27B: the documents come first when a title matches the typed text. A
  // leading ">" keeps the commands only. `Mod-Shift-p` opens it with ">"
  // typed. Unit 24C, O1: the search reads the titles and the text of every
  // document (`search/document-search.ts`). The text of a closed document
  // comes from the replication queue. The text of the open document is read
  // once, when the list opens, so it holds the last edits.
  // Unit 28A, O3: a leading "#" lists the tags, with the number of the
  // documents that hold each one. A pick lists those documents.
  function tagPaletteRows(raw: string): PaletteItem[] {
    const query = raw.trimStart().slice(TAG_PREFIX.length).trim()
    return matchingTags(tagIndex.tags(), query).map((tag) => ({
      id: `tag:${tag.key}`,
      label: `#${tag.label}`,
      detail: `${tag.count} ${tag.count === 1 ? "document" : "documents"}`,
      group: "Tags",
      run: () => showTagDocuments(tag.key),
    }))
  }

  // Unit 28A, O3: the documents with one tag, in the order of the sidebar.
  // A pick opens the document and selects the first place of the tag.
  function showTagDocuments(key: string): void {
    const tag = tagIndex.tag(key)
    const label = tag?.label ?? key
    const openId = currentSession?.room ?? null
    const items: PaletteItem[] = taggedDocumentRows(tagIndex.documentsWith(key), documentIndex.list()).map((row) => ({
      id: `tag-document:${row.id}`,
      label: row.title,
      detail: row.id === openId ? "Open now" : formatRelativeTime(documentIndex.snapshotDocument(row.id)?.updatedAt ?? Date.now()),
      run: () => void openAndReveal(row.id, `#${label}`),
    }))
    palette.open({
      title: `Documents with #${label}`,
      inputLabel: `Search the documents with the tag #${label}`,
      placeholder: "Type a title",
      emptyText: items.length === 0 ? `No document holds the tag #${label} now.` : "No document with this tag matches this text.",
      items,
    })
  }

  function openPalette(commandsOnly: boolean, initialQuery?: string): void {
    const commands = commandPaletteItems()
    const summaries = documentIndex.list()
    const openId = currentSession?.room ?? null
    // Unit 38C: the replication queue skips a room that a pane shows, so the
    // text of each pane comes from its editor.
    const openTexts = new Map<string, SearchText>()
    for (const pane of panes) {
      const session = pane.session
      if (session && !openTexts.has(session.room)) openTexts.set(session.room, toSearchText(session.searchText()))
    }
    const textOf = (id: string): SearchText | undefined => openTexts.get(id) ?? searchTexts.get(id)
    const waiting = summaries.filter((summary) => !openTexts.has(summary.id) && !searchTexts.has(summary.id)).length
    const documents = (text: string): DocumentRows<PaletteItem> => {
      const rows: DocumentRows<PaletteItem> = { titleMatches: [], textMatches: [] }
      for (const { summary, snippet } of searchDocuments(summaries, text, textOf)) {
        const row: PaletteItem = {
          id: `document:${summary.id}`,
          label: summary.title,
          detail: summary.id === openId ? "Open now" : formatRelativeTime(summary.updatedAt),
          snippet: snippet ?? undefined,
          run: () => void (snippet ? openAndReveal(summary.id, text) : openAndFocus(summary.id)),
        }
        if (snippet) rows.textMatches.push(row)
        else rows.titleMatches.push(row)
      }
      return rows
    }
    palette.open({
      title: "Commands and documents",
      inputLabel: "Search commands and documents",
      placeholder: "Type a command, a title, or a word. Start with > for commands only.",
      emptyText:
        waiting > 0
          ? `Nothing matches this text. The text of ${waiting} ${waiting === 1 ? "document is" : "documents are"} not ready for search yet.`
          : "Nothing matches this text.",
      items: [],
      search: (query) => (query.trimStart().startsWith(TAG_PREFIX) ? tagPaletteRows(query) : unifiedPaletteRows(query, commands, documents)),
      initialQuery: initialQuery ?? (commandsOnly ? COMMANDS_ONLY_PREFIX : ""),
    })
  }

  // Unit 27D, W2: the whole Yjs state of one document: from the open
  // session, or from the local copy and the hub (`captureRoomState`).
  async function readDocumentState(id: string): Promise<Uint8Array> {
    const live = sessionOfRoom(id)
    if (live) return live.encodeState()
    return captureRoomState(id)
  }

  // Unit 27D: a new document with a copy of the content of `template`, in
  // the order of the undo of a delete: the local copy gets the state first,
  // so the new entry never opens an empty copy, and the index entry comes
  // second. `adopt` runs just before the entry, and can give the id of a
  // document that took its place in the meantime (a daily note that another
  // window made).
  async function createFromTemplate(template: DocumentSummary, title: string, options: CreateDocumentOptions, adopt: () => string | null = () => null): Promise<string> {
    const state = documentStateFromTemplate(await readDocumentState(template.id), placeholderValues(new Date(), title))
    const id = crypto.randomUUID()
    await seedRoomWithResend(id, state)
    const other = adopt()
    if (other !== null) {
      void clearLocalRoomData(id).catch(() => undefined)
      return other
    }
    documentIndex.createDocument(title, { ...options, id })
    return id
  }

  // Never rejects: a failure shows in the alert.
  async function newFromTemplate(template: DocumentSummary): Promise<void> {
    try {
      const id = await createFromTemplate(template, titleFromTemplate(template.title, new Date()), {})
      await openAndFocus(id)
    } catch (error) {
      appAlert.show(`The new document from the template did not open. ${describeError(error)}`)
      console.error(`[x-editor] failed to make a document from template "${template.id}": ${describeError(error)}`)
    }
  }

  // Unit 27D: the second step of "New from template": the list of the
  // templates, in sidebar order.
  function openTemplatePicker(): void {
    const items: PaletteItem[] = listTemplates(documentIndex.list()).map((template) => ({
      id: `template:${template.id}`,
      label: template.title,
      detail: formatRelativeTime(template.updatedAt),
      run: () => void newFromTemplate(template),
    }))
    palette.open({
      title: "New from template",
      inputLabel: "Search the templates",
      placeholder: "Type the title of a template",
      emptyText: "No template matches. Mark a document as a template first: Template on its row, or the command Mark as template.",
      items,
    })
  }

  // Unit 27D: how long "Open today's note" waits for the index of the hub
  // when the connection is on its way. WHY: a machine that just started
  // must see the daily note that another machine made, and not make a
  // second one. With no hub, or a hub that does not answer, the wait ends
  // at once or after this time.
  const DAILY_NOTE_SYNC_WAIT_MS = 3000
  let dailyNoteInFlight: Promise<void> | null = null

  // Unit 27D: opens the daily note of today, and makes it first when it
  // does not exist. The same day opens the same note: the note is the index
  // entry with `dailyDate` of today (`findDailyNoteId`). A second press
  // during the first one waits for the first one. Never rejects.
  function openTodayNote(): Promise<void> {
    if (dailyNoteInFlight) return dailyNoteInFlight
    dailyNoteInFlight = (async () => {
      try {
        const state = indexConnection.getState()
        if (documentIndex.syncClient.getHubUrl() !== null && (state === "connecting" || state === "connected")) {
          await waitForConnectionState(indexConnection, "synced", DAILY_NOTE_SYNC_WAIT_MS)
        }
        const now = new Date()
        const date = localDateKey(now)
        let id = documentIndex.findDailyNote(date)
        if (id === null) {
          const title = dailyNoteTitle(now)
          // The template "Daily" gives the start text. With no such template,
          // the note starts empty, with its title above the text.
          const template = findDailyTemplate(documentIndex.list())
          id = template
            ? await createFromTemplate(template, title, { dailyDate: date }, () => documentIndex.findDailyNote(date))
            : documentIndex.createDocument(title, { dailyDate: date })
        }
        await openAndFocus(id)
      } catch (error) {
        appAlert.show(`Today's note did not open. ${describeError(error)}`)
        console.error(`[x-editor] failed to open today's note: ${describeError(error)}`)
      } finally {
        dailyNoteInFlight = null
      }
    })()
    return dailyNoteInFlight
  }

  // Unit 27D: the picker of the places for one document: Ungrouped, each
  // custom group, and Templates. The place of now says "Here now".
  // `onClose` puts the focus back where the picker started.
  function openMovePicker(id: string, onClose: () => void): void {
    const summary = documentIndex.snapshotDocument(id)
    if (!summary) return
    const groups = documentIndex.listGroups()
    const here = currentTarget(summary, new Set(groups.map((group) => group.id)))
    const row = (key: string, label: string, target: MoveTarget): PaletteItem => ({
      id: `move:${key}`,
      label,
      ...(sameTarget(here, target) ? { detail: "Here now" } : {}),
      run: () => {
        sidebar.moveDocument(id, target)
        onClose()
      },
    })
    palette.open({
      title: `Move ${summary.title}`,
      inputLabel: "Search the groups",
      placeholder: "Type the name of a group",
      emptyText: "No group matches this text.",
      items: [
        row("ungrouped", UNGROUPED_SECTION_NAME, { kind: "ungrouped" }),
        ...groups.map((group) => row(`group:${group.id}`, group.name, { kind: "group", groupId: group.id })),
        row("templates", TEMPLATES_SECTION_NAME, { kind: "templates" }),
      ],
      onClose,
    })
  }

  // Unit 27D: a step of the palette that asks for a group name. The one row
  // names the action with the typed text, and Enter runs it.
  function openGroupNameStep(step: { title: string; placeholder: string; initial: string; verb: string; submit: (name: string) => boolean }): void {
    palette.open({
      title: step.title,
      inputLabel: step.title,
      placeholder: step.placeholder,
      emptyText: "Type a name, then press Enter.",
      items: [],
      search: (query) => {
        const name = query.trim().replace(/\s+/g, " ")
        if (name.length === 0) return []
        return [{ id: "group-name:submit", label: `${step.verb} "${name}"`, run: () => void step.submit(name) }]
      },
      initialQuery: step.initial,
    })
  }

  // A plain `window` listener, the same pattern `Mod-f`, `Mod-s`, and
  // `Mod-o` use (`find-replace-panel.ts`, `file-transfer-controls.ts`).
  window.addEventListener("keydown", (event) => {
    if (matchesShortcut(event, OPEN_COMMAND_PALETTE_SHORTCUT, isMac)) {
      event.preventDefault()
      openPalette(true)
    } else if (matchesShortcut(event, CYCLE_VIEW_MODE_SHORTCUT, isMac)) {
      // Unit 28B.
      event.preventDefault()
      activePane()?.viewMode.cycle()
    } else if (matchesShortcut(event, CYCLE_SPLIT_LAYOUT_SHORTCUT, isMac)) {
      // Unit 38C: Single, 1x2, 2x1, 2x2, and back to Single.
      event.preventDefault()
      void setLayout(nextLayout(splitLayout))
    } else if (matchesShortcut(event, QUICK_OPEN_SHORTCUT, isMac)) {
      // WHY: in a plain browser, `Mod-p` opens the print dialog.
      event.preventDefault()
      openPalette(false)
    } else if (matchesShortcut(event, OPEN_TODAY_NOTE_SHORTCUT, isMac)) {
      // Unit 27D, W2.
      event.preventDefault()
      void openTodayNote()
    } else if (matchesShortcut(event, OPEN_SETTINGS_SHORTCUT, isMac)) {
      // Unit 26A. In the desktop app, the app menu item "Settings…" can take
      // the key first. A second open of an open dialog changes nothing.
      event.preventDefault()
      settingsDialog.open()
    }
  })

  // Unit 24C, S1: a key press anywhere pauses the replication queue. WHY
  // the capture phase: an editor or a field that stops the event still
  // counts as typing.
  window.addEventListener("keydown", () => replication.noteTyping(), true)

  // Section 2.4: "Support the browser Back button through a popstate
  // listener." A reserved or absent room in the new URL is left alone
  // instead of opened, because neither one names an openable document.
  window.addEventListener("popstate", () => {
    const room = getRoomParamFromUrl()
    if (!room || isReservedRoomName(room)) return
    void openDocument(room, false)
  })

  // Unit 24B: `startDocumentId` holds the rule, so a unit test covers it.
  // A pinned document opens first, because it is the first row of the list.
  // Unit 34A, P12 gap 1: with an empty list and a hub address, the start
  // waits up to 3 s for the index of the hub before it makes a document
  // (`workspace/start-wait.ts`). WHY: the iPad web app has the hub address at
  // once, and the list of the hub arrives a moment after the local copy.
  function resolveInitialRoom(): Promise<string> {
    return resolveStartRoom({
      urlRoom: getRoomParamFromUrl(),
      list: () => documentIndex.list(),
      hubUrl: () => documentIndex.syncClient.getHubUrl(),
      connection: indexConnection,
      createDocument: () => documentIndex.createDocument(),
    })
  }

  // Unit 38C: the saved layout of this device. A saved room that is not in the
  // list any more gives an empty pane with the hint "Pick a document". The
  // active pane opens the room that the start rule picks (the address of the
  // page), as before. Single layout reads the old key `x-editor.view-mode`.
  const initialRoom = await resolveInitialRoom()
  // The list of the Opened section loads first, so a pane with a file of that
  // section can open again.
  await openedState?.refresh()
  const roomExists = (room: string): boolean => {
    const openedId = openedIdOfRoom(room)
    return openedId === null ? documentIndex.documents.has(room) : openedState?.entry(openedId) !== undefined
  }
  const savedSplit = dropMissingRooms(readSplitState(readStoredViewMode()), roomExists)
  splitLayout = savedSplit.layout
  splitSizes = { col: savedSplit.col, row: savedSplit.row }
  activeIndex = savedSplit.active
  for (const saved of savedSplit.panes) {
    panes.push(buildPane(splitLayout === "single" ? readStoredViewMode() : saved.mode))
  }
  syncCurrentSession()
  arrangePanes()
  // WHY the resize listener: the narrow rule (under 900 px) folds the grid and
  // brings it back with the window, and the iPad turns the same way.
  window.addEventListener("resize", () => arrangePanes())
  await openDocument(initialRoom, false)
  for (const [index, saved] of savedSplit.panes.entries()) {
    const pane = panes[index]
    if (!pane || index === activeIndex || saved.room === null) continue
    await openDocument(saved.room, false, undefined, pane)
  }
  saveSplitState()
  // Unit 24C, S1: the first pass starts after the first document opened,
  // so it never delays the first render.
  replication.start()
  // Unit 25A: a delete that an earlier page queued goes out now, when the
  // hub answers already.
  void hubDeletes.flush()
  // Unit 34H: a document text that an earlier page could not give to the
  // hub goes out now, when the hub answers already.
  void unsentRooms.flush()

  // Unit 28D, D3: the Markdown files that the desktop app opens from Finder
  // or from the file manager. After the first document opened, so the file
  // of the first start opens on top of it. One file at a time, in order.
  let openedFileChain: Promise<void> = Promise.resolve()
  getHostOpenFileBridge()?.onOpenFile((value) => {
    const message = readHostOpenFileMessage(value)
    if (message === null) return
    openedFileChain = openedFileChain.then(() => openHostFile(message))
  })
  // `replaceState`, not `pushState`: the page has not navigated yet, so
  // recording a new Back-button entry here would let Back do nothing on
  // its first press. This only keeps a reload or a copied link pointed at
  // the same document `resolveInitialRoom` just picked.
  history.replaceState(null, "", urlWithRoom(activePane()?.room ?? initialRoom))

  // Unit 38H: the guide document makes itself once the index is synced.
  startFormatGuideKeeper()

  if (isDiagnosticsRequested()) {
    // Round 18, part 2.7: a dynamic `import()`, because only a diagnostics
    // run (`?diagnostics=1`) needs this panel. A normal page load never
    // downloads or parses it.
    try {
      const { mountDiagnosticsPanel } = await import("./diagnostics/diagnostics-panel")
      mountDiagnosticsPanel(diagnosticsRoot)
    } catch (error) {
      appAlert.show(`The diagnostics panel did not load. ${describeError(error)}`)
      console.error(`[x-editor] failed to load the diagnostics panel: ${describeError(error)}`)
    }
  }
}

// WHY this catch: a failure before the first document opens, for example a
// missing mount element, used to reject with no handler. The page then
// stays blank with no reason anywhere. This line names the reason in the
// console, which is the only place left when the page itself did not build.
main().catch((error: unknown) => {
  console.error(`[x-editor] the editor failed to start: ${describeError(error)}`)
})
