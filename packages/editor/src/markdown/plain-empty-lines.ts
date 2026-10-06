import type { Node as ProseNode } from "@milkdown/kit/prose/model"
import { paragraphSchema } from "@milkdown/kit/preset/commonmark"

// Unit 28A: the bug "<br />" in the Markdown of x-editor. The paragraph of
// `@milkdown/preset-commonmark` writes an empty paragraph as the HTML line
// "<br />" (`node/paragraph.ts`, `toMarkdown`, when the plugin
// `remarkPreserveEmptyLine` is in use, which Crepe adds). The user chose:
// Export, Copy, and the Markdown source write a plain empty line in place of
// "<br />", and a run of empty lines becomes one blank line, the way
// standard Markdown stores them.
//
// The rule: the serializer writes nothing for an empty paragraph. Markdown
// puts one blank line between two blocks, so one empty paragraph or ten of
// them between two blocks give one blank line. An empty list item stays as
// its marker ("-"), and an empty quote stays as ">".
//
// What does not change:
// - The Yjs document keeps every empty paragraph. Only the Markdown text
//   changes.
// - The parser keeps `remarkPreserveEmptyLine`, so a file with "<br />"
//   lines still opens with empty paragraphs.
// - The search text, the version preview, and the template copy read the
//   Yjs document, not the Markdown, so they do not change.
//
// The Milkdown serializer runs for Export, the Markdown source, its Copy
// button, and the plain text that a copy out of the editor puts on the
// clipboard (`@milkdown/plugin-clipboard`, `clipboardTextSerializer`). A
// paste inside x-editor reads the HTML of the clipboard, so it keeps the
// empty lines.

// The `toMarkdown` runner of a node, in the form of `@milkdown/transformer`.
export type MarkdownRunner<State> = (state: State, node: ProseNode) => void

// The part of `SerializerState` of `@milkdown/transformer` that the rule
// reads: the open Markdown node, at the top of its stack.
export interface SerializerStack {
  top(): { children?: unknown[] } | undefined
}

// Wraps the paragraph runner: an empty paragraph gives no Markdown node.
// No DOM code here, so `tests/plain-empty-lines.test.ts` runs it with the
// real serializer of Milkdown under plain Node.
//
// WHY the empty list of children: a document with only empty paragraphs
// gave a root node with no list of children at all, and remark threw
// "Cannot read properties of undefined (reading 'some')". The copy of a
// selection of empty lines takes the same path.
export function skipEmptyParagraph<State extends SerializerStack>(runner: MarkdownRunner<State>): MarkdownRunner<State> {
  return (state, node) => {
    if (node.content.size > 0) {
      runner(state, node)
      return
    }
    const parent = state.top()
    if (parent && !parent.children) parent.children = []
  }
}

// The paragraph node of Milkdown with the rule above. WHY `extendSchema`:
// the new plugin has the same id, "paragraph", so it replaces the node in
// its place in the schema, the same way as `links/link-schema.ts`.
export const plainEmptyLineParagraphSchema = paragraphSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx)
  return {
    ...base,
    toMarkdown: {
      ...base.toMarkdown,
      runner: skipEmptyParagraph(base.toMarkdown.runner),
    },
  }
})
