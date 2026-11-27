import { describe, expect, it } from "vitest"
import {
  DEFAULT_FRACTION,
  MIN_PANE_FRACTION,
  NARROW_WIDTH_PX,
  clampFraction,
  defaultSplitState,
  displayLayout,
  dragFraction,
  dropMissingRooms,
  gridTracks,
  isNarrow,
  nextActivePane,
  nextLayout,
  openInSplitTarget,
  paneCount,
  panesOfRoom,
  parseSplitState,
  parseSplitStateText,
  resizePanes,
  resolveActive,
  serializeSplitState,
  stepFraction,
  visiblePanes,
  type SavedPane,
  type SplitState,
} from "../src/split/split-logic"

const pane = (room: string | null, mode: SavedPane["mode"] = "editor"): SavedPane => ({ room, mode })

describe("layouts", () => {
  it("counts the panes of each layout", () => {
    expect(paneCount("single")).toBe(1)
    expect(paneCount("1x2")).toBe(2)
    expect(paneCount("2x1")).toBe(2)
    expect(paneCount("2x2")).toBe(4)
  })

  it("cycles Single, 1x2, 2x1, 2x2, Single", () => {
    expect(nextLayout("single")).toBe("1x2")
    expect(nextLayout("1x2")).toBe("2x1")
    expect(nextLayout("2x1")).toBe("2x2")
    expect(nextLayout("2x2")).toBe("single")
  })
})

describe("parse and fallback", () => {
  it("gives Single with an empty pane for no value", () => {
    expect(parseSplitStateText(null, "source")).toEqual(defaultSplitState("source"))
    expect(defaultSplitState("source").panes).toEqual([pane(null, "source")])
  })

  it("gives the default for text that is not JSON", () => {
    expect(parseSplitStateText("{not json", "editor")).toEqual(defaultSplitState("editor"))
  })

  it("gives the default for a value that is not an object", () => {
    for (const raw of [null, 5, "x", [], true]) {
      expect(parseSplitState(raw, "editor")).toEqual(defaultSplitState("editor"))
    }
  })

  it("falls back to Single for an unknown layout", () => {
    expect(parseSplitState({ layout: "3x3", panes: [pane("a")] }, "editor").layout).toBe("single")
  })

  it("fills the missing panes with empty panes in the fallback mode", () => {
    const state = parseSplitState({ layout: "2x2", panes: [pane("a", "web")] }, "side")
    expect(state.panes).toEqual([pane("a", "web"), pane(null, "side"), pane(null, "side"), pane(null, "side")])
  })

  it("cuts extra panes", () => {
    const state = parseSplitState({ layout: "1x2", panes: [pane("a"), pane("b"), pane("c")] }, "editor")
    expect(state.panes).toHaveLength(2)
  })

  it("keeps a valid mode and replaces a wrong mode or a wrong room", () => {
    const state = parseSplitState(
      { layout: "1x2", panes: [{ room: "a", mode: "web" }, { room: 5, mode: "x" }] },
      "source",
    )
    expect(state.panes).toEqual([pane("a", "web"), pane(null, "source")])
  })

  it("treats an empty room name as no room", () => {
    expect(parseSplitState({ layout: "1x2", panes: [{ room: "", mode: "editor" }] }, "editor").panes[0]?.room).toBeNull()
  })

  it("round trips through the text form", () => {
    const state: SplitState = {
      layout: "2x2",
      col: 0.3,
      row: 0.65,
      panes: [pane("a", "editor"), pane("b", "web"), pane(null, "source"), pane("a", "side")],
      active: 3,
    }
    expect(parseSplitStateText(serializeSplitState(state), "editor")).toEqual(state)
  })
})

