// Unit 30D: colored text and colored background, like Notion. The user
// asked for them on 2026-10-08 and chose "HTML span, 9 colors" (ADR 0001,
// Decision 5, amended). No DOM and no editor here, so
// `tests/color-markdown.test.ts` runs this module under plain Node.
//
// The Markdown form is an HTML span with one CSS property:
//
//   <span style="color: blue">text</span>
//   <span style="background-color: yellow">text</span>
//
// WHY a span with a CSS colour name: Typora and Obsidian show the colour,
// GitHub shows the plain text, and every Markdown tool keeps the text.
// x-editor shows its own shade of each name for the theme of the page
// (`colors.css`), not the raw CSS colour.
//
// CommonMark reads each tag of a span as one `html` node of the syntax tree
// (mdast), so `<span ...>`, the text, and `</span>` are siblings.
// `wrapColorSpans` below turns a pair of these tags into one node, which
// the mark schemas of `color-marks.ts` read. Any other HTML, an unknown
// colour name, another CSS property, or a span with two properties stays
// HTML, so the file keeps every byte of it.

// Unit 37B: the size span `<span style="font-size: 14pt">` has the same
// shape, the same pairing rule, and the same handler as a colour span, so
// this module reads both (`size-logic.ts` holds the size rules).
import { parseSizeOpenTag, sizeOpenTag, SIZE_MDAST_TYPE } from "./size-logic"

export const COLOR_NAMES = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const

export type ColorName = (typeof COLOR_NAMES)[number]

export const COLOR_LABELS: Record<ColorName, string> = {
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
}

export function isColorName(value: string): value is ColorName {
  return (COLOR_NAMES as readonly string[]).includes(value)
}

// The two kinds of colour. Each kind is one mark of the editor, so a text
// can have one text colour and one background colour at the same time.
export type ColorKind = "text" | "background"

export const COLOR_KINDS: readonly ColorKind[] = ["text", "background"]

export const COLOR_KIND_LABELS: Record<ColorKind, string> = {
  text: "Text color",
  background: "Background color",
}

// The CSS property of each kind in the Markdown.
export const COLOR_CSS_PROPERTY: Record<ColorKind, string> = {
  text: "color",
  background: "background-color",
}

// The names of the marks in the editor schema and in the Yjs document.
export const COLOR_MARK_NAMES: Record<ColorKind, string> = {
  text: "textColor",
  background: "backgroundColor",
}

// The types of the mdast nodes between the parse and the marks.
export const COLOR_MDAST_TYPES: Record<ColorKind, string> = {
  text: "xTextColor",
  background: "xBackgroundColor",
}

// The data attribute of the span that the editor draws for each mark.
export const COLOR_DATA_ATTRIBUTES: Record<ColorKind, string> = {
  text: "data-text-color",
  background: "data-background-color",
}

export const COLOR_SPAN_CLOSE = "</span>"

// The one form that x-editor writes.
export function colorOpenTag(kind: ColorKind, name: ColorName): string {
  return `<span style="${COLOR_CSS_PROPERTY[kind]}: ${name}">`
}

// The forms that x-editor reads: the written form, with any spaces around
// the parts, and with or without a semicolon at the end. The name and the
// property must be in lower case, as x-editor writes them.
const OPEN_TAG = /^<span\s+style\s*=\s*"\s*(color|background-color)\s*:\s*([a-z]+)\s*;?\s*"\s*>$/

export function parseColorOpenTag(html: string): { kind: ColorKind; name: ColorName } | null {
  const match = OPEN_TAG.exec(html)
  if (!match) return null
  const kind: ColorKind = match[1] === "color" ? "text" : "background"
  const name = match[2] ?? ""
  return isColorName(name) ? { kind, name } : null
}

// Any span tag, so a span of another kind inside a colour span counts for
// the depth, and its end tag does not end the colour span.
const ANY_SPAN_OPEN = /^<span(?:\s[^>]*)?>$/i
const ANY_SPAN_CLOSE = /^<\/span\s*>$/i

// The part of an mdast node that this module reads and writes.
export interface ColorMdNode {
  type: string
  value?: string
  color?: string
  // Unit 37B: the points of an `xFontSize` node.
  size?: number
  children?: ColorMdNode[]
}

