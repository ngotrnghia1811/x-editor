import type { Node } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import * as Y from "yjs"
import { applyBlockEdits, blockEdits } from "../src/view-mode/block-apply"
import { applyTextChanges } from "../src/view-mode/text-merge"
import type { SourceSyncHost } from "../src/view-mode/source-sync"
import { testSchema } from "./pm-test-schema"

// Unit 28B: a small Markdown dialect over `testSchema` for the tests of the
// source link, with no Milkdown editor (the tests run under plain Node).
// "# text" is a heading, any other block is a paragraph, and a blank line
// ends a block. The standard form writes one space after "#", so "#   x"
// becomes "# x", the same kind of rewrite as "* item" to "- item" in the
// real editor. This file's name does not match `*.test.ts`.

export function parseToy(markdown: string): Node {
  const blocks = markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => {
      const heading = /^#\s+(.*)$/s.exec(block)
      if (heading) return testSchema.nodes["heading"]!.create({ level: 1 }, heading[1] ? testSchema.text(heading[1]) : null)
      return testSchema.nodes["paragraph"]!.create(null, testSchema.text(block))
    })
  return testSchema.nodes["doc"]!.create(null, blocks.length > 0 ? blocks : [testSchema.nodes["paragraph"]!.create()])
}

export function serializeToy(doc: Node): string {
  const blocks: string[] = []
  doc.forEach((node) => {
    if (node.content.size === 0) return
    blocks.push(node.type.name === "heading" ? `# ${node.textContent}` : node.textContent)
  })
  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : ""
}

export function fragmentOf(doc: Y.Doc): Y.XmlFragment {
  return doc.getXmlFragment("prosemirror")
}

export function readDoc(doc: Y.Doc): Node {
  return yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), testSchema)
}

// Writes `next` into the Yjs document the way `ySyncPlugin` writes a local
// edit: `updateYFragment` with the `ySyncPluginKey` origin. `addToHistory`
// goes into the transaction meta, the same as the real plugin.
export function writeDoc(doc: Y.Doc, next: Node, addToHistory = true): void {
  doc.transact((tr) => {
    tr.meta.set("addToHistory", addToHistory)
    updateYFragment(doc, fragmentOf(doc), next, { mapping: new Map(), isOMark: new Map() })
  }, ySyncPluginKey)
}

// Sends every update of `from` that `to` lacks.
export function syncDocs(from: Y.Doc, to: Y.Doc): void {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)))
}

// A source host over one Y.Doc. `source` stands in for the text of the
// CodeMirror editor.
export interface ToyHost extends SourceSyncHost {
  source: string
  // The number of whole-document replaces. The apply rule must keep it 0.
  writes: number
  // Types into the source, the same as a user.
  type(next: string): void
  // The caret is in the source. The tests set it.
  focused: boolean
}

export function toyHost(doc: Y.Doc, options: { replaceWholeDocument?: boolean } = {}): ToyHost {
  const host: ToyHost = {
    source: "",
    writes: 0,
    focused: false,
    type(next: string) {
      host.source = next
    },
    readDocument: () => serializeToy(readDoc(doc)),
    applySource(markdown) {
      const current = readDoc(doc)
      const next = parseToy(markdown)
      if (options.replaceWholeDocument) {
        // The rule that the unit forbids: a new fragment for the whole
        // document.
        doc.transact(() => {
          const fragment = fragmentOf(doc)
          fragment.delete(0, fragment.length)
        }, ySyncPluginKey)
        writeDoc(doc, next, false)
      } else {
        const tr = EditorState.create({ doc: current }).tr
        applyBlockEdits(tr, blockEdits(current, next))
        if (tr.docChanged) writeDoc(doc, tr.doc, false)
      }
      return serializeToy(readDoc(doc))
    },
    readSource: () => host.source,
    writeSource(changes) {
      host.source = applyTextChanges(host.source, changes)
    },
    isComposing: () => false,
    hasFocus: () => host.focused,
  }
  return host
}
