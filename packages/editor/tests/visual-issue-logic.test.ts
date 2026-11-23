import { describe, expect, it } from "vitest"
import {
  BLANK_PNG,
  COMMENT_LIMIT,
  MIN_SELECTION,
  PICTURE_LIMIT,
  PICTURE_SCALES,
  areaBetween,
  commentCounter,
  commentProblem,
  firstFittingScale,
  isSelectableArea,
  openCountText,
  parseList,
  parseReport,
  pngBytesOf,
  reportFacts,
  reportOrder,
  screenOf,
  shiftedTranslate,
  themeKindOf,
} from "../src/visual-issues/visual-issue-logic"

// Unit 34E: the pure rules of the visual issue tool.

const ID_A = "20261123T101500Z-aaaaaa"
const ID_B = "20261123T101600Z-bbbbbb"
const ID_C = "20261123T101700Z-cccccc"

function raw(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    id,
    status: "Open",
    comment: "The count is cut off.",
    screen: "editor",
    document: "Notes",
    viewMode: "Editor",
    window: { width: 1280, height: 800 },
    theme: "light",
    createdAt: `2026-11-23T${id.slice(9, 11)}:${id.slice(11, 13)}:00.000Z`,
    picture: { file: "picture.png", width: 320, height: 200, bytes: 4096 },
    resolution: null,
    ...extra,
  }
}

describe("the area of a drag", () => {
  const bounds = { width: 1000, height: 600 }

  it("makes the same area for a drag in any direction", () => {
    const expected = { x: 100, y: 50, width: 200, height: 150 }
    expect(areaBetween({ x: 100, y: 50 }, { x: 300, y: 200 }, bounds)).toEqual(expected)
    expect(areaBetween({ x: 300, y: 200 }, { x: 100, y: 50 }, bounds)).toEqual(expected)
    expect(areaBetween({ x: 300, y: 50 }, { x: 100, y: 200 }, bounds)).toEqual(expected)
  })

  it("stops at the edge of the window", () => {
    expect(areaBetween({ x: 900, y: 500 }, { x: 1400, y: 900 }, bounds)).toEqual({ x: 900, y: 500, width: 100, height: 100 })
    expect(areaBetween({ x: 50, y: 50 }, { x: -40, y: -9 }, bounds)).toEqual({ x: 0, y: 0, width: 50, height: 50 })
  })
})

describe("the size rule of an area", () => {
  it("takes no picture of an area under 16 x 16 pixels", () => {
    expect(MIN_SELECTION).toBe(16)
    expect(isSelectableArea({ x: 0, y: 0, width: 15, height: 200 })).toBe(false)
    expect(isSelectableArea({ x: 0, y: 0, width: 200, height: 15 })).toBe(false)
    expect(isSelectableArea({ x: 0, y: 0, width: 0, height: 0 })).toBe(false)
    expect(isSelectableArea({ x: 0, y: 0, width: 15.9, height: 16 })).toBe(false)
  })

  it("takes a picture of an area of 16 x 16 pixels or more", () => {
    expect(isSelectableArea({ x: 0, y: 0, width: 16, height: 16 })).toBe(true)
    expect(isSelectableArea({ x: 10, y: 10, width: 300, height: 17 })).toBe(true)
  })
})

describe("the comment rule", () => {
  it("needs 1 to 5,000 characters, and a blank comment does not count", () => {
    expect(commentProblem("")).not.toBeNull()
    expect(commentProblem("   \n ")).not.toBeNull()
    expect(commentProblem("x")).toBeNull()
    expect(commentProblem("x".repeat(COMMENT_LIMIT))).toBeNull()
    expect(commentProblem("x".repeat(COMMENT_LIMIT + 1))).toBe("Write a comment of 1 to 5000 characters.")
  })

  it("counts the characters", () => {
    expect(commentCounter("abc")).toBe("3 of 5000 characters")
  })
})

describe("the shrink steps", () => {
  it("has the steps 1, 3/4, 1/2, and 1/3", () => {
    expect(PICTURE_SCALES).toEqual([1, 0.75, 0.5, 1 / 3])
  })

  it("keeps the full size when it fits, and asks for no other size", () => {
    const asked: number[] = []
    const scale = firstFittingScale((candidate) => {
      asked.push(candidate)
      return PICTURE_LIMIT
    })
    expect(scale).toBe(1)
    expect(asked).toEqual([1])
  })

  it("shrinks to the first step that fits", () => {
    const asked: number[] = []
    const scale = firstFittingScale((candidate) => {
      asked.push(candidate)
      return candidate > 0.5 ? PICTURE_LIMIT + 1 : PICTURE_LIMIT - 1
    })
    expect(scale).toBe(0.5)
    expect(asked).toEqual([1, 0.75, 0.5])
  })

  it("gives null when even 1/3 is too large", () => {
    expect(firstFittingScale(() => PICTURE_LIMIT + 1)).toBeNull()
  })

  it("reads the size of a PNG data address from its base64", () => {
    // 1 x 1 PNG: 68 bytes.
    expect(pngBytesOf(BLANK_PNG)).toBe(68)
    expect(pngBytesOf("data:image/png;base64,QQ==")).toBe(1)
    expect(pngBytesOf("data:image/png;base64,QUI=")).toBe(2)
    expect(pngBytesOf("data:image/png;base64,QUJD")).toBe(3)
    expect(pngBytesOf("no comma")).toBe(0)
  })
})