// The node that a pair of tags becomes, or null when the open tag is not a
// colour span or a size span of x-editor.
function spanNodeFor(html: string, children: ColorMdNode[]): ColorMdNode | null {
  const color = parseColorOpenTag(html)
  if (color) return { type: COLOR_MDAST_TYPES[color.kind], color: color.name, children }
  const size = parseSizeOpenTag(html)
  return size === null ? null : { type: SIZE_MDAST_TYPE, size, children }
}

// True when `node` or a node inside it has the type. WHY: a mark of one
// type holds one value, so a span inside a span of the same type would lose
// the value of the outer span after it. Such a pair stays HTML.
function holdsType(node: ColorMdNode, type: string): boolean {
  return node.type === type || (node.children ?? []).some((child) => holdsType(child, type))
}

function htmlValue(node: ColorMdNode): string | null {
  return node.type === "html" && typeof node.value === "string" ? node.value : null
}

// The index of the end tag of the span that opens at `start`, or -1. A
// nested span counts.
function closingIndex(children: readonly ColorMdNode[], start: number): number {
  let depth = 0
  for (let index = start + 1; index < children.length; index += 1) {
    const html = htmlValue(children[index] as ColorMdNode)
    if (html === null) continue
    if (ANY_SPAN_OPEN.test(html)) depth += 1
    else if (ANY_SPAN_CLOSE.test(html)) {
      if (depth === 0) return index
      depth -= 1
    }
  }
  return -1
}

// True when the nodes hold some text that is not white space, or an
// inline node such as an image or a break. WHY: a mark needs text, and the
// serializer moves the spaces at the ends of a mark out of it. A span with
// no text or with only spaces would not come back as the same Markdown, so
// it stays HTML.
function hasContent(nodes: readonly ColorMdNode[]): boolean {
  return nodes.some((node) => {
    if (node.type === "text") return (node.value ?? "").trim().length > 0
    if (node.type === "html") return false
    return true
  })
}

function wrapChildren(children: readonly ColorMdNode[]): ColorMdNode[] {
  const result: ColorMdNode[] = []
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index] as ColorMdNode
    const html = htmlValue(child)
    if (html !== null && (parseColorOpenTag(html) || parseSizeOpenTag(html) !== null)) {
      const end = closingIndex(children, index)
      const inner = end >= 0 ? children.slice(index + 1, end) : []
      // WHY the exact end tag: x-editor writes `</span>`, so another
      // spelling of the end tag stays HTML, with its bytes.
      if (end >= 0 && htmlValue(children[end] as ColorMdNode) === COLOR_SPAN_CLOSE && hasContent(inner)) {
        const wrapped = spanNodeFor(html, wrapChildren(inner))
        // Unit 37B: a size span inside a size span stays HTML (`holdsType`).
        if (wrapped && !(wrapped.type === SIZE_MDAST_TYPE && (wrapped.children ?? []).some((node) => holdsType(node, SIZE_MDAST_TYPE)))) {
          result.push(wrapped)
          index = end
          continue
        }
      }
    }
    if (child.children && child.type !== "code" && child.type !== "inlineCode") child.children = wrapChildren(child.children)
    result.push(child)
  }
  return result
}

// The remark transform: every colour span with its end tag in the same
// parent becomes one `xTextColor` or `xBackgroundColor` node (Unit 37B: a
// size span becomes one `xFontSize` node). A code block and inline code
// hold text, not nodes, so a span there stays text.
export function wrapColorSpans<T>(tree: T): T {
  const root = tree as unknown as ColorMdNode
  if (root.children) root.children = wrapChildren(root.children)
  return tree
}

// The part of the state of `mdast-util-to-markdown` that the handler uses.
interface Tracker {
  move(value: string): string
  current(): Record<string, unknown>
}

interface PhrasingState {
  createTracker(info: unknown): Tracker
  containerPhrasing(parent: unknown, info: unknown): string
}

