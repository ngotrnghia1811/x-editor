import { Crepe } from "@milkdown/crepe"
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core"
import { uploadConfig } from "@milkdown/kit/plugin/upload"
import { collab } from "@milkdown/plugin-collab"
import { codeMirrorFeatureConfig } from "../code-block/code-mirror-config"
import { findReplacePlugin } from "../find-replace/find-replace-plugin"
import { highlightMarkPlugins } from "../markdown/highlight-mark"
import { addColorStringifyHandlers, colorMarkPlugins } from "../markdown/color-marks"
import { addMathStringifyHandlers, mathMarkdownPlugins } from "../markdown/math-markdown"
import { plainEmptyLineParagraphSchema } from "../markdown/plain-empty-lines"
import { normalizeTrailingBreakPlugins } from "../markdown/normalize-trailing-break-plugin"
import { taskListPlugins } from "../markdown/task-list"
import { getHostSpellingBridge } from "../spelling/host-spelling-bridge"
import { extraShortcutsPlugins } from "./extra-keymap"
import { imageRefusalPlugin } from "./image-refusal"
import { insertImageWithForm } from "./link-image-actions"
import { createImageDisplayUrl } from "../images/image-display"
import { imageLinkMigrationPlugin } from "../images/image-link-plugin"
import { imageWidthSchema, remarkImgTagPlugin } from "../images/image-markdown"
import { imageViewPlugins, type ImageHost } from "../images/image-view"
import { documentLinkPlugins, type DocumentLinkHost } from "../links/document-links-plugin"
import { documentLinkSchema } from "../links/link-schema"
import { linkOpenPlugin } from "../links/link-open-plugin"
import { keepTagStarts, type TextHandler } from "../tags/tag-markdown"
import { tagAtCursor, tagPlugins, tagSuggestKey, type TagHost } from "../tags/tag-plugin"
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core"
import { insertMathBlockCommand, MATH_MENU_ICON } from "../markdown/math-commands"
import type { EditorView } from "@milkdown/kit/prose/view"
import { clearTextInCurrentBlockCommand, inlineCodeAttr } from "@milkdown/kit/preset/commonmark"
import { foldPlugins, type FoldHost } from "../folding/fold-plugin"
import { insertToggleBlock, TOGGLE_MENU_ICON, togglePlugins } from "../toggle/toggle-plugin"
import { addToggleStringifyHandler } from "../toggle/toggle-schema"
// Unit 36A: the column layout.
import { columnsMenuIcon, columnsPlugins, insertColumnsBlock } from "../columns/columns-plugin"
import { addColumnsStringifyHandler } from "../columns/columns-schema"

// The icon of the slash menu item "Image". The same picture as the Crepe item.
const IMAGE_MENU_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/></svg>'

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
  // Unit 35A: the facts of the page for the images and the links to dropped
  // files (`../images/`). With no value, an image shows with the display
  // rules of the page and the hidden state of no document.
  images?: CreateEditorImages
}

export interface CreateEditorImages extends Partial<ImageHost> {
  // Opens a link to a dropped file, or shows the message of the refusal.
  openFile?: (path: string) => void
  // Desktop app only: a pasted image file goes to the images folder. With no
  // value, a pasted image file is refused with the message of unit 24A.
  pasteImages?: (files: File[], view: EditorView) => void
}

