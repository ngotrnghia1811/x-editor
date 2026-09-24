import "@milkdown/kit/prose/view/style/prosemirror.css"
import "@milkdown/kit/prose/tables/style/tables.css"
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css"
import "@milkdown/crepe/theme/classic.css"
import "./style.css"
import "./toolbar/toolbar.css"
import "./code-block/code-block.css"
import "./collab/connection-panel.css"
import "./collab/live-cursors.css"
import "./sidebar/sidebar.css"
import "./file-transfer/file-transfer.css"
import "./find-replace/find-replace.css"
import "./word-count/word-count.css"
import "./outline/outline.css"

import { clearLocalRoomData } from "@x-editor/sync"
import { getRoomParamFromUrl, isReservedRoomName, urlWithRoom } from "./collab/room"
import { isDiagnosticsRequested } from "./diagnostics/diagnostics-flag"
import { createDocumentIndexClient } from "./documents/document-index"
import type { ImportedDocumentSeed } from "./file-transfer/file-transfer-controls"
import type { FrontmatterExtras } from "./markdown/frontmatter"
import { createOutlinePanel } from "./outline/outline-panel"
import { createSidebar } from "./sidebar/sidebar"
import type { ThemeName } from "./themes"
import { createAppAlert } from "./workspace/app-alert"
import { describeError } from "./workspace/describe-error"
import { deleteRoomOnHub } from "./workspace/hub-http"
import { openDocumentSession, type DocumentSession } from "./workspace/document-session"
import { createSwitchQueue } from "./workspace/switch-queue"

type InitialContent = { markdown: string; theme: ThemeName; frontmatterExtras?: FrontmatterExtras }

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) {
    throw new Error(`Missing required element #${id}`)
  }
  return element
}

