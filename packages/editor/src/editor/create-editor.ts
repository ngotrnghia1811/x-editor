import { Crepe } from "@milkdown/crepe"
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core"
import { uploadConfig } from "@milkdown/kit/plugin/upload"
import { collab } from "@milkdown/plugin-collab"
import { codeMirrorFeatureConfig } from "../code-block/code-mirror-config"
import { findReplacePlugin } from "../find-replace/find-replace-plugin"
import { highlightMarkPlugins } from "../markdown/highlight-mark"
import { addColorStringifyHandlers, colorMarkPlugins } from "../markdown/color-marks"
import { plainEmptyLineParagraphSchema } from "../markdown/plain-empty-lines"
import { normalizeTrailingBreakPlugins } from "../markdown/normalize-trailing-break-plugin"
import { taskListPlugins } from "../markdown/task-list"
import { getHostFilesBridge } from "../files/host-files-bridge"
import { getHostSpellingBridge } from "../spelling/host-spelling-bridge"
import { driveImageProxy } from "./drive-file-display"
import { extraShortcutsPlugins } from "./extra-keymap"
import { imageRefusalPlugin, refuseImageUpload } from "./image-refusal"
import { documentLinkPlugins, type DocumentLinkHost } from "../links/document-links-plugin"
import { documentLinkSchema } from "../links/link-schema"
import { linkOpenPlugin } from "../links/link-open-plugin"
import { keepTagStarts, type TextHandler } from "../tags/tag-markdown"
import { tagAtCursor, tagPlugins, tagSuggestKey, type TagHost } from "../tags/tag-plugin"
import { commandsCtx } from "@milkdown/kit/core"
import { clearTextInCurrentBlockCommand, inlineCodeAttr } from "@milkdown/kit/preset/commonmark"
import { foldPlugins, type FoldHost } from "../folding/fold-plugin"
import { insertToggleBlock, TOGGLE_MENU_ICON, togglePlugins } from "../toggle/toggle-plugin"
import { addToggleStringifyHandler } from "../toggle/toggle-schema"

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
  // Unit 28A, O3: the tag index of the page, for the autocomplete, and the
  // list of the documents with a tag (`tags/tag-plugin.ts`). With no host,
  // the tags still show as chips.
  tags?: TagHost
  // Unit 28C: the fold store of the open document on this machine
  // (`folding/fold-plugin.ts`). With no host, the folds last until the
  // editor closes.
  folds?: FoldHost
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
      // Unit 28C: the slash menu, which the "+" of the block handle opens
      // too, gets "Toggle" in its Advanced group.
      [Crepe.Feature.BlockEdit]: {
        ...(options.blockHandleOffset ? { blockHandle: { getOffset: options.blockHandleOffset } } : {}),
        buildMenu: (builder) => {
          builder.getGroup("advanced").addItem("toggle", {
            label: "Toggle",
            icon: TOGGLE_MENU_ICON,
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key)
              insertToggleBlock(ctx)
            },
          })
        },
      },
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

  // Unit 28A, O3: a tag at the start of a line stays `#tag` in the
  // Markdown, with no backslash (`tags/tag-markdown.ts`).
  crepe.editor.config((ctx) => {
    ctx.update(remarkStringifyOptionsCtx, (previous) => {
      const text = previous.handlers?.["text"] as TextHandler | undefined
      return text ? { ...previous, handlers: { ...previous.handlers, text: keepTagStarts(text) as never } } : previous
    })
  })

  // Unit 28C: the toggle block writes `<details><summary>` in the Markdown.
  crepe.editor.config(addToggleStringifyHandler)

  // Unit 30D: the colour marks write `<span style="...">` in the Markdown.
  crepe.editor.config(addColorStringifyHandlers)

  // Unit 28D, D2: the spellchecker of the desktop app skips inline code, so
  // a name in code shows no red line. A code block is a CodeMirror editor,
  // which sets `spellcheck="false"` on its own text. WHY the desktop app
  // only: the user chose that the iPad web app keeps the spellcheck of
  // iPadOS as it is.
  if (getHostSpellingBridge()) {
    crepe.editor.config((ctx) => {
      ctx.set(inlineCodeAttr.key, () => ({ spellcheck: "false" }))
    })
  }

  // `collab` only registers the plugin. `../collab/setup-collab.ts` binds
  // the Yjs document and connects it, once the sync client exists.
  crepe.editor
    // Unit 27C, W3: the link mark keeps a document address in the page.
    .use(documentLinkSchema)
    // Unit 28A: an empty paragraph gives a plain empty line in the
    // Markdown, not "<br />".
    .use(plainEmptyLineParagraphSchema)
    // Unit 28C: the toggle block, and the folds of this machine.
    .use(togglePlugins)
    .use(foldPlugins(options.folds ?? null))
    .use(highlightMarkPlugins)
    // Unit 30D: text colour and background colour, after the highlight, so
    // a colour span draws inside a link and a highlight.
    .use(colorMarkPlugins)
    .use(normalizeTrailingBreakPlugins)
    .use(taskListPlugins)
    .use(extraShortcutsPlugins)
    .use(findReplacePlugin)
    .use(imageRefusalPlugin(options.onImageRefused))
    // Unit 28A: Cmd+click (Ctrl+click) opens a link of any kind, and an
    // "Open" button shows at a link at the caret, for a touch screen.
    .use(
      linkOpenPlugin(
        options.documentLinks ? { openDocument: (id) => options.documentLinks?.openLink(id) } : null,
        // WHY no "Show" button while the autocomplete list is open: the
        // user types the tag then, and the list is the next step.
        options.tags ? { tagAt: (state) => (tagSuggestKey.getState(state) ? null : tagAtCursor(state)), showTag: (key) => options.tags?.showTag(key) } : null,
      ),
    )
    // Unit 28A, O3: tag chips, Cmd+click on a chip, and the autocomplete.
    .use(tagPlugins(options.tags ?? null))
    .use(options.documentLinks ? documentLinkPlugins(options.documentLinks) : [])
    .use(collab)

  return crepe
}
