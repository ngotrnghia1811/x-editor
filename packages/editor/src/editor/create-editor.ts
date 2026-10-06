import { Crepe } from "@milkdown/crepe"
import { uploadConfig } from "@milkdown/kit/plugin/upload"
import { collab } from "@milkdown/plugin-collab"
import { codeMirrorFeatureConfig } from "../code-block/code-mirror-config"
import { findReplacePlugin } from "../find-replace/find-replace-plugin"
import { highlightMarkPlugins } from "../markdown/highlight-mark"
import { plainEmptyLineParagraphSchema } from "../markdown/plain-empty-lines"
import { normalizeTrailingBreakPlugins } from "../markdown/normalize-trailing-break-plugin"
import { taskListPlugins } from "../markdown/task-list"
import { getHostFilesBridge } from "../files/host-files-bridge"
import { driveImageProxy } from "./drive-file-display"
import { extraShortcutsPlugins } from "./extra-keymap"
import { imageRefusalPlugin, refuseImageUpload } from "./image-refusal"
import { documentLinkPlugins, type DocumentLinkHost } from "../links/document-links-plugin"
import { documentLinkSchema } from "../links/link-schema"
import { linkOpenPlugin } from "../links/link-open-plugin"

export interface CreateEditorOptions {
  root: HTMLElement
  defaultValue: string
  // Unit 24A, W1: runs when the editor refuses an image file
  // (`./image-refusal.ts`), so the caller can show the message.
  onImageRefused: () => void
  // Unit 27A: the distance in pixels from a block to Crepe's block handle,
  // read each time the handle shows. With no value, Crepe keeps its 16px.
  blockHandleOffset?: () => number
  // Unit 27C, W3: the facts of the page for the links between documents
  // (`links/document-links-plugin.ts`). With no host, a document link still
  // draws with its address, and nothing else happens on a click.
  documentLinks?: DocumentLinkHost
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
      // Unit 26B: `proxyDomURL` shows a Drive image of the Files table
      // through the desktop app (`./drive-file-display.ts`). The Markdown
      // keeps the Drive view address.
      [Crepe.Feature.ImageBlock]: {
        onUpload: refuseImageUpload(options.onImageRefused),
        proxyDomURL: driveImageProxy(() => getHostFilesBridge()),
      },
      // Unit 27A: the handle moves left of the line numbers
      // (`line-numbers/line-numbers-logic.ts`, `blockHandleOffset`).
      ...(options.blockHandleOffset ? { [Crepe.Feature.BlockEdit]: { blockHandle: { getOffset: options.blockHandleOffset } } } : {}),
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
    // Unit 27C, W3: the link mark keeps a document address in the page.
    .use(documentLinkSchema)
    // Unit 28A: an empty paragraph gives a plain empty line in the
    // Markdown, not "<br />".
    .use(plainEmptyLineParagraphSchema)
    .use(highlightMarkPlugins)
    .use(normalizeTrailingBreakPlugins)
    .use(taskListPlugins)
    .use(extraShortcutsPlugins)
    .use(findReplacePlugin)
    .use(imageRefusalPlugin(options.onImageRefused))
    // Unit 28A: Cmd+click (Ctrl+click) opens a link of any kind, and an
    // "Open" button shows at a link at the caret, for a touch screen.
    .use(linkOpenPlugin(options.documentLinks ? { openDocument: (id) => options.documentLinks?.openLink(id) } : null))
    .use(options.documentLinks ? documentLinkPlugins(options.documentLinks) : [])
    .use(collab)

  return crepe
}
