import { parserCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core"
import { linkSchema } from "@milkdown/kit/preset/commonmark"
import { EditorState } from "@milkdown/kit/prose/state"
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import * as Y from "yjs"
import { FRONTMATTER_META_KEY, readFrontmatterExtrasFromMeta, writeFrontmatterExtrasToMeta } from "../collab/frontmatter-sync"
import { getMetaMap, readThemeFromMeta, writeThemeToMeta } from "../collab/theme-sync"
import { createEditor } from "../editor/create-editor"
import { parseImportedMarkdown } from "../file-transfer/import-content"
import { readExportMarkdownOfDoc } from "../file-transfer/file-transfer-controls"
import { withoutDocumentLinks } from "../links/link-logic"
import { extractFrontmatter, type FrontmatterExtras } from "../markdown/frontmatter"
import { repairEscapedMath } from "../markdown/math-repair"
import { PROSEMIRROR_FRAGMENT_NAME } from "../search/plain-text"
import { isThemeName } from "../themes"
import { applyBlockEdits, blockEditsUnlessSame } from "../view-mode/block-apply"

// Unit 34C-2: the Markdown of the folder and the Yjs data of a document,
// with no open editor. A hidden Crepe editor, made with the same
// `createEditor` as the open document, gives the schema, the parser and the
// serializer. So a file that comes back follows the Markdown fidelity
// contract of an import, and the text of a document is its Export Markdown.
//
// WHY the editor is never in the page: it has no view on screen, and the
// tests of the page find the one open editor with `.ProseMirror`.

// The origin of the changes of a folder file in a `Y.Doc`.
export const FOLDER_CHANGE_ORIGIN = Symbol("x-editor folder change")

export interface FolderConverter {
  // The Export Markdown text of a document.
  markdownOf(doc: Y.Doc): string
  // Puts `markdown` into `doc` with the block apply of Source mode: only the
  // blocks that differ change. True when the document changed.
  applyMarkdown(doc: Y.Doc, markdown: string): boolean
  // The Yjs state of a new document from the text of a file, as an import
  // of that file makes it.
  newDocumentState(markdown: string): Uint8Array
  // Unit 38E: the number of escaped math runs of a document, with no change
  // (`markdown/math-repair.ts`).
  countMath(doc: Y.Doc): number
  // Unit 38E: writes each escaped math run of a document as math, in one
  // transaction, and gives the number of runs. 0 changes nothing.
  repairMath(doc: Y.Doc): number
  destroy(): Promise<void>
}

// The origin of the repair of escaped math in a `Y.Doc`.
export const MATH_REPAIR_ORIGIN = Symbol("x-editor math repair")

function sameExtras(a: FrontmatterExtras, b: FrontmatterExtras): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export async function createFolderConverter(): Promise<FolderConverter> {
  const root = document.createElement("div")
  const crepe = createEditor({ root, defaultValue: "", onImageRefused: () => undefined })
  await crepe.create()
  const ctx = crepe.editor.ctx

  function currentNode(doc: Y.Doc) {
    const schema = ctx.get(schemaCtx)
    const read = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), schema)
    return read.childCount > 0 ? read : (schema.topNodeType.createAndFill() ?? read)
  }

  return {
    markdownOf(doc) {
      return readExportMarkdownOfDoc(ctx, doc)
    },

    applyMarkdown(doc, markdown) {
      const { theme, body, extras } = extractFrontmatter(markdown)
      const current = currentNode(doc)
      const next = ctx.get(parserCtx)(body)
      // WHY the compare without the links between documents: the Export
      // Markdown has no such link, so a block with a link would always
      // differ. The links only add marks, so the positions stay the same,
      // and a block that the file did not change keeps its links.
      const edits = blockEditsUnlessSame(withoutDocumentLinks(current, linkSchema.type(ctx)), next, ctx.get(serializerCtx))
      const meta = getMetaMap(doc)
      const nextTheme = theme ?? "default"
      // An unknown theme name keeps the theme of now, as in Source mode.
      const themeChanges = isThemeName(nextTheme) && readThemeFromMeta(meta) !== nextTheme
      const extrasChange = !sameExtras(extras, readFrontmatterExtrasFromMeta(meta))
      if (edits.length === 0 && !themeChanges && !extrasChange) return false
      doc.transact(() => {
        if (edits.length > 0) {
          const tr = EditorState.create({ doc: current }).tr
          applyBlockEdits(tr, edits)
          // WHY a diff of the fragment and no new fragment: the diff keeps
          // every block that did not change, so an edit of another machine
          // in those blocks at the same time stays.
          updateYFragment(doc, doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), tr.doc, { mapping: new Map(), isOMark: new Map() })
        }
        if (themeChanges && isThemeName(nextTheme)) writeThemeToMeta(meta, nextTheme)
        if (extrasChange) {
          if (extras.entries.length === 0 && extras.themeIndex === null) meta.delete(FRONTMATTER_META_KEY)
          else meta.set(FRONTMATTER_META_KEY, extras)
        }
      }, FOLDER_CHANGE_ORIGIN)
      return true
    },

    newDocumentState(markdown) {
      const { theme, body, frontmatterExtras } = parseImportedMarkdown(markdown)
      const doc = new Y.Doc()
      try {
        const parsed = ctx.get(parserCtx)(body)
        doc.transact(() => {
          updateYFragment(doc, doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), parsed, { mapping: new Map(), isOMark: new Map() })
          const meta = getMetaMap(doc)
          writeThemeToMeta(meta, theme)
          writeFrontmatterExtrasToMeta(meta, frontmatterExtras)
        }, FOLDER_CHANGE_ORIGIN)
        return Y.encodeStateAsUpdate(doc)
      } finally {
        doc.destroy()
      }
    },

    countMath(doc) {
      return repairEscapedMath(currentNode(doc)).count
    },

    repairMath(doc) {
      const repair = repairEscapedMath(currentNode(doc))
      if (repair.count === 0) return 0
      doc.transact(() => {
        // WHY a diff of the fragment and no new fragment: the diff keeps each
        // block that did not change, so an edit of another machine in those
        // blocks at the same time stays, and a block keeps its Yjs identity.
        updateYFragment(doc, doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME), repair.doc, { mapping: new Map(), isOMark: new Map() })
      }, MATH_REPAIR_ORIGIN)
      return repair.count
    },

    async destroy() {
      await crepe.destroy()
    },
  }
}
