import type { NodeSpec } from "@milkdown/kit/prose/model"
import { COLUMN_NODE_NAME, isValidWidth } from "./columns-logic"

// Unit 36A: the node specs of the column layout (`columns-schema.ts`), with
// no Milkdown parts, so the tests build the same schema under plain Node.

// The row. WHY `column_block+` and not `column_block{2,4}`: when the last
// block leaves a column, ProseMirror deletes the column. With a count in
// the content rule, the same step could delete the whole row, because a row
// with one column is not valid. The normaliser (`columns-commands.ts`) holds
// the rules of 2 to 4 columns and of no empty column instead.
export const COLUMNS_BLOCK_SPEC: NodeSpec = {
  group: "block",
  content: `${COLUMN_NODE_NAME}+`,
  defining: true,
  // WHY isolating: a Backspace at the start of a column, or a Delete at the
  // end of one, must not join the text with the column next to it.
  isolating: true,
  parseDOM: [{ tag: "div[data-type='columns']" }],
  toDOM: () => ["div", { "data-type": "columns", class: "x-columns" }, 0],
}

// One column. `width` is a whole percent, or null for an equal share. It
// syncs through Yjs as an attribute of the node (Q-A 24.4 b), so every Mac
// and the iPad show the same width.
export const COLUMN_BLOCK_SPEC: NodeSpec = {
  content: "block+",
  defining: true,
  isolating: true,
  attrs: { width: { default: null, validate: "number|null" } },
  parseDOM: [
    {
      tag: "div[data-type='column']",
      getAttrs: (dom: HTMLElement) => {
        const width = Number(dom.getAttribute("data-width"))
        return { width: isValidWidth(width) ? width : null }
      },
    },
  ],
  toDOM: (node) => {
    const width = node.attrs["width"]
    return isValidWidth(width) ? ["div", { "data-type": "column", class: "x-column", "data-width": String(width) }, 0] : ["div", { "data-type": "column", class: "x-column" }, 0]
  },
}
