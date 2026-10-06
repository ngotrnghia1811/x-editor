import { editorViewCtx } from "@milkdown/kit/core"
import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx"
import { InputRule } from "@milkdown/kit/prose/inputrules"
import { TextSelection } from "@milkdown/kit/prose/state"
import { $inputRule, $useKeymap } from "@milkdown/kit/utils"
import { TOGGLE_BLOCK_NAME } from "../folding/fold-logic"
import { insertToggle, newToggle, toggleTitleBackspace, toggleTitleEnter } from "./toggle-commands"
import { toggleSchemaPlugins } from "./toggle-schema"

// Unit 28C: the keys and the typed rule of the toggle block.

// WHY priority 60: Enter and Backspace of Milkdown have the default
// priority 50, and these rules must run first. Each one returns false
// outside a toggle title, so the keys work as before everywhere else.
export const toggleKeymap = $useKeymap("xEditorToggleKeymap", {
  ToggleTitleEnter: {
    shortcuts: "Enter",
    priority: 60,
    command: () => toggleTitleEnter,
  },
  ToggleTitleBackspace: {
    shortcuts: "Backspace",
    priority: 60,
    command: () => toggleTitleBackspace,
  },
})

// The typed rule: ">> " at the start of an empty paragraph makes a toggle
// block. WHY ">> ": "> " makes a quote (Milkdown), and the quote rule needs
// one ">" only, so ">> " does not clash with it. The text after the caret
// becomes the title.
export const TOGGLE_INPUT_PATTERN = /^>>\s$/

export const toggleInputRule = $inputRule(
  () =>
    new InputRule(TOGGLE_INPUT_PATTERN, (state, _match, start, end) => {
      const $start = state.doc.resolve(start)
      const paragraph = $start.parent
      if (paragraph.type.name !== "paragraph" || $start.parentOffset !== 0) return null
      const parentDepth = $start.depth - 1
      const index = $start.index(parentDepth)
      const container = $start.node(parentDepth)
      const toggleType = state.schema.nodes[TOGGLE_BLOCK_NAME]
      if (!toggleType || !container.canReplaceWith(index, index + 1, toggleType)) return null
      const rest = paragraph.textBetween(end - start, paragraph.content.size)
      const toggle = newToggle(state, rest)
      if (!toggle) return null
      const at = $start.before()
      const tr = state.tr.replaceWith(at, at + paragraph.nodeSize, toggle)
      tr.setSelection(TextSelection.create(tr.doc, at + 2))
      return tr
    }),
)

// The slash menu item and the palette command call this.
export function insertToggleBlock(ctx: Ctx): boolean {
  const view = ctx.get(editorViewCtx)
  const done = insertToggle(view.state, (tr) => view.dispatch(tr))
  if (done) view.focus()
  return done
}

// The icon of the slash menu item: a triangle that points right and three
// lines, in the 24 px box of the Crepe icons.
export const TOGGLE_MENU_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M4 6.5 9 10 4 13.5Z" />
    <path d="M11 9h9v2h-9zM11 14h9v2h-9zM11 18h6v2h-6z" />
  </svg>
`

export const togglePlugins: MilkdownPlugin[] = [...toggleSchemaPlugins, toggleKeymap, toggleInputRule].flat()
