import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model"

export const UNTITLED = "Untitled"

const HEADING_NODE_NAME = "heading"
const LEVEL_ONE = 1

// Section 2.6 of the brief: "When a document has no explicit title and its
// body starts with a level-1 heading, use that heading text as the title
// in the list." Takes the top-level ProseMirror `doc` node directly
// (`view.state.doc`, read in `workspace/document-session.ts`), not a live
// `EditorView`, so this stays a pure function this package's Node-only
// Vitest environment (`vite.config.ts`: `environment: "node"`, no DOM) can
// exercise with a schema-built `Node` and no browser.
export function deriveTitleFromDoc(doc: ProseMirrorNode): string {
  const first = doc.firstChild
  if (!first || first.type.name !== HEADING_NODE_NAME) return UNTITLED
  if (first.attrs["level"] !== LEVEL_ONE) return UNTITLED
  const text = first.textContent.trim()
  return text.length > 0 ? text : UNTITLED
}
