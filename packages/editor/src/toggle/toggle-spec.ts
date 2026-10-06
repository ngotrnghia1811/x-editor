import type { NodeSpec } from "@milkdown/kit/prose/model"
import { TOGGLE_TITLE_NAME } from "../folding/fold-logic"

// Unit 28C: the node specs of the toggle block (`toggle-schema.ts`), with
// no Milkdown parts, so `tests/toggle-sync.test.ts` builds the same schema
// under plain Node.
export const TOGGLE_TITLE_SPEC: NodeSpec = {
  content: "text*",
  marks: "",
  defining: true,
  // WHY isolating: a Delete at the end of the block above, or a Backspace at
  // the start of the title, must not join the title with another block.
  // `toggle-commands.ts` gives the Backspace its own rule.
  isolating: true,
  parseDOM: [{ tag: "div[data-type='toggle-title']" }, { tag: "summary" }],
  toDOM: () => ["div", { "data-type": "toggle-title", class: "x-toggle-title" }, 0],
}

export const TOGGLE_BLOCK_SPEC: NodeSpec = {
  group: "block",
  content: `${TOGGLE_TITLE_NAME} block+`,
  defining: true,
  parseDOM: [{ tag: "div[data-type='toggle']" }, { tag: "details" }],
  toDOM: () => ["div", { "data-type": "toggle", class: "x-toggle" }, 0],
}
