import type { MilkdownPlugin } from "@milkdown/kit/ctx"
import { $markSchema, $useKeymap } from "@milkdown/kit/utils"
import { SIZE_LARGER_SHORTCUT, SIZE_SMALLER_SHORTCUT } from "../editor/shortcuts"
import { openSizeMark, type NestingState } from "./color-nesting"
import { sizeMarkSpec, stepSizeCommand } from "./size-commands"
import { SIZE_MARK_NAME, SIZE_MDAST_TYPE } from "./size-logic"

// Unit 37B: the size mark in the editor, in the shape of `color-marks.ts`.
// The parse is the remark transform of `color-logic.ts` (`wrapColorSpans`
// makes the `xFontSize` node), and the save is its handler
// (`addColorStringifyHandlers` adds it). The order of the marks around the
// span is the rule of `color-nesting.ts`.

export const sizeMarkSchema = $markSchema(SIZE_MARK_NAME, () => ({
  ...sizeMarkSpec(),
  parseMarkdown: {
    match: (node) => node.type === SIZE_MDAST_TYPE,
    runner: (state, node, markType) => {
      state.openMark(markType, { size: Number(node["size"]) })
      state.next(node.children)
      state.closeMark(markType)
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === SIZE_MARK_NAME,
    runner: (state, mark, node) => {
      openSizeMark(state as unknown as NestingState, mark, node, Number(mark.attrs["size"]))
    },
  },
}))

// `../editor/shortcuts.ts` holds the keys and the reason they were chosen.
export const sizeKeymap = $useKeymap("sizeKeymap", {
  SizeLarger: {
    shortcuts: SIZE_LARGER_SHORTCUT,
    command: () => stepSizeCommand(1),
  },
  SizeSmaller: {
    shortcuts: SIZE_SMALLER_SHORTCUT,
    command: () => stepSizeCommand(-1),
  },
})

export const sizeMarkPlugins: MilkdownPlugin[] = [sizeMarkSchema, sizeKeymap].flat()
