import * as Y from "yjs"
import { META_MAP_NAME } from "../collab/theme-sync"
import { PROSEMIRROR_FRAGMENT_NAME } from "../search/plain-text"
import { placeholderMatches, type PlaceholderValues } from "./daily-note"

// Unit 27D, W2: the start state of a document that a template makes.
//
// WHY a copy of the Yjs content and not a Markdown round trip: the user
// asked that the copy keep every format of the template. A copy of the
// `Y.XmlFragment` keeps each node and each mark as the editor wrote it
// (headings, lists, task items, links, document links, code blocks with
// their language, tables, images, highlights), with no parse in between.
// The same `clone()` that the version restore uses
// (`history/version-body.ts`) makes new items, so the new document shares
// no Yjs history with the template.
//
// The `meta` map (the theme and the other front matter keys) goes along.
//
// Then each `{{date}}`, `{{time}}`, and `{{title}}` in the text gets its
// value, with the marks of the text around it. A placeholder that a mark
// splits (for example `{{da` bold and `te}}` plain) stays as it is.

// One `Y.XmlText`: replaces each placeholder inside one run of text with
// the same marks. From the end to the start, so each earlier offset stays
// right.
function fillText(text: Y.XmlText, values: PlaceholderValues): void {
  const delta = text.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>
  const edits: Array<{ at: number; length: number; value: string; attributes: Record<string, unknown> | undefined }> = []
  let offset = 0
  for (const op of delta) {
    if (typeof op.insert === "string") {
      for (const match of placeholderMatches(op.insert, values)) {
        edits.push({ at: offset + match.index, length: match.length, value: match.value, attributes: op.attributes })
      }
      offset += op.insert.length
    } else {
      offset += 1
    }
  }
  for (const edit of edits.reverse()) {
    text.delete(edit.at, edit.length)
    if (edit.value.length > 0) text.insert(edit.at, edit.value, edit.attributes ?? {})
  }
}

function fillNode(node: Y.XmlElement | Y.XmlText | Y.XmlFragment, values: PlaceholderValues): void {
  if (node instanceof Y.XmlText) {
    fillText(node, values)
    return
  }
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText || child instanceof Y.XmlElement) fillNode(child, values)
  }
}

// Copies the body and the `meta` map of `templateState` into a new
// `Y.Doc`, fills the placeholders, and returns the state of that new
// document. Throws when the state does not parse.
export function documentStateFromTemplate(templateState: Uint8Array, values: PlaceholderValues): Uint8Array {
  const source = new Y.Doc()
  const target = new Y.Doc()
  try {
    Y.applyUpdate(source, templateState)
    const copies = source
      .getXmlFragment(PROSEMIRROR_FRAGMENT_NAME)
      .toArray()
      .filter((node): node is Y.XmlElement | Y.XmlText => !(node instanceof Y.XmlHook))
      .map((node) => node.clone())
    const body = target.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME)
    const sourceMeta = source.getMap<unknown>(META_MAP_NAME)
    const targetMeta = target.getMap<unknown>(META_MAP_NAME)
    target.transact(() => {
      body.insert(0, copies)
      // Only plain JSON values. The editor writes a theme name and a plain
      // front matter object into `meta` (`collab/theme-sync.ts`,
      // `collab/frontmatter-sync.ts`), never a nested Yjs type.
      sourceMeta.forEach((value, key) => {
        if (!(value instanceof Y.AbstractType)) targetMeta.set(key, value)
      })
      fillNode(body, values)
    })
    return Y.encodeStateAsUpdate(target)
  } finally {
    source.destroy()
    target.destroy()
  }
}
