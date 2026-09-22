import "@milkdown/kit/prose/view/style/prosemirror.css"
import "@milkdown/kit/prose/tables/style/tables.css"
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css"
import "@milkdown/crepe/theme/classic.css"
import "./style.css"
import "./toolbar/toolbar.css"
import "./code-block/code-block.css"
import "./diagnostics/diagnostics-panel.css"
import "./collab/connection-panel.css"
import "./collab/live-cursors.css"
import "./sidebar/sidebar.css"
import "./file-transfer/file-transfer.css"
import "./find-replace/find-replace.css"
import "./word-count/word-count.css"
import "./outline/outline.css"

import { getRoomParamFromUrl, isReservedRoomName, urlWithRoom } from "./collab/room"
import { isDiagnosticsRequested, mountDiagnosticsPanel } from "./diagnostics/diagnostics-panel"
import { createDocumentIndexClient } from "./documents/document-index"
import type { ImportedDocumentSeed } from "./file-transfer/file-transfer-controls"
import type { FrontmatterExtras } from "./markdown/frontmatter"
import { createOutlinePanel } from "./outline/outline-panel"
import { createSidebar } from "./sidebar/sidebar"
import type { ThemeName } from "./themes"
import { deleteRoomOnHub } from "./workspace/hub-http"
import { openDocumentSession, type DocumentSession } from "./workspace/document-session"

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) {
    throw new Error(`Missing required element #${id}`)
  }
  return element
}

async function main(): Promise<void> {
  const sidebarRoot = requireElement("sidebar-root")
  const toolbarRoot = requireElement("toolbar-root")
  const editorRoot = requireElement("editor-root")
  const diagnosticsRoot = requireElement("diagnostics-root")

  // Section 2.4: "Keep the index connection ALIVE across a switch." This
  // client is built once, here, and never destroyed by anything in this
  // file except a future full-page teardown this application does not
  // have today.
  const documentIndex = createDocumentIndexClient()
  await documentIndex.whenReady()

  let currentSession: DocumentSession | null = null
  // Counts every call to `openDocument`. A stale call compares its own
  // token against the current one after each `await` and stops instead of
  // mounting a second, unreferenced session, which is exactly how a
  // leaked `WebsocketProvider` happens when two switches overlap (section
  // 2.4's failure-mode list, and the Part 5 "switch 10 times" check).
  let switchToken = 0

  async function openDocument(
    id: string,
    pushHistory: boolean,
    initialContent?: { markdown: string; theme: ThemeName; frontmatterExtras?: FrontmatterExtras },
  ): Promise<void> {
    const token = ++switchToken
    const previous = currentSession
    currentSession = null
    if (previous) await previous.destroy()
    if (token !== switchToken) return

    const session = await openDocumentSession({
      room: id,
      toolbarRoot,
      editorRoot,
      documentIndex,
      outlinePanel,
      initialContent,
      onImportFile: importMarkdownFile,
    })
    if (token !== switchToken) {
      await session.destroy()
      return
    }

    currentSession = session
    sidebar.setCurrent(id)
    if (pushHistory) history.pushState(null, "", urlWithRoom(id))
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

  async function deleteDocument(id: string): Promise<void> {
    if (currentSession?.room === id) {
      const remaining = documentIndex.list().filter((entry) => entry.id !== id)
      const [nextExisting] = remaining
      const nextId = nextExisting?.id ?? documentIndex.createDocument()
      await openDocument(nextId, true)
    }

    documentIndex.deleteDocument(id)
    // Best-effort: section 2.5 requires the index entry to go first and
    // the hub call second, and offline-first (part 3) requires that an
    // unreachable hub never blocks that local removal. See
    // `workspace/hub-http.ts` for the known gap this leaves when the hub
    // is offline at the moment of deletion.
    void deleteRoomOnHub(documentIndex.syncClient.getHubUrl(), id)
  }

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
    mountDiagnosticsPanel(diagnosticsRoot)
  }
}

void main()
