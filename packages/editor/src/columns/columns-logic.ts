// Unit 36A: the pure rules of the column layout. No DOM and no editor here,
// so `tests/columns-logic.test.ts` runs them under plain Node.

export const COLUMNS_NODE_NAME = "columns_block"
export const COLUMN_NODE_NAME = "column_block"

// The user chose 2 to 4 columns in one row (Q-A 24.4 a).
export const MIN_COLUMNS = 2
export const MAX_COLUMNS = 4

// A column width is a whole percent of the row. The write in the Markdown
// marker (`<!-- column 40% -->`) and the drag of the gap both keep it in this
// range, so no column can shrink to nothing.
export const MIN_WIDTH = 10
export const MAX_WIDTH = 90

// Below this width of the editor, the columns stack (Q-A 24.4 c). WHY a
// lower limit on a window of 834 px or more: with the sidebar open, the
// editor on an iPad Pro 11 inch in portrait is 561 px wide, and the user
// decided that the iPad (834 px or more) keeps the columns.
export const NARROW_EDITOR_PX = 600
export const IPAD_WINDOW_PX = 834
export const NARROW_EDITOR_WIDE_WINDOW_PX = 500

// The width of the strip at each edge of a block where a drop makes a column.
export const SIDE_ZONE_PX = 24

// The width of the gap track between two columns. The gap handle fills it.
export const GAP_PX = 16

export function isValidWidth(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_WIDTH && value <= MAX_WIDTH
}

// The width of each column as a number: a column with no width of its own
// shares what the others leave, in equal parts. The numbers may not add up
// to 100 (the grid reads them as `fr` parts), see `percentages`.
export function effectiveWidths(widths: readonly (number | null)[]): number[] {
  const known = widths.reduce<number>((sum, width) => sum + (width ?? 0), 0)
  const unknown = widths.filter((width) => width === null).length
  const share = unknown > 0 ? Math.max(MIN_WIDTH, (100 - known) / unknown) : 0
  return widths.map((width) => width ?? share)
}

// The widths as shares that add up to 100 exactly (real numbers).
export function percentages(widths: readonly (number | null)[]): number[] {
  const effective = effectiveWidths(widths)
  const total = effective.reduce((sum, width) => sum + width, 0)
  return total > 0 ? effective.map((width) => (width * 100) / total) : effective
}

// Whole numbers that add up to 100, the closest to `values` (the largest
// remainder method), so a drag never writes 33% 33% 33%.
export function roundTo100(values: readonly number[]): number[] {
  const floors = values.map((value) => Math.floor(value))
  let missing = 100 - floors.reduce((sum, value) => sum + value, 0)
  const order = values.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index)
  for (const entry of order) {
    if (missing <= 0) break
    floors[entry.index] = (floors[entry.index] ?? 0) + 1
    missing -= 1
  }
  return floors
}

// True when every column is within 1 percent of an equal share. Equal widths
// write no number in the file (Q-A 24.4 b).
export function isEqualSplit(widths: readonly number[]): boolean {
  if (widths.length === 0) return true
  const equal = 100 / widths.length
  return widths.every((width) => Math.abs(width - equal) < 1)
}

// The CSS `grid-template-columns` of a row: each column, and a gap track
// between two columns for the gap handle.
export function gridTemplate(widths: readonly (number | null)[]): string {
  return effectiveWidths(widths)
    .map((width) => `minmax(0, ${Math.round(width * 100) / 100}fr)`)
    .join(` ${GAP_PX}px `)
}

// The new widths after the user drags gap `gapIndex` (between column
// `gapIndex` and the next one) by `deltaPercent` of the row width.
// - Only the two columns at the gap change. Their sum stays the same.
// - Each of the two keeps at least MIN_WIDTH.
// - An equal result gives `null` for every column (no number in the file).
//   Any other result gives a whole number for every column, so the file
//   holds one clear answer.
export function dragWidths(widths: readonly (number | null)[], gapIndex: number, deltaPercent: number): (number | null)[] {
  if (gapIndex < 0 || gapIndex >= widths.length - 1) return [...widths]
  const whole = roundTo100(percentages(widths))
  const before = whole[gapIndex] ?? 0
  const after = whole[gapIndex + 1] ?? 0
  const sum = before + after
  const low = Math.min(MIN_WIDTH, Math.floor(sum / 2))
  const nextBefore = Math.min(sum - low, Math.max(low, Math.round(before + deltaPercent)))
  whole[gapIndex] = nextBefore
  whole[gapIndex + 1] = sum - nextBefore
  return isEqualSplit(whole) ? whole.map(() => null) : whole
}

// The drag distance as a share of the row width.
export function percentOfDrag(deltaPx: number, rowWidthPx: number): number {
  return rowWidthPx > 0 ? (deltaPx * 100) / rowWidthPx : 0
}

// True when the columns stack: the editor is under 600 px wide, or under
// 500 px wide in a window of 834 px or more.
export function isNarrow(editorWidthPx: number, windowWidthPx: number): boolean {
  if (editorWidthPx <= 0) return false
  return editorWidthPx < (windowWidthPx >= IPAD_WINDOW_PX ? NARROW_EDITOR_WIDE_WINDOW_PX : NARROW_EDITOR_PX)
}

export type DropSide = "left" | "right"

// The side drop decision: the pointer at `x` over a block that spans
// `left` to `right` gives "left" or "right" when it is inside the strip at
// that edge, and null in the rest of the block. The strip is SIDE_ZONE_PX
// wide, and at most a quarter of the block, so a narrow block keeps a
// middle where a drop is a normal move.
// WHY inside the box only: the user starts a drag at the block handle,
// which sits left of the text. A drag that starts there must stay a normal
// move until the pointer comes into a block.
export function sideOfBlock(left: number, right: number, x: number, zone = SIDE_ZONE_PX): DropSide | null {
  const width = right - left
  if (width <= 0 || x < left || x > right) return null
  const strip = Math.min(zone, width / 4)
  if (x <= left + strip) return "left"
  if (x >= right - strip) return "right"
  return null
}
