import type { MilkdownPlugin } from "@milkdown/kit/ctx"
import { commandsCtx } from "@milkdown/kit/core"
import { markRule } from "@milkdown/kit/prose"
import { toggleMark } from "@milkdown/kit/prose/commands"
import type { RemarkPluginRaw } from "@milkdown/kit/transformer"
import {
  $command,
  $inputRule,
  $markAttr,
  $markSchema,
  $remark,
  $useKeymap,
} from "@milkdown/kit/utils"
import { remarkHighlightMark } from "remark-highlight-mark"
import { TOGGLE_HIGHLIGHT_SHORTCUT } from "../editor/shortcuts"

// The `==text==` token has no CommonMark or GFM equivalent, so Milkdown ships
// no built-in mark for it. This module adds one, following the exact shape
// of `@milkdown/preset-gfm`'s strikethrough mark (attr, schema, command,
// input rule, keymap), because that mark is the closest built-in precedent
// for a single-token inline mark with no attributes.

export const highlightAttr = $markAttr("highlight")

// Mark schema for highlight. `mark` is the semantic HTML element for
// highlighted text, matching how a browser and a screen reader treat it.
export const highlightSchema = $markSchema("highlight", (ctx) => ({
  parseDOM: [{ tag: "mark" }],
  toDOM: (mark) => ["mark", ctx.get(highlightAttr.key)(mark)],
  parseMarkdown: {
    match: (node) => node.type === "highlight",
    runner: (state, node, markType) => {
      state.openMark(markType)
      state.next(node.children)
      state.closeMark(markType)
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "highlight",
    runner: (state, mark) => {
      state.withMark(mark, "highlight")
    },
  },
}))

export const toggleHighlightCommand = $command("ToggleHighlight", (ctx) => () => {
  return toggleMark(highlightSchema.type(ctx))
})

// Input rule so typing `==text==` also produces the mark, matching the
// toolbar button and the typed-token behaviour of bold and strikethrough.
export const highlightInputRule = $inputRule((ctx) => {
  return markRule(/(?<!=)==([^=]+)==(?!=)$/, highlightSchema.type(ctx))
})

// `../editor/shortcuts.ts` holds the key and the reason it was chosen.
export const highlightKeymap = $useKeymap("highlightKeymap", {
  ToggleHighlight: {
    shortcuts: TOGGLE_HIGHLIGHT_SHORTCUT,
    command: (ctx) => {
      const commands = ctx.get(commandsCtx)
      return () => commands.call(toggleHighlightCommand.key)
    },
  },
})

// Wraps the `remark-highlight-mark` unified plugin so Milkdown's own
// internal remark pipeline parses and serialises `==text==`, instead of a
// second parser running only for this one token.
//
// `remark-highlight-mark`'s own `.d.ts` declares this plugin as the bare
// `Plugin` type, with no type arguments, even though its source JSDoc says
// it operates on `Root`. The cast below corrects that gap. It does not
// change runtime behaviour, only the type Milkdown's `$remark` sees.
export const remarkHighlightMarkPlugin = $remark(
  "remarkHighlightMark",
  () => remarkHighlightMark as RemarkPluginRaw<undefined>,
)

export const highlightMarkPlugins: MilkdownPlugin[] = [
  highlightAttr,
  highlightSchema,
  toggleHighlightCommand,
  highlightInputRule,
  highlightKeymap,
  remarkHighlightMarkPlugin,
].flat()
