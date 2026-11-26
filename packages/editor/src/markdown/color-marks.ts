import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx"
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core"
import { $markSchema, $node, $remark, $useKeymap } from "@milkdown/kit/utils"
import { APPLY_LAST_COLOR_SHORTCUT } from "../editor/shortcuts"
import { applyLastColorCommand, colorMarkSpec } from "./color-commands"
import { COLOR_MARK_NAMES, COLOR_MDAST_TYPES, colorSpanHandler, wrapColorSpans, type ColorKind } from "./color-logic"
import { openColorMark, planColorNesting, setNestingPlan, type NestingState } from "./color-nesting"
import { sizeMarkPlugins } from "./size-marks"
import { SIZE_MDAST_TYPE } from "./size-logic"

// Unit 30D: the two colour marks in the editor, in the shape of
// `highlight-mark.ts` (schema, command, keymap, remark plugin). The logic
// lives in `color-logic.ts` and `color-commands.ts`.

function colorMarkSchema(kind: ColorKind) {
  const markName = COLOR_MARK_NAMES[kind]
  const mdastType = COLOR_MDAST_TYPES[kind]
  return $markSchema(markName, () => ({
    ...colorMarkSpec(kind),
    parseMarkdown: {
      match: (node) => node.type === mdastType,
      runner: (state, node, markType) => {
        state.openMark(markType, { color: String(node["color"] ?? "") })
        state.next(node.children)
        state.closeMark(markType)
      },
    },
    toMarkdown: {
      match: (mark) => mark.type.name === markName,
      // Unit 31A: the marks that go on further than the colour open
      // outside the span (`color-nesting.ts`).
      runner: (state, mark, node) => {
        openColorMark(state as unknown as NestingState, mark, node, String(mark.attrs["color"]))
      },
    },
  }))
}

export const textColorSchema = colorMarkSchema("text")
export const backgroundColorSchema = colorMarkSchema("background")

// `../editor/shortcuts.ts` holds the key and the reason it was chosen.
export const colorKeymap = $useKeymap("colorKeymap", {
  ApplyLastColor: {
    shortcuts: APPLY_LAST_COLOR_SHORTCUT,
    command: () => applyLastColorCommand,
  },
})

// The parse: a colour span becomes one node (`color-logic.ts`).
export const remarkColorPlugin = $remark("remarkXEditorColor", () => () => (tree) => {
  wrapColorSpans(tree)
})

// The Markdown of the two marks for every serializer of the page: the
// save, Export, the Markdown source, and the plain text of a copy.
// `editor/create-editor.ts` runs it in a `config` step, the same way as the
// toggle block.
export function addColorStringifyHandlers(ctx: Ctx): void {
  ctx.update(remarkStringifyOptionsCtx, (previous) => ({
    ...previous,
    handlers: {
      ...previous.handlers,
      [COLOR_MDAST_TYPES.text]: colorSpanHandler as never,
      [COLOR_MDAST_TYPES.background]: colorSpanHandler as never,
      // Unit 37B: the size span uses the same handler.
      [SIZE_MDAST_TYPE]: colorSpanHandler as never,
    },
  }))
}

// Unit 31A: the doc node of `@milkdown/preset-commonmark` (`node/doc.ts`)
// with one more step in its `toMarkdown` runner: the facts of the colour
// spans for `color-nesting.ts`. WHY a new node with the same id: the doc
// of the preset is a plain `$node` with no `extendSchema`, and a node with
// the same id replaces it in its place in the schema, as in
// `plain-empty-lines.ts`.
export const colorNestingDocSchema = $node("doc", () => ({
  content: "block+",
  parseMarkdown: {
    match: ({ type }) => type === "root",
    runner: (state, node, type) => {
      state.injectRoot(node, type)
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "doc",
    runner: (state, node) => {
      setNestingPlan(state, planColorNesting(node))
      state.openNode("root")
      state.next(node.content)
    },
  },
}))

// Unit 37B: the size mark loads with the colour marks, because the remark
// transform, the handler, and the nesting rule are the same.
export const colorMarkPlugins: MilkdownPlugin[] = [textColorSchema, backgroundColorSchema, colorKeymap, remarkColorPlugin, colorNestingDocSchema, ...sizeMarkPlugins].flat()
