import "@milkdown/kit/prose/view/style/prosemirror.css"
import "@milkdown/kit/prose/tables/style/tables.css"
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css"
import "@milkdown/crepe/theme/classic.css"
import "./style.css"
import "./toolbar/toolbar.css"
import "./code-block/code-block.css"
import "./diagnostics/diagnostics-panel.css"

import { enhanceCodeBlockCopyButtons } from "./code-block/copy-button-enhancer"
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

  // The prototype starts from an empty document. Crepe's own Placeholder
  // feature (on by default) shows hint text until the user types.
  const { theme, body } = extractFrontmatter("")
  const themeState = new ThemeState(theme && isThemeName(theme) ? theme : "default")
  applyThemeToDocument(themeState.get())
  themeState.subscribe(applyThemeToDocument)

  const crepe = createEditor({ root: editorRoot, defaultValue: body })
  await crepe.create()

  const toolbar = createToolbar({ ctx: crepe.editor.ctx, themeState })
  toolbarRoot.appendChild(toolbar.element)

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
