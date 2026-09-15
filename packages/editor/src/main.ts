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

import { createSyncClient } from "@x-editor/sync"
import { enhanceCodeBlockCopyButtons } from "./code-block/copy-button-enhancer"
import { createConnectionPanel } from "./collab/connection-panel"
import { getRoomFromUrl } from "./collab/room"
import { setupCollab } from "./collab/setup-collab"
import { createEditor } from "./editor/create-editor"
import { isDiagnosticsRequested, mountDiagnosticsPanel } from "./diagnostics/diagnostics-panel"
import { extractFrontmatter } from "./markdown/frontmatter"
import { applyThemeToDocument, isThemeName, ThemeState } from "./themes"
import { createToolbar } from "./toolbar/toolbar"

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) {
    throw new Error(`Missing required element #${id}`)
  }
  return element
}

async function main(): Promise<void> {
  const toolbarRoot = requireElement("toolbar-root")
  const editorRoot = requireElement("editor-root")
  const diagnosticsRoot = requireElement("diagnostics-root")

  const room = getRoomFromUrl()
  const syncClient = createSyncClient({ room })
  // Offline-first is a hard requirement: wait for the local IndexedDB copy
  // before the first render, so the editor never shows empty content that
  // IndexedDB was about to replace a moment later.
  await syncClient.whenIndexedDbSynced

  // The prototype starts from an empty document. Crepe's own Placeholder
  // feature (on by default) shows hint text until the user types. Once
  // `setupCollab` connects below, `ySyncPlugin` replaces this seed with
  // whatever the room already holds, from IndexedDB or from the hub.
  const { theme, body } = extractFrontmatter("")
  const themeState = new ThemeState(theme && isThemeName(theme) ? theme : "default")
  applyThemeToDocument(themeState.get())
  themeState.subscribe(applyThemeToDocument)

  const crepe = createEditor({ root: editorRoot, defaultValue: body })
  await crepe.create()
  await setupCollab(crepe, syncClient)

  const toolbar = createToolbar({ ctx: crepe.editor.ctx, themeState })
  toolbarRoot.appendChild(toolbar.element)

  const connectionPanel = createConnectionPanel(syncClient)
  toolbar.element.appendChild(connectionPanel.element)

  crepe.on((listenerApi) => {
    listenerApi.selectionUpdated(() => toolbar.refresh())
    listenerApi.updated(() => toolbar.refresh())
  })

  enhanceCodeBlockCopyButtons(editorRoot)

  if (isDiagnosticsRequested()) {
    mountDiagnosticsPanel(diagnosticsRoot)
  }
}

void main()
