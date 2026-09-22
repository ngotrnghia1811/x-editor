import { Crepe } from "@milkdown/crepe"
import { collab } from "@milkdown/plugin-collab"
import { codeMirrorFeatureConfig } from "../code-block/code-mirror-config"
import { findReplacePlugin } from "../find-replace/find-replace-plugin"
import { highlightMarkPlugins } from "../markdown/highlight-mark"
import { normalizeTrailingBreakPlugins } from "../markdown/normalize-trailing-break-plugin"
import { taskListPlugins } from "../markdown/task-list"
import { extraShortcutsPlugins } from "./extra-keymap"

export interface CreateEditorOptions {
  root: HTMLElement
  defaultValue: string
}

// Section 3.3 forbids any inline mark the fidelity contract does not name.
// Crepe's selection bubble Toolbar and its disabled-by-default TopBar both
// carry a math (Latex) icon and, on TopBar, an AI icon, neither of which
// section 3 allows, so both features stay off along with Latex and AI
// themselves. `packages/editor/src/toolbar` builds the one persistent
// toolbar section 5.1 requires, calling these same Milkdown commands.
export function createEditor(options: CreateEditorOptions): Crepe {
  const crepe = new Crepe({
    root: options.root,
    defaultValue: options.defaultValue,
    features: {
      [Crepe.Feature.Toolbar]: false,
      [Crepe.Feature.TopBar]: false,
      [Crepe.Feature.Latex]: false,
      [Crepe.Feature.AI]: false,
    },
    featureConfigs: {
      [Crepe.Feature.CodeMirror]: codeMirrorFeatureConfig,
    },
  })

  // `collab` only registers the plugin. `../collab/setup-collab.ts` binds
  // the Yjs document and connects it, once the sync client exists.
  crepe.editor
    .use(highlightMarkPlugins)
    .use(normalizeTrailingBreakPlugins)
    .use(taskListPlugins)
    .use(extraShortcutsPlugins)
    .use(findReplacePlugin)
    .use(collab)

  return crepe
}
