import type { Mark, MarkSpec, MarkType, Schema } from "@milkdown/kit/prose/model"
import type { Command, EditorState } from "@milkdown/kit/prose/state"
import {
  COLOR_DATA_ATTRIBUTES,
  COLOR_KINDS,
  COLOR_MARK_NAMES,
  colorFromCssValue,
  COLOR_CSS_PROPERTY,
  isColorName,
  LAST_COLOR_STORAGE_KEY,
  parseStoredPickedColor,
  serializePickedColor,
  type ColorKind,
  type ColorName,
  type PickedColor,
} from "./color-logic"

// Unit 30D: the ProseMirror part of the two colour marks, with no Milkdown
// context, so `tests/color-commands.test.ts` runs it with a plain schema.

// The schema part of each mark. `color` is one of the 9 names.
// - The editor draws a span with a data attribute, and `colors.css` gives
//   it the shade of the theme. WHY no inline style: the shade changes with
//   the theme, and a copy inside x-editor reads the data attribute back.
// - A paste from another app reads `color` and `background-color` of any
//   element, and keeps only the 9 names (`colorFromCssValue`).
// - `priority` orders the marks in the Markdown: a lower number opens
//   first. WHY below the 50 of bold and italic: the span goes outside them,
//   as in `<span style="color: blue">**bold**</span>`, and the text colour
//   goes outside the background colour.
export function colorMarkSpec(kind: ColorKind): MarkSpec & { priority: number } {
  const attribute = COLOR_DATA_ATTRIBUTES[kind]
  return {
    priority: kind === "text" ? 20 : 30,
    attrs: { color: { default: "gray", validate: "string" } },
    parseDOM: [
      {
        tag: `span[${attribute}]`,
        getAttrs: (dom: HTMLElement) => {
          const name = dom.getAttribute(attribute) ?? ""
          return isColorName(name) ? { color: name } : false
        },
      },
      {
        style: COLOR_CSS_PROPERTY[kind],
        getAttrs: (value: string) => {
          const name = colorFromCssValue(value)
          return name ? { color: name } : false
        },
      },
    ],
    toDOM: (mark: Mark) => ["span", { [attribute]: String(mark.attrs["color"]), class: kind === "text" ? "x-text-color" : "x-background-color" }, 0],
  }
}

export function colorMarkType(schema: Schema, kind: ColorKind): MarkType | null {
  return schema.marks[COLOR_MARK_NAMES[kind]] ?? null
}

// Sets the colour of `kind` on the selection, or removes it with null
// ("Default"). On an empty selection, the colour applies to the text typed
// next, like Bold. A code block takes no mark, and `addMark` skips it.
export function setColorCommand(kind: ColorKind, name: ColorName | null): Command {
  return (state, dispatch) => {
    const type = colorMarkType(state.schema, kind)
    if (!type) return false
    const { selection } = state
    if (selection.empty) {
      if (dispatch) {
        const tr = name ? state.tr.addStoredMark(type.create({ color: name })) : state.tr.removeStoredMark(type)
        dispatch(tr)
      }
      return true
    }
    if (dispatch) {
      const tr = state.tr
      for (const range of selection.ranges) {
        const from = range.$from.pos
        const to = range.$to.pos
        if (name) tr.addMark(from, to, type.create({ color: name }))
        else tr.removeMark(from, to, type)
      }
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

// The colour of each kind at the selection: the mark that the first text
// of the selection has, or the stored mark at the caret. The menu marks
// this entry as the current one.
export function colorsAtSelection(state: EditorState): Record<ColorKind, ColorName | null> {
  const result: Record<ColorKind, ColorName | null> = { text: null, background: null }
  const { selection } = state
  let marks: readonly Mark[] = state.storedMarks ?? selection.$from.marks()
  if (!selection.empty) {
    const found: { marks: readonly Mark[] | null } = { marks: null }
    state.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (found.marks === null && node.isText) found.marks = node.marks
      return found.marks === null
    })
    if (found.marks !== null) marks = found.marks
  }
  for (const kind of COLOR_KINDS) {
    const type = colorMarkType(state.schema, kind)
    const mark = type ? marks.find((candidate) => candidate.type === type) : undefined
    const name = mark ? String(mark.attrs["color"]) : ""
    result[kind] = isColorName(name) ? name : null
  }
  return result
}

// The colour that the key applies again. One value for the page, so the key
// works the same after a switch to another document.
// Unit 31A: the value is also in `localStorage` of this machine
// (`LAST_COLOR_STORAGE_KEY`), so it lasts after a reload and a restart. The
// key reads the stored value each time, so two windows of the app on one
// machine share it. WHY the copy in memory too: with blocked storage, the
// key still works for the page, as in Unit 30D.
let lastPicked: PickedColor | null = null

export type PickedColorStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

function defaultStorage(): PickedColorStorage | null {
  return typeof localStorage === "undefined" ? null : localStorage
}

let storage: () => PickedColorStorage | null = defaultStorage

// Tests only: a plain object in place of `localStorage`.
export function usePickedColorStorage(next: (() => PickedColorStorage | null) | null): void {
  storage = next ?? defaultStorage
}

export function lastPickedColor(): PickedColor | null {
  try {
    const raw = storage()?.getItem(LAST_COLOR_STORAGE_KEY) ?? null
    if (raw !== null) {
      const stored = parseStoredPickedColor(raw)
      if (stored) return stored
    }
  } catch {
    // Blocked storage: the value of the page.
  }
  return lastPicked ? { ...lastPicked } : null
}

export function rememberPickedColor(color: PickedColor | null): void {
  if (!color) return
  lastPicked = { ...color }
  try {
    storage()?.setItem(LAST_COLOR_STORAGE_KEY, serializePickedColor(color))
  } catch {
    // Blocked storage keeps the colour for this page only.
  }
}

// Test only: the start state.
export function forgetPickedColor(): void {
  lastPicked = null
}

// The command of the key: the last colour again. With no colour picked
// yet, it does nothing, and returns true, so the browser does not run its
// own action for the key (Safari opens its home page).
export const applyLastColorCommand: Command = (state, dispatch) => {
  const color = lastPickedColor()
  if (!color) return true
  return setColorCommand(color.kind, color.name)(state, dispatch)
}