describe("the screen and the theme of a report", () => {
  const closed = { palette: false, trash: false, history: false, settings: false, files: false }

  it("names the top dialog, else the editor", () => {
    expect(screenOf(closed)).toBe("editor")
    expect(screenOf({ ...closed, files: true })).toBe("files")
    expect(screenOf({ ...closed, settings: true, files: true })).toBe("settings")
    expect(screenOf({ ...closed, history: true, settings: true })).toBe("versions")
    expect(screenOf({ ...closed, trash: true, history: true })).toBe("trash")
    expect(screenOf({ ...closed, palette: true, trash: true })).toBe("palette")
  })

  it("reads light or dark from the color scheme, then from the background", () => {
    expect(themeKindOf("dark", "rgb(255, 255, 255)")).toBe("dark")
    expect(themeKindOf("light", "rgb(0, 0, 0)")).toBe("light")
    expect(themeKindOf("light dark", "rgb(20, 20, 24)")).toBe("dark")
    expect(themeKindOf("normal", "rgb(250, 250, 250)")).toBe("light")
    expect(themeKindOf("", "rgba(10, 10, 10, 1)")).toBe("dark")
    expect(themeKindOf("", "transparent")).toBe("light")
  })
})

describe("the scroll fix", () => {
  it("shifts a child back by the scroll distance", () => {
    expect(shiftedTranslate("none", 0, 120)).toBe("calc(0px - 0px) calc(0px - 120px)")
    expect(shiftedTranslate("", 5, 7)).toBe("calc(0px - 5px) calc(0px - 7px)")
  })

  it("keeps an earlier translate and its third value", () => {
    expect(shiftedTranslate("10px 20px", 3, 4)).toBe("calc(10px - 3px) calc(20px - 4px)")
    expect(shiftedTranslate("10px 20px 30px", 0, 1)).toBe("calc(10px - 0px) calc(20px - 1px) 30px")
    expect(shiftedTranslate("calc(1px + 2px) 5px", 1, 1)).toBe("calc(calc(1px + 2px) - 1px) calc(5px - 1px)")
  })
})

describe("the reports of the hub", () => {
  it("reads every field of a report", () => {
    expect(parseReport(raw(ID_A))).toEqual({
      id: ID_A,
      status: "Open",
      comment: "The count is cut off.",
      screen: "editor",
      document: "Notes",
      viewMode: "Editor",
      window: { width: 1280, height: 800 },
      theme: "light",
      createdAt: "2026-11-23T10:15:00.000Z",
      picture: { width: 320, height: 200, bytes: 4096 },
      resolution: null,
    })
  })

  it("reads a resolution, and a report with no document and no view mode", () => {
    const report = parseReport(raw(ID_A, { status: "Resolved", resolution: { note: "Fixed.", at: "2026-11-24T08:00:00.000Z" }, document: null, viewMode: null }))
    expect(report?.status).toBe("Resolved")
    expect(report?.resolution).toEqual({ note: "Fixed.", at: "2026-11-24T08:00:00.000Z" })
    expect(report?.document).toBeNull()
    expect(report?.viewMode).toBeNull()
  })

  it("skips a value that is no report", () => {
    expect(parseReport(null)).toBeNull()
    expect(parseReport("text")).toBeNull()
    expect(parseReport(raw("../x"))).toBeNull()
    expect(parseReport(raw(ID_A, { status: "Closed" }))).toBeNull()
    expect(parseReport(raw(ID_A, { theme: "blue" }))).toBeNull()
    expect(parseReport(raw(ID_A, { window: { width: "1" } }))).toBeNull()
    expect(parseReport(raw(ID_A, { picture: null }))).toBeNull()
  })

  it("orders open reports first, then resolved ones, newest first in each group", () => {
    const list = parseList({
      reports: [
        raw(ID_A, { status: "Resolved", resolution: { note: "", at: "x" } }),
        raw(ID_B),
        raw(ID_C, { status: "Resolved", resolution: { note: "", at: "x" } }),
        raw("20261123T091500Z-dddddd"),
        { broken: true },
      ],
    })
    expect(list?.reports.map((report) => report.id)).toEqual([ID_B, "20261123T091500Z-dddddd", ID_C, ID_A])
    expect(list?.open).toBe(2)
    expect(list?.resolved).toBe(2)
  })

  it("gives null for an answer that holds no list", () => {
    expect(parseList(null)).toBeNull()
    expect(parseList({ reports: "x" })).toBeNull()
  })

  it("sorts with the same rule as the hub", () => {
    const a = { id: "a", status: "Open" as const, createdAt: "2026-01-01T00:00:00.000Z" }
    const b = { id: "b", status: "Resolved" as const, createdAt: "2026-02-01T00:00:00.000Z" }
    expect([b, a].sort(reportOrder)).toEqual([a, b])
  })
})

describe("the words of the list", () => {
  it("names the number of open reports", () => {
    expect(openCountText(0)).toBe("No open reports.")
    expect(openCountText(1)).toBe("1 open report.")
    expect(openCountText(3)).toBe("3 open reports.")
  })

  it("names the facts of a report", () => {
    const report = parseReport(raw(ID_A))
    expect(report && reportFacts(report)).toBe("Screen: editor. Window: 1280 x 800. Theme: light. Document: Notes. View: Editor")
  })
})
