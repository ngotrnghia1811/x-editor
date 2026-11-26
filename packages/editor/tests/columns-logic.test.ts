import { describe, expect, it } from "vitest"
import {
  MIN_WIDTH,
  dragWidths,
  effectiveWidths,
  gridTemplate,
  isEqualSplit,
  isNarrow,
  isValidWidth,
  percentOfDrag,
  percentages,
  roundTo100,
  sideOfBlock,
} from "../src/columns/columns-logic"

// Unit 36A: the pure rules of the column layout. Widths, the drag of the
// gap, the narrow rule, and the side drop decision.

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

describe("widths", () => {
  it("accepts a whole percent from 10 to 90 only", () => {
    expect([10, 40, 90].every(isValidWidth)).toBe(true)
    expect([9, 91, 0, 100, 33.5, Number.NaN, "40", null, undefined].some(isValidWidth)).toBe(false)
  })

  it("gives a column with no width an equal part of what the others leave", () => {
    expect(effectiveWidths([null, null])).toEqual([50, 50])
    expect(effectiveWidths([40, null])).toEqual([40, 60])
    expect(effectiveWidths([20, null, null])).toEqual([20, 40, 40])
    // When the known widths take everything, the others keep the minimum.
    expect(effectiveWidths([90, 90, null])).toEqual([90, 90, MIN_WIDTH])
  })

  it("scales the widths to add up to 100", () => {
    expect(sum(percentages([90, 90, null]))).toBeCloseTo(100, 6)
    expect(percentages([null, null, null]).every((value) => Math.abs(value - 100 / 3) < 1e-9)).toBe(true)
  })

  it("rounds to whole numbers that add up to 100 (largest remainder)", () => {
    expect(roundTo100([33.34, 33.33, 33.33])).toEqual([34, 33, 33])
    expect(roundTo100([25, 25, 25, 25])).toEqual([25, 25, 25, 25])
    expect(roundTo100([12.5, 87.5])).toEqual([13, 87])
    for (const values of [[10.1, 20.2, 69.7], [33.3, 33.3, 33.4], [24.9, 24.9, 24.9, 25.3]]) expect(sum(roundTo100(values))).toBe(100)
  })

  it("sees an equal split within one percent", () => {
    expect(isEqualSplit([50, 50])).toBe(true)
    expect(isEqualSplit([34, 33, 33])).toBe(true)
    expect(isEqualSplit([49, 51])).toBe(false)
    expect(isEqualSplit([40, 60])).toBe(false)
  })

  it("writes the grid with a gap track between two columns", () => {
    expect(gridTemplate([null, null])).toBe("minmax(0, 50fr) 16px minmax(0, 50fr)")
    expect(gridTemplate([30, null, null])).toBe("minmax(0, 30fr) 16px minmax(0, 35fr) 16px minmax(0, 35fr)")
  })
})

describe("dragWidths", () => {
  it("moves the gap: the left column grows, the right one shrinks, the sum stays", () => {
    expect(dragWidths([null, null], 0, 10)).toEqual([60, 40])
    expect(dragWidths([60, 40], 0, -20)).toEqual([40, 60])
  })

  it("changes only the two columns at the gap, and writes a number for every column", () => {
    expect(dragWidths([null, null, null], 0, 6)).toEqual([40, 27, 33])
    expect(dragWidths([20, 30, 50], 1, 10)).toEqual([20, 40, 40])
  })

  it("keeps at least 10 percent in each column", () => {
    expect(dragWidths([50, 50], 0, 1000)).toEqual([90, 10])
    expect(dragWidths([50, 50], 0, -1000)).toEqual([10, 90])
    expect(dragWidths([30, 30, 40], 1, 100)).toEqual([30, 60, 10])
  })

  it("gives no number for an equal result (an equal split writes nothing)", () => {
    expect(dragWidths([60, 40], 0, -10)).toEqual([null, null])
    expect(dragWidths([20, 47, 33], 0, 13)).toEqual([null, null, null])
    // Within one percent of equal counts as equal.
    expect(dragWidths([30, 20, 50], 1, 0)).toEqual([30, 20, 50])
  })

  it("adds up to 100 for any drag", () => {
    for (const widths of [[null, null], [null, null, null], [25, 25, 25, 25], [10, 20, 30, 40]] as const) {
      for (let gap = 0; gap < widths.length - 1; gap += 1) {
        for (const delta of [-100, -37, -5, 0, 4, 29, 88]) {
          const result = dragWidths(widths, gap, delta)
          if (result.every((value) => value === null)) continue
          expect(sum(result.map((value) => value ?? 0))).toBe(100)
          expect(result.every((value) => value !== null && value >= MIN_WIDTH)).toBe(true)
        }
      }
    }
  })

  it("ignores a gap that does not exist", () => {
    expect(dragWidths([30, 70], 1, 10)).toEqual([30, 70])
    expect(dragWidths([30, 70], -1, 10)).toEqual([30, 70])
  })

  it("turns pixels into a share of the row", () => {
    expect(percentOfDrag(50, 500)).toBe(10)
    expect(percentOfDrag(-25, 500)).toBe(-5)
    expect(percentOfDrag(10, 0)).toBe(0)
  })
})

describe("the narrow rule", () => {
  it("stacks below 600 px of editor on a window under 834 px", () => {
    expect(isNarrow(599, 833)).toBe(true)
    expect(isNarrow(599, 700)).toBe(true)
    expect(isNarrow(375, 390)).toBe(true)
    expect(isNarrow(500, 500)).toBe(true)
    expect(isNarrow(600, 700)).toBe(false)
    expect(isNarrow(840, 1280)).toBe(false)
    // A width that is not measured yet never stacks.
    expect(isNarrow(0, 390)).toBe(false)
  })

  it("keeps the columns on the iPad, also when the sidebar leaves 561 px", () => {
    // iPad Pro 11 inch in portrait: a window of 834 px, an editor of 561 px.
    expect(isNarrow(561, 834)).toBe(false)
    expect(isNarrow(500, 900)).toBe(false)
    // A window of 834 px or more still stacks below 500 px of editor (a split pane).
    expect(isNarrow(499, 900)).toBe(true)
    expect(isNarrow(450, 1280)).toBe(true)
    // The same 561 px in a window of 833 px stacks.
    expect(isNarrow(561, 833)).toBe(true)
  })
})

describe("sideOfBlock", () => {
  it("gives left or right inside the strip at the edge, and null in the middle", () => {
    expect(sideOfBlock(100, 700, 100)).toBe("left")
    expect(sideOfBlock(100, 700, 124)).toBe("left")
    expect(sideOfBlock(100, 700, 125)).toBeNull()
    expect(sideOfBlock(100, 700, 400)).toBeNull()
    expect(sideOfBlock(100, 700, 676)).toBe("right")
    expect(sideOfBlock(100, 700, 700)).toBe("right")
    expect(sideOfBlock(100, 700, 675)).toBeNull()
  })

  it("gives null outside the block (the gutter of the block handle stays a normal move)", () => {
    expect(sideOfBlock(100, 700, 99)).toBeNull()
    expect(sideOfBlock(100, 700, 701)).toBeNull()
    expect(sideOfBlock(100, 100, 100)).toBeNull()
  })

  it("keeps a middle in a narrow block: the strip is at most a quarter of the width", () => {
    expect(sideOfBlock(0, 60, 14)).toBe("left")
    expect(sideOfBlock(0, 60, 16)).toBeNull()
    expect(sideOfBlock(0, 60, 46)).toBe("right")
    expect(sideOfBlock(0, 60, 44)).toBeNull()
  })
})
