import { Crepe } from "@milkdown/crepe"
import { uploadConfig } from "@milkdown/kit/plugin/upload"
import { collab } from "@milkdown/plugin-collab"
import { codeMirrorFeatureConfig } from "../code-block/code-mirror-config"
import { findReplacePlugin } from "../find-replace/find-replace-plugin"
import { highlightMarkPlugins } from "../markdown/highlight-mark"
import { normalizeTrailingBreakPlugins } from "../markdown/normalize-trailing-break-plugin"
import { taskListPlugins } from "../markdown/task-list"
import { extraShortcutsPlugins } from "./extra-keymap"
import { imageRefusalPlugin, refuseImageUpload } from "./image-refusal"

export interface CreateEditorOptions {
  root: HTMLElement
  defaultValue: string
  // Unit 24A, W1: runs when the editor refuses an image file
  // (`./image-refusal.ts`), so the caller can show the message.
  onImageRefused: () => void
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
      // Unit 24A, W1: the "Upload file" button of an image block and of an
      // inline image. The default makes a `blob:` link.
      [Crepe.Feature.ImageBlock]: { onUpload: refuseImageUpload(options.onImageRefused) },
    },
  })

  // Unit 24A, W1: a backstop behind `imageRefusalPlugin`. Crepe sets its own
  // uploader in its constructor, and this later `config` replaces it. The
  // uploader of Crepe calls the `onUpload` above, which gives an empty link,
  // so an image block with no link would appear. This uploader adds nothing.
  crepe.editor.config((ctx) => {
    ctx.update(uploadConfig.key, (previous) => ({
      ...previous,
      uploader: () => {
        options.onImageRefused()
        return Promise.resolve([])
      },
    }))
  })

  // `collab` only registers the plugin. `../collab/setup-collab.ts` binds
  // the Yjs document and connects it, once the sync client exists.
  crepe.editor
    .use(highlightMarkPlugins)
    .use(normalizeTrailingBreakPlugins)
    .use(taskListPlugins)
    .use(extraShortcutsPlugins)
    .use(findReplacePlugin)
    .use(imageRefusalPlugin(options.onImageRefused))
    .use(collab)

  return crepe
}