describe("sizes", () => {
  it("keeps each of two tracks at 20 percent or more", () => {
    expect(clampFraction(0)).toBe(MIN_PANE_FRACTION)
    expect(clampFraction(0.05)).toBe(MIN_PANE_FRACTION)
    expect(clampFraction(1)).toBeCloseTo(1 - MIN_PANE_FRACTION)
    expect(clampFraction(0.95)).toBeCloseTo(1 - MIN_PANE_FRACTION)
    expect(clampFraction(0.4)).toBe(0.4)
  })

  it("gives the half for a value that is not a number", () => {
    expect(clampFraction("x")).toBe(DEFAULT_FRACTION)
    expect(clampFraction(Number.NaN)).toBe(DEFAULT_FRACTION)
    expect(clampFraction(Number.POSITIVE_INFINITY)).toBe(DEFAULT_FRACTION)
    expect(clampFraction(undefined)).toBe(DEFAULT_FRACTION)
  })

  it("clamps the sizes of a saved state", () => {
    const state = parseSplitState({ layout: "1x2", col: 0.01, row: 9, panes: [] }, "editor")
    expect(state.col).toBe(MIN_PANE_FRACTION)
    expect(state.row).toBeCloseTo(1 - MIN_PANE_FRACTION)
  })

  it("moves the fraction by the pointer drag and clamps it", () => {
    expect(dragFraction(0.5, 100, 1000)).toBeCloseTo(0.6)
    expect(dragFraction(0.5, -900, 1000)).toBe(MIN_PANE_FRACTION)
    expect(dragFraction(0.5, 900, 1000)).toBeCloseTo(1 - MIN_PANE_FRACTION)
    expect(dragFraction(0.4, 50, 0)).toBe(0.4)
  })

  it("steps by the arrow keys and stops at the limits", () => {
    expect(stepFraction(0.5, 1)).toBeCloseTo(0.55)
    expect(stepFraction(0.5, -1)).toBeCloseTo(0.45)
    expect(stepFraction(0.2, -1)).toBe(MIN_PANE_FRACTION)
    expect(stepFraction(0.8, 1)).toBeCloseTo(1 - MIN_PANE_FRACTION)
  })

  it("writes grid tracks with a gutter and no track under 20 percent", () => {
    expect(gridTracks(0.5, 6)).toBe("minmax(0, 0.5000fr) 6px minmax(0, 0.5000fr)")
    expect(gridTracks(0.01, 6)).toBe("minmax(0, 0.2000fr) 6px minmax(0, 0.8000fr)")
  })
})

describe("the narrow fold", () => {
  it("keeps the layout on a wide window", () => {
    for (const layout of ["single", "1x2", "2x1", "2x2"] as const) {
      expect(displayLayout(layout, NARROW_WIDTH_PX)).toBe(layout)
      expect(displayLayout(layout, 1400)).toBe(layout)
    }
  })

  it("folds 2x2 and stacks 1x2 under 900 px", () => {
    expect(displayLayout("2x2", NARROW_WIDTH_PX - 1)).toBe("2x1")
    expect(displayLayout("1x2", NARROW_WIDTH_PX - 1)).toBe("2x1")
    expect(displayLayout("2x1", 600)).toBe("2x1")
    expect(displayLayout("single", 600)).toBe("single")
  })

  it("tells narrow widths", () => {
    expect(isNarrow(834)).toBe(true)
    expect(isNarrow(900)).toBe(false)
  })

  it("shows all panes when the layout does not fold", () => {
    expect(visiblePanes("2x2", "2x2", 3)).toEqual([0, 1, 2, 3])
    expect(visiblePanes("1x2", "1x2", 1)).toEqual([0, 1])
    expect(visiblePanes("1x2", "2x1", 1)).toEqual([0, 1])
  })

  it("shows the first two panes of a folded 2x2", () => {
    expect(visiblePanes("2x2", "2x1", 0)).toEqual([0, 1])
    expect(visiblePanes("2x2", "2x1", 1)).toEqual([0, 1])
  })

  it("always shows the active pane of a folded 2x2", () => {
    expect(visiblePanes("2x2", "2x1", 2)).toEqual([0, 2])
    expect(visiblePanes("2x2", "2x1", 3)).toEqual([0, 3])
  })
})

describe("the active pane", () => {
  it("keeps a valid index and falls back to the first pane", () => {
    expect(resolveActive(2, 4)).toBe(2)
    expect(resolveActive(4, 4)).toBe(0)
    expect(resolveActive(-1, 4)).toBe(0)
    expect(resolveActive(1.5, 4)).toBe(0)
    expect(resolveActive("1", 4)).toBe(0)
  })

  it("moves between the shown panes and wraps", () => {
    expect(nextActivePane([0, 1, 2, 3], 0, 1)).toBe(1)
    expect(nextActivePane([0, 1, 2, 3], 3, 1)).toBe(0)
    expect(nextActivePane([0, 1, 2, 3], 0, -1)).toBe(3)
    expect(nextActivePane([0, 3], 0, 1)).toBe(3)
  })

  it("goes to the first shown pane when the active pane is hidden", () => {
    expect(nextActivePane([0, 1], 3, 1)).toBe(0)
  })
})