// The handler of `xTextColor` and `xBackgroundColor` for remark-stringify
// (`mdast-util-to-markdown`, `Handle`). The text inside is phrasing, with
// ">" before it and "<" after it, so the escapes of the text inside see the
// tags around it.
export function colorSpanHandler(node: unknown, _parent: unknown, state: unknown, info: unknown): string {
  const span = node as ColorMdNode
  const kind: ColorKind = span.type === COLOR_MDAST_TYPES.background ? "background" : "text"
  const name = span.color ?? ""
  const phrasing = state as PhrasingState
  const tracker = phrasing.createTracker(info)
  // A node with a name outside the list cannot come from the editor. It
  // still writes valid HTML.
  // Unit 37B: the same handler writes the size span. A size that is not a
  // whole number cannot come from the editor, and writes the nearest one.
  const open =
    span.type === SIZE_MDAST_TYPE
      ? sizeOpenTag(Math.round(Number(span.size) || 0))
      : isColorName(name)
        ? colorOpenTag(kind, name)
        : `<span style="${COLOR_CSS_PROPERTY[kind]}: ${name.replace(/[^a-z]/gi, "")}">`
  let value = tracker.move(open)
  value += tracker.move(phrasing.containerPhrasing(span, { ...tracker.current(), before: value, after: "<" }))
  value += tracker.move(COLOR_SPAN_CLOSE)
  return value
}

// The first character of the output, for the text before the span.
colorSpanHandler.peek = (): string => "<"

// The colour of a CSS value of a pasted element, for example "blue" in
// `<span style="color: blue">` from Typora or a web page. Only the 9 names
// map to a mark. Any other colour (`#00f`, `rgb(...)`, `teal`) gives null,
// so the paste keeps the text with no colour.
export function colorFromCssValue(value: string): ColorName | null {
  const name = value.trim().toLowerCase()
  return isColorName(name) ? name : null
}

// The last colour that the user picked, for the key that applies it again
// (Notion uses Cmd+Shift+H the same way). "Default" removes a colour, so it
// is not a colour to apply again.
export interface PickedColor {
  kind: ColorKind
  name: ColorName
}

// Unit 31A: the last colour is a value of this machine in `localStorage`,
// so it lasts after a reload and a restart of the app. The user chose
// "Remember per machine" on 2026-10-08. It does not sync to the other
// machines, and the document does not hold it.
export const LAST_COLOR_STORAGE_KEY = "x-editor.last-color"

export function serializePickedColor(color: PickedColor): string {
  return JSON.stringify({ kind: color.kind, name: color.name })
}

// A stored text that is not a kind and one of the 9 names gives null, so
// a broken or an old value does nothing.
export function parseStoredPickedColor(raw: string | null): PickedColor | null {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    const kind = record["kind"]
    const name = record["name"]
    if ((kind !== "text" && kind !== "background") || typeof name !== "string" || !isColorName(name)) return null
    return { kind, name }
  } catch {
    return null
  }
}

export function pickedColorLabel(color: PickedColor): string {
  return `${COLOR_KIND_LABELS[color.kind]}: ${COLOR_LABELS[color.name]}`
}

// The entries of the colour menu: one column for each kind, "Default"
// first, then the 9 names.
export interface ColorMenuEntry {
  kind: ColorKind
  // null for "Default", which removes the colour of this kind.
  name: ColorName | null
  label: string
}

export function colorMenuColumns(): ColorMenuEntry[][] {
  return COLOR_KINDS.map((kind) => [{ kind, name: null, label: "Default" }, ...COLOR_NAMES.map((name) => ({ kind, name, label: COLOR_LABELS[name] }))])
}

// The keyboard of the colour menu. Up and Down move in a column, and wrap.
// Left and Right move to the same row of the other column. Home and End go
// to the first and the last entry of the column. Any other key gives null.
export function nextMenuPosition(key: string, position: { column: number; row: number }, columns: number, rows: number): { column: number; row: number } | null {
  const { column, row } = position
  if (key === "ArrowDown") return { column, row: (row + 1) % rows }
  if (key === "ArrowUp") return { column, row: (row - 1 + rows) % rows }
  if (key === "ArrowRight") return { column: (column + 1) % columns, row }
  if (key === "ArrowLeft") return { column: (column - 1 + columns) % columns, row }
  if (key === "Home") return { column, row: 0 }
  if (key === "End") return { column, row: rows - 1 }
  return null
}