async function main(): Promise<void> {
  const sidebarRoot = requireElement("sidebar-root")
  const mainRoot = requireElement("main-root")
  const toolbarRoot = requireElement("toolbar-root")
  const editorRoot = requireElement("editor-root")
  const diagnosticsRoot = requireElement("diagnostics-root")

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
  await documentIndex.whenReady()

  let currentSession: DocumentSession | null = null

  // Every change to the mounted session runs through this one queue, one
  // task at a time. WHY (round 18 audit race): the old design let two
  // overlapping switches both run `openDocumentSession` at once, so two
  // sessions could both be mounted in `#editor-root` for a moment. Now a
  // new switch waits until the previous mount or teardown ends, and a
  // switch that a newer switch replaced before it started does not run.
  // Code inside a queued task calls `mountDocument` directly, never
  // `openDocument`, because a task that waits for a task queued behind
  // itself never finishes.
  const switchQueue = createSwitchQueue()

  // Mounts one document. Only a queued task calls this.
  async function mountDocument(id: string, pushHistory: boolean, initialContent?: InitialContent): Promise<void> {
    const previous = currentSession
    currentSession = null
    try {
      if (previous) await previous.destroy()
      const session = await openDocumentSession({
        room: id,
        toolbarRoot,
        editorRoot,
        documentIndex,
        outlinePanel,
        initialContent,
        onImportFile: importMarkdownFile,
      })
      currentSession = session
    } catch (error) {
      // WHY: a teardown or a mount that failed half-way can leave an
      // editor or a toolbar behind. Both roots hold only session-owned
      // elements, so emptying them keeps the rule "one session in
      // `#editor-root` at a time" true for the next switch.
      editorRoot.replaceChildren()
      toolbarRoot.replaceChildren()
      throw error
    }
    appAlert.clear()
    sidebar.setCurrent(id)
    if (pushHistory) history.pushState(null, "", urlWithRoom(id))
  }

  // The one entry point for a document switch from outside the queue.
  // It never rejects: a failure shows in the alert instead. WHY never
  // reject: every caller (a sidebar click, the Back button, an import, the
  // first page load) has no better place to show a failure than the alert.
  async function openDocument(id: string, pushHistory: boolean, initialContent?: InitialContent): Promise<void> {
    try {
      // WHY an import switch is not skippable: the imported text exists
      // only in `initialContent`. A skipped import switch loses that text
      // for good, while a skipped plain switch loses nothing.
      await switchQueue.runSwitch(() => mountDocument(id, pushHistory, initialContent), initialContent === undefined)
    } catch (error) {
      appAlert.show(`Could not open the document. ${describeError(error)}`)
      console.error(`[x-editor] could not open document "${id}": ${describeError(error)}`)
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

  // Switches away from `removedId` to the newest other document, or to a
  // new empty one when no other document exists. Only a queued task calls
  // this, and only while `removedId` is the mounted document.
  async function mountNextDocumentAfter(removedId: string): Promise<void> {
    const [nextExisting] = documentIndex.list().filter((entry) => entry.id !== removedId)
    const nextId = nextExisting?.id ?? documentIndex.createDocument()
    await mountDocument(nextId, true)
  }

  // Never rejects, for the same reason as `openDocument`: a failure shows
  // in the alert.
  async function deleteDocument(id: string): Promise<void> {
    try {
      await switchQueue.run(async () => {
        if (currentSession?.room === id) await mountNextDocumentAfter(id)

        documentIndex.deleteDocument(id)
        // Best-effort: section 2.5 requires the index entry to go first and
        // the hub call second, and offline-first (part 3) requires that an
        // unreachable hub never blocks that local removal. See
        // `workspace/hub-http.ts` for the known gap this leaves when the hub
        // is offline at the moment of deletion.
        void deleteRoomOnHub(documentIndex.syncClient.getHubUrl(), id)
      })
    } catch (error) {
      appAlert.show(`Could not delete the document. ${describeError(error)}`)
      console.error(`[x-editor] could not delete document "${id}": ${describeError(error)}`)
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
      await switchQueue.run(async () => {
        if (currentSession?.room === id) await mountNextDocumentAfter(id)
      })
    } catch (error) {
      appAlert.show(`A document was deleted, and the next document could not open. ${describeError(error)}`)
      console.error(`[x-editor] could not switch away from deleted document "${id}": ${describeError(error)}`)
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
      console.error(`[x-editor] could not clear the local copy of deleted document "${id}": ${describeError(error)}`)
    }
  }

  documentIndex.onDocumentsRemoved((ids) => {
    for (const id of ids) void removeLocalCopy(id)
  })

  const sidebar = createSidebar({
    root: sidebarRoot,
    documentIndex,
    onOpen: (id) => void openDocument(id, true),
    onDelete: (id) => void deleteDocument(id),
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

  // Section 2.4: "Support the browser Back button through a popstate
  // listener." A reserved or absent room in the new URL is left alone
  // instead of opened, because neither one names an openable document.
  window.addEventListener("popstate", () => {
    const room = getRoomParamFromUrl()
    if (!room || isReservedRoomName(room)) return
    void openDocument(room, false)
  })

  function resolveInitialRoom(): string {
    const urlRoom = getRoomParamFromUrl()
    if (urlRoom && !isReservedRoomName(urlRoom)) return urlRoom
    const [newest] = documentIndex.list()
    if (newest) return newest.id
    return documentIndex.createDocument()
  }

  const initialRoom = resolveInitialRoom()
  await openDocument(initialRoom, false)
  // `replaceState`, not `pushState`: the page has not navigated yet, so
  // recording a new Back-button entry here would let Back do nothing on
  // its first press. This only keeps a reload or a copied link pointed at
  // the same document `resolveInitialRoom` just picked.
  history.replaceState(null, "", urlWithRoom(initialRoom))

  if (isDiagnosticsRequested()) {
    // Round 18, part 2.7: a dynamic `import()`, because only a diagnostics
    // run (`?diagnostics=1`) needs this panel. A normal page load never
    // downloads or parses it.
    try {
      const { mountDiagnosticsPanel } = await import("./diagnostics/diagnostics-panel")
      mountDiagnosticsPanel(diagnosticsRoot)
    } catch (error) {
      appAlert.show(`Could not load the diagnostics panel. ${describeError(error)}`)
      console.error(`[x-editor] could not load the diagnostics panel: ${describeError(error)}`)
    }
  }
}

// WHY this catch: a failure before the first document opens, for example a
// missing mount element, used to reject with no handler. The page then
// stays blank with no reason anywhere. This line names the reason in the
// console, which is the only place left when the page itself did not build.
main().catch((error: unknown) => {
  console.error(`[x-editor] the editor could not start: ${describeError(error)}`)
})