describe("grow and shrink", () => {
  const four = [pane("a"), pane("b", "web"), pane("c", "source"), pane("d")]

  it("adds empty panes at the end and keeps the active pane", () => {
    const result = resizePanes([pane("a")], 0, 4, "side")
    expect(result.panes).toEqual([pane("a"), pane(null, "side"), pane(null, "side"), pane(null, "side")])
    expect(result.active).toBe(0)
    expect(result.dropped).toEqual([])
  })

  it("keeps the panes when the count does not change", () => {
    const result = resizePanes(four, 2, 4, "editor")
    expect(result.panes).toEqual(four)
    expect(result.active).toBe(2)
  })

  it("keeps the active pane and the lowest others when it shrinks", () => {
    const result = resizePanes(four, 2, 2, "editor")
    expect(result.kept).toEqual([0, 2])
    expect(result.dropped).toEqual([1, 3])
    expect(result.panes).toEqual([pane("a"), pane("c", "source")])
    expect(result.active).toBe(1)
  })

  it("keeps pane 0 and pane 1 when the active pane is pane 1", () => {
    const result = resizePanes(four, 1, 2, "editor")
    expect(result.kept).toEqual([0, 1])
    expect(result.dropped).toEqual([2, 3])
    expect(result.active).toBe(1)
  })

  it("shrinks to Single on the active pane", () => {
    const result = resizePanes(four, 3, 1, "editor")
    expect(result.panes).toEqual([pane("d")])
    expect(result.active).toBe(0)
    expect(result.dropped).toEqual([0, 1, 2])
  })

  it("never drops the active pane", () => {
    for (let active = 0; active < 4; active += 1) {
      for (const count of [1, 2, 3]) {
        const result = resizePanes(four, active, count, "editor")
        expect(result.kept).toContain(active)
        expect(result.panes).toHaveLength(count)
        expect(result.panes[result.active]).toEqual(four[active])
      }
    }
  })
})

describe("saved state with a deleted document", () => {
  it("turns a pane with a missing document into an empty pane and keeps its mode", () => {
    const state: SplitState = {
      layout: "1x2",
      col: 0.4,
      row: 0.5,
      panes: [pane("alive", "web"), pane("gone", "source")],
      active: 1,
    }
    const next = dropMissingRooms(state, (room) => room === "alive")
    expect(next.panes).toEqual([pane("alive", "web"), pane(null, "source")])
    expect(next.active).toBe(1)
    expect(next.col).toBe(0.4)
  })

  it("leaves empty panes empty and does not change the input", () => {
    const state: SplitState = { ...defaultSplitState("editor"), layout: "1x2", panes: [pane(null), pane("gone")] }
    const next = dropMissingRooms(state, () => false)
    expect(next.panes).toEqual([pane(null), pane(null)])
    expect(state.panes[1]?.room).toBe("gone")
  })
})

describe("rooms in panes", () => {
  it("finds the panes of one room, so the same document can show twice", () => {
    expect(panesOfRoom(["a", "b", "a", null], "a")).toEqual([0, 2])
    expect(panesOfRoom(["a", null], "z")).toEqual([])
  })
})

// Unit 38F (Q-A 34.4 c): "Open in split view" in the row menu.
describe("openInSplitTarget", () => {
  it("switches Single to 1x2 and opens the file in the right pane", () => {
    expect(openInSplitTarget("single", 0)).toEqual({ layout: "1x2", pane: 1 })
  })

  it("opens the file in the pane after the active one in a split layout, and keeps the layout", () => {
    expect(openInSplitTarget("1x2", 0)).toEqual({ layout: "1x2", pane: 1 })
    expect(openInSplitTarget("1x2", 1)).toEqual({ layout: "1x2", pane: 0 })
    expect(openInSplitTarget("2x1", 0)).toEqual({ layout: "2x1", pane: 1 })
    expect(openInSplitTarget("2x2", 1)).toEqual({ layout: "2x2", pane: 2 })
    expect(openInSplitTarget("2x2", 3)).toEqual({ layout: "2x2", pane: 0 })
  })

  it("picks a pane that shows when a narrow window folds 2x2 to two panes", () => {
    const shown = visiblePanes("2x2", displayLayout("2x2", NARROW_WIDTH_PX - 1), 1)
    expect(shown.length).toBe(2)
    const target = openInSplitTarget("2x2", 1, shown)
    expect(shown).toContain(target.pane)
    expect(target.pane).not.toBe(1)
  })

  it("starts at pane 0 when the active index is out of range", () => {
    expect(openInSplitTarget("1x2", 9)).toEqual({ layout: "1x2", pane: 1 })
  })
})
