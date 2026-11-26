// Unit 37B: text sizes in points, like the size box of Google Docs. The user
// asked for them on 2026-11-25: "a box like Google Docs, 8 to 72 pt. Saved
// as `<span style="font-size: 14pt">`" (ADR 0001, Decision 5, amended). No
// DOM and no editor here, so `tests/size-markdown.test.ts` runs this module
// under plain Node.
//
// The Markdown form is an HTML span with one CSS property:
//
//   <span style="font-size: 14pt">text</span>
//
// WHY the same shape as the colour span (`color-logic.ts`): Typora and
// Obsidian show the size, GitHub shows the plain text, and every Markdown
// tool keeps the text. A size and a colour on the same text are two nested
// spans, the size outside, because a colour span holds one property. A
// span with two properties stays HTML, with its bytes.
//
// A size is a whole number from 8 to 72 in points. Any other value, for
// example `14px`, `1.5em`, `14.5pt`, `7pt`, `73pt`, or `014pt`, stays HTML
// byte for byte. Default text has no span.

export const SIZE_MIN = 8
export const SIZE_MAX = 72

// The list of the size box, and the sizes that the step keys visit.
export const SIZE_LIST: readonly number[] = [8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72]

// The size of default body text, 12 pt (16 px, the default of Page setup).
// A step key on text with no size starts here.
export const SIZE_REFERENCE = 12

// The names of the mark in the editor schema and in the Yjs document, of the
// mdast node between the parse and the mark, and of the data attribute of
// the span that the editor draws.
export const SIZE_MARK_NAME = "fontSize"
export const SIZE_MDAST_TYPE = "xFontSize"
export const SIZE_DATA_ATTRIBUTE = "data-font-size"

export const SIZE_LABEL = "Text size"

export function isValidSize(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= SIZE_MIN && value <= SIZE_MAX
}

// The one form that x-editor writes.
export function sizeOpenTag(size: number): string {
  return `<span style="font-size: ${size}pt">`
}

// The forms that x-editor reads: the written form, with any spaces around
// the parts, and with or without a semicolon at the end. The digits must
// have no leading zero, and the unit must be `pt` in lower case.
const OPEN_TAG = /^<span\s+style\s*=\s*"\s*font-size\s*:\s*([1-9]\d?)pt\s*;?\s*"\s*>$/

export function parseSizeOpenTag(html: string): number | null {
  const match = OPEN_TAG.exec(html)
  if (!match) return null
  const size = Number(match[1])
  return isValidSize(size) ? size : null
}

// The size of a CSS value of a pasted element, for example "14pt" in
// `<span style="font-size: 14pt">` from Google Docs. Only a whole number of
// points from 8 to 72 maps to a mark. Any other value (`16px`, `1.2em`,
// `large`, `10.5pt`) gives null, so the paste keeps the text with no size.
export function sizeFromCssValue(value: string): number | null {
  const match = /^([1-9]\d?)pt$/i.exec(value.trim())
  if (!match) return null
  const size = Number(match[1])
  return isValidSize(size) ? size : null
}

// The text of the size box: whole points, with or without "pt". Any other
// text gives null, and the box does nothing.
export function parseTypedSize(text: string): number | null {
  const match = /^\s*(\d{1,3})\s*(?:pt)?\s*$/i.exec(text)
  if (!match) return null
  const size = Number(match[1])
  return isValidSize(size) ? size : null
}

// One step of the keys Mod+Shift+. (larger) and Mod+Shift+, (smaller): the
// next size of the list above or below `current`. A size that is not in the
// list (a typed 13) steps to the nearest list size in that direction. The
// ends of the list stay. No size means the default text, which counts as
// `SIZE_REFERENCE`.
export function stepSize(current: number | null, direction: 1 | -1): number {
  const from = current ?? SIZE_REFERENCE
  if (direction > 0) return SIZE_LIST.find((size) => size > from) ?? (SIZE_LIST[SIZE_LIST.length - 1] as number)
  return [...SIZE_LIST].reverse().find((size) => size < from) ?? (SIZE_LIST[0] as number)
}

// The entries of the list in the size menu: "Default" first, then the sizes.
export interface SizeMenuEntry {
  // null for "Default", which removes the size.
  size: number | null
  label: string
}

export function sizeMenuEntries(): SizeMenuEntry[] {
  return [{ size: null, label: "Default" }, ...SIZE_LIST.map((size) => ({ size, label: String(size) }))]
}

// The label of one entry in the palette and for a screen reader.
export function sizeCommandName(size: number | null): string {
  return size === null ? "Default" : `${size} pt`
}
