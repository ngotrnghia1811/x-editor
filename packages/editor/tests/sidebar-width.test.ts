import { describe, expect, it } from "vitest"
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  KEY_STEP,
  MAX_SIDEBAR_WIDTH,
  maxSidebarWidth,
  MIN_SIDEBAR_WIDTH,
  parseStoredWidth,
  widthAfterKey,
} from "../src/sidebar/sidebar-width"

const WIDE = 1600

describe("sidebar width rules", () => {
  it("keeps the width between the minimum and the maximum", () => {
    expect(clampSidebarWidth(10, WIDE)).toBe(MIN_SIDEBAR_WIDTH)
    expect(clampSidebarWidth(5000, WIDE)).toBe(MAX_SIDEBAR_WIDTH)
    expect(clampSidebarWidth(300.4, WIDE)).toBe(300)
    expect(clampSidebarWidth(Number.NaN, WIDE)).toBe(DEFAULT_SIDEBAR_WIDTH)
  })

  it("leaves the editor room in a narrow window, and never goes below the minimum", () => {
    expect(maxSidebarWidth(700)).toBe(340)
    expect(clampSidebarWidth(460, 700)).toBe(340)
    expect(maxSidebarWidth(300)).toBe(MIN_SIDEBAR_WIDTH)
  })

  it("reads a saved width, and gives the default for a missing or broken value", () => {
    expect(parseStoredWidth("320", WIDE)).toBe(320)
    expect(parseStoredWidth(null, WIDE)).toBe(DEFAULT_SIDEBAR_WIDTH)
    expect(parseStoredWidth("wide", WIDE)).toBe(DEFAULT_SIDEBAR_WIDTH)
    expect(parseStoredWidth("9999", WIDE)).toBe(MAX_SIDEBAR_WIDTH)
  })

  it("moves one step per arrow key, four steps with Shift, and to the ends with Home and End", () => {
    expect(widthAfterKey("ArrowRight", false, 240, WIDE)).toBe(240 + KEY_STEP)
    expect(widthAfterKey("ArrowLeft", false, 240, WIDE)).toBe(240 - KEY_STEP)
    expect(widthAfterKey("ArrowRight", true, 240, WIDE)).toBe(240 + 4 * KEY_STEP)
    expect(widthAfterKey("ArrowLeft", false, MIN_SIDEBAR_WIDTH, WIDE)).toBe(MIN_SIDEBAR_WIDTH)
    expect(widthAfterKey("Home", false, 300, WIDE)).toBe(MIN_SIDEBAR_WIDTH)
    expect(widthAfterKey("End", false, 300, WIDE)).toBe(MAX_SIDEBAR_WIDTH)
    expect(widthAfterKey("Enter", false, 300, WIDE)).toBeNull()
    expect(widthAfterKey("ArrowUp", false, 300, WIDE)).toBeNull()
  })
})