// Section 3.3 forbids any inline mark the fidelity contract does not name.
// Crepe's selection bubble Toolbar and its disabled-by-default TopBar both
// carry a math (Latex) icon and, on TopBar, an AI icon, neither of which
// section 3 allows, so both features stay off along with AI itself.
// `packages/editor/src/toolbar` builds the one persistent toolbar section
// 5.1 requires, calling these same Milkdown commands.
//
// Unit 37C (Q-A 25.5): the Latex feature is on. It reads `$x^2$` as an
// inline math and `$$ ... $$` as a block (ADR 0001, Decision 5, amended
// 2026-11-25). The Toolbar and TopBar of Crepe stay off, so their math icon
// does not show. `../markdown/math-markdown.ts` keeps a dollar amount as
// plain text.
export function createEditor(options: CreateEditorOptions): Crepe {
  const crepe = new Crepe({
    root: options.root,
    defaultValue: options.defaultValue,
    features: {
      [Crepe.Feature.Toolbar]: false,
      [Crepe.Feature.TopBar]: false,
      [Crepe.Feature.AI]: false,
      // Unit 35A: x-editor draws its own image (`../images/image-view.ts`).
      // The Crepe block keeps the alt text out of the file (it stores a
      // height ratio there) and has no width.
      [Crepe.Feature.ImageBlock]: false,
    },
    featureConfigs: {
      [Crepe.Feature.CodeMirror]: codeMirrorFeatureConfig,
      // Unit 27A: the handle moves left of the line numbers
      // (`line-numbers/line-numbers-logic.ts`, `blockHandleOffset`).
      // Unit 28C: the slash menu, which the "+" of the block handle opens
      // too, gets "Toggle" in its Advanced group.
      [Crepe.Feature.BlockEdit]: {
        ...(options.blockHandleOffset ? { blockHandle: { getOffset: options.blockHandleOffset } } : {}),
        // Unit 37C: the "Math" item of Crepe adds the block after the line, and
        // the caret then sits in the next paragraph. The item below turns the
        // empty line into the block, as the "Code" item does, so typing goes in.
        advancedGroup: { math: null },
        buildMenu: (builder) => {
          builder.getGroup("advanced").addItem("math", {
            label: "Math",
            icon: MATH_MENU_ICON,
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key)
              const view = ctx.get(editorViewCtx)
              insertMathBlockCommand(view.state, view.dispatch)
            },
          })
          // Unit 35A: the "Image" item of Crepe went with its image block.
          // This item asks for an address, as the toolbar button does.
          builder.getGroup("advanced").addItem("image", {
            label: "Image",
            icon: IMAGE_MENU_ICON,
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key)
              insertImageWithForm(ctx)
            },
          })
          builder.getGroup("advanced").addItem("toggle", {
            label: "Toggle",
            icon: TOGGLE_MENU_ICON,
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key)
              insertToggleBlock(ctx)
            },
          })
          // Unit 38J (Q-A 38.4): a toggle with a heading as its title.
          for (const level of [1, 2, 3]) {
            builder.getGroup("advanced").addItem(`toggleHeading${level}`, {
              label: `Toggle heading ${level}`,
              icon: TOGGLE_MENU_ICON,
              onRun: (ctx) => {
                ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key)
                insertToggleBlock(ctx, level)
              },
            })
          }
          // Unit 36A (Q-A 24.3): "2 columns", "3 columns", "4 columns".
          for (const count of [2, 3, 4]) {
            builder.getGroup("advanced").addItem(`columns${count}`, {
              label: `${count} columns`,
              icon: columnsMenuIcon(count),
              onRun: (ctx) => {
                ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key)
                insertColumnsBlock(ctx, count)
              },
            })
          }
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

  // Unit 37C: a `$` of a plain text keeps no backslash, and a math writes
  // `$x$` (`../markdown/math-markdown.ts`).
  crepe.editor.config(addMathStringifyHandlers)

  // Unit 36A: the column layout writes the markers `<!-- columns -->`,
  // `<!-- column NN% -->`, and `<!-- /columns -->` in the Markdown.
  crepe.editor.config(addColumnsStringifyHandler)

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
    // Unit 36A: the column layout, after the toggle (a toggle can sit in a column).
    .use(columnsPlugins)
    .use(foldPlugins(options.folds ?? null))
    .use(highlightMarkPlugins)
    // Unit 30D: text colour and background colour, after the highlight, so
    // a colour span draws inside a link and a highlight.
    .use(colorMarkPlugins)
    // Unit 37C: after the Latex feature of Crepe, which is loaded when
    // `Crepe` is made. These plugins change what it added.
    .use(mathMarkdownPlugins)
    .use(normalizeTrailingBreakPlugins)
    .use(taskListPlugins)
    .use(extraShortcutsPlugins)
    .use(findReplacePlugin)
    // Unit 35A: the `image` node with a width, the strict `<img width>` read,
    // and the views (picture, resize handle, hide button). Before the
    // refusal plugin, so a pasted image can go to the images folder.
    .use(imageWidthSchema)
    .use(remarkImgTagPlugin)
    .use(
      imageViewPlugins({
        documentId: options.images?.documentId ?? (() => null),
        displayUrl: options.images?.displayUrl ?? createImageDisplayUrl(),
        ...(options.images?.notify ? { notify: options.images.notify } : {}),
      }),
    )
    // Unit 38I: a link mark on a lone picture becomes its `href` attribute.
    .use(imageLinkMigrationPlugin)
    .use(imageRefusalPlugin(options.onImageRefused, options.images?.pasteImages))
    // Unit 28A: Cmd+click (Ctrl+click) opens a link of any kind, and an
    // "Open" button shows at a link at the caret, for a touch screen.
    .use(
      linkOpenPlugin(
        // Unit 35A: a link to a dropped file opens through `images.openFile`.
        {
          openDocument: (id) => options.documentLinks?.openLink(id),
          ...(options.images?.openFile ? { openFile: options.images.openFile } : {}),
        },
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
