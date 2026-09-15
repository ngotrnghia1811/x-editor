import type { Root } from "mdast"
import type { Plugin } from "unified"
import { visit } from "unist-util-visit"

// WHY: remark-stringify writes a trailing break at the end of a paragraph as
// a backslash plus a newline. remark-parse then reads that text back as a
// literal backslash character. The remark maintainer calls the input tree
// invalid and declines to fix it. Shift+Enter at the end of a paragraph in
// Milkdown produces exactly this tree shape, so the fix runs on every
// serialise: drop a trailing break before remark-stringify ever sees it.
export const stripTrailingParagraphBreak: Plugin<[], Root> = () => {
  return (tree: Root): void => {
    visit(tree, "paragraph", (node) => {
      const children = node.children
      const last = children.at(-1)
      if (last && last.type === "break") {
        children.pop()
      }
    })
  }
}
