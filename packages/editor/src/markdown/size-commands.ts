import type { Mark, MarkSpec, MarkType, Schema } from "@milkdown/kit/prose/model"
import type { Command, EditorState } from "@milkdown/kit/prose/state"
import { isValidSize, SIZE_DATA_ATTRIBUTE, SIZE_MARK_NAME, SIZE_REFERENCE, sizeFromCssValue, stepSize } from "./size-logic"

// Unit 37B: the ProseMirror part of the size mark, with no Milkdown context,
// so `tests/size-commands.test.ts` runs it with a plain schema.

// The schema part of the mark. `size` is a whole number of points from 8 to
// 72.
// - The editor draws a span with a data attribute and the inline style
//   `font-size: Npt`. WHY an inline style: the size does not depend on the
//   theme, and Print and Export as PDF keep it. The page allows inline
//   styles (`style-src 'unsafe-inline'`).
// - A paste from Google Docs or Typora reads `font-size` of any element
//   and keeps only a whole number of points from 8 to 72
//   (`sizeFromCssValue`).
// - `priority` 10 is below the colours (20 and 30) and below bold (50), so
//   the size span is the outermost span in the Markdown.
export function sizeMarkSpec(): MarkSpec & { priority: number } {
  return {
    priority: 10,
    attrs: { size: { default: SIZE_REFERENCE, validate: "number" } },
    parseDOM: [
      {
        tag: `span[${SIZE_DATA_ATTRIBUTE}]`,
        getAttrs: (dom: HTMLElement) => {
          const size = Number(dom.getAttribute(SIZE_DATA_ATTRIBUTE))
          return isValidSize(size) ? { size } : false
        },
      },
      {
        style: "font-size",
        getAttrs: (value: string) => {
          const size = sizeFromCssValue(value)
          return size === null ? false : { size }
        },
      },
    ],
    toDOM: (mark: Mark) => {
      const size = Number(mark.attrs["size"])
      return ["span", { [SIZE_DATA_ATTRIBUTE]: String(size), class: "x-font-size", style: `font-size: ${size}pt` }, 0]
    },
  }
}

export function sizeMarkType(schema: Schema): MarkType | null {
  return schema.marks[SIZE_MARK_NAME] ?? null
}

// Sets the size on the selection, or removes it with null ("Default"). On an
// empty selection, the size applies to the text typed next, like Bold.
export function setSizeCommand(size: number | null): Command {
  return (state, dispatch) => {
    const type = sizeMarkType(state.schema)
    if (!type || (size !== null && !isValidSize(size))) return false
    const { selection } = state
    if (selection.empty) {
      if (dispatch) dispatch(size === null ? state.tr.removeStoredMark(type) : state.tr.addStoredMark(type.create({ size })))
      return true
    }
    if (dispatch) {
      const tr = state.tr
      for (const range of selection.ranges) {
        const from = range.$from.pos
        const to = range.$to.pos
        if (size === null) tr.removeMark(from, to, type)
        else tr.addMark(from, to, type.create({ size }))
      }
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

export interface SizeAtSelection {
  // The size that all the text of the selection has, or null for the default
  // text and for a mix of sizes. The size box shows this.
  size: number | null
  // True when the selected text has more than one size (a size and no size
  // count as two).
  mixed: boolean
  // The size of the first text of the selection, or of the caret. The step
  // keys start here.
  first: number | null
}

function sizeOf(marks: readonly Mark[], type: MarkType): number | null {
  const mark = marks.find((candidate) => candidate.type === type)
  const size = mark ? Number(mark.attrs["size"]) : NaN
  return isValidSize(size) ? size : null
}

export function sizeAtSelection(state: EditorState): SizeAtSelection {
  const type = sizeMarkType(state.schema)
  if (!type) return { size: null, mixed: false, first: null }
  const { selection } = state
  if (selection.empty) {
    const size = sizeOf(state.storedMarks ?? selection.$from.marks(), type)
    return { size, mixed: false, first: size }
  }
  const sizes: Array<number | null> = []
  for (const range of selection.ranges) {
    state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node) => {
      if (node.isText) sizes.push(sizeOf(node.marks, type))
      return true
    })
  }
  const first = sizes[0] ?? null
  const mixed = sizes.some((size) => size !== first)
  return { size: mixed ? null : first, mixed, first }
}

// The command of the step keys: the next size of the list above or below
// the size of the first text. It returns true when the mark exists, also at
// the ends of the list, so the key does not reach the browser.
export function stepSizeCommand(direction: 1 | -1): Command {
  return (state, dispatch) => {
    if (!sizeMarkType(state.schema)) return false
    return setSizeCommand(stepSize(sizeAtSelection(state).first, direction))(state, dispatch)
  }
}
