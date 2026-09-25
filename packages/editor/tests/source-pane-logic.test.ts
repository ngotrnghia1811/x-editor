import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createSourcePaneController,
  parseStoredSourcePane,
  SOURCE_PANE_DEBOUNCE_MS,
  sourcePaneLayout,
} from "../src/source-pane/source-pane-logic"

function setup() {
  const render = vi.fn<(markdown: string | null) => void>()
  let text = "# One\n"
  const read = vi.fn(() => text)
  const controller = createSourcePaneController({ render })
  return {
    render,
    read,
    controller,
    setText: (next: string) => {
      text = next
    },
  }
}

describe("source pane controller", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("never serializes while the pane is closed", () => {
    const { controller, read, render } = setup()
    controller.attach(read)
    controller.noteChange()
    vi.advanceTimersByTime(SOURCE_PANE_DEBOUNCE_MS * 5)
    expect(read).not.toHaveBeenCalled()
    expect(render).not.toHaveBeenCalled()
    expect(controller.isVisible()).toBe(false)
  })

  it("paints the export text at once when the pane opens", () => {
    const { controller, read, render } = setup()
    controller.attach(read)
    controller.setOpen(true)
    expect(read).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenLastCalledWith("# One\n")
  })

  it("debounces a run of edits into one serialization after the last edit", () => {
    const { controller, read, render, setText } = setup()
    controller.attach(read)
    controller.setOpen(true)
    read.mockClear()
    for (let index = 0; index < 5; index += 1) {
      controller.noteChange()
      vi.advanceTimersByTime(SOURCE_PANE_DEBOUNCE_MS - 1)
    }
    expect(read).not.toHaveBeenCalled()
    setText("# One\n\nTwo\n")
    vi.advanceTimersByTime(1)
    expect(read).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenLastCalledWith("# One\n\nTwo\n")
  })

  it("keeps the debounce between 150 and 250 ms", () => {
    expect(SOURCE_PANE_DEBOUNCE_MS).toBeGreaterThanOrEqual(150)
    expect(SOURCE_PANE_DEBOUNCE_MS).toBeLessThanOrEqual(250)
  })

  it("drops a pending serialization when the pane closes", () => {
    const { controller, read } = setup()
    controller.attach(read)
    controller.setOpen(true)
    read.mockClear()
    controller.noteChange()
    controller.setOpen(false)
    vi.advanceTimersByTime(SOURCE_PANE_DEBOUNCE_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })

  it("hides in focus mode with no serialization, and paints again when focus mode ends", () => {
    const { controller, read, render } = setup()
    controller.attach(read)
    controller.setOpen(true)
    controller.setSuppressed(true)
    read.mockClear()
    controller.noteChange()
    vi.advanceTimersByTime(SOURCE_PANE_DEBOUNCE_MS * 2)
    expect(read).not.toHaveBeenCalled()
    expect(controller.isOpen()).toBe(true)
    controller.setSuppressed(false)
    expect(read).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenLastCalledWith("# One\n")
  })

  it("shows the new document after a switch, and nothing between the two documents", () => {
    const { controller, read, render } = setup()
    controller.attach(read)
    controller.setOpen(true)
    controller.detach()
    expect(render).toHaveBeenLastCalledWith(null)
    const readOther = vi.fn(() => "Other document\n")
    controller.attach(readOther)
    expect(render).toHaveBeenLastCalledWith("Other document\n")
  })

  it("reads the text now for the Copy button, and cancels the pending paint", () => {
    const { controller, read, render, setText } = setup()
    expect(controller.readNow()).toBeNull()
    controller.attach(read)
    controller.setOpen(true)
    controller.noteChange()
    setText("# Newest\n")
    expect(controller.readNow()).toBe("# Newest\n")
    expect(render).toHaveBeenLastCalledWith("# Newest\n")
    read.mockClear()
    vi.advanceTimersByTime(SOURCE_PANE_DEBOUNCE_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })
})

describe("source pane storage and layout", () => {
  it("reads the saved open state", () => {
    expect(parseStoredSourcePane("1")).toBe(true)
    expect(parseStoredSourcePane(null)).toBe(false)
    expect(parseStoredSourcePane("true")).toBe(false)
  })

  it("puts the pane beside the editor only when 360 plus 280 pixels fit", () => {
    expect(sourcePaneLayout(640)).toBe("side")
    expect(sourcePaneLayout(1200)).toBe("side")
    expect(sourcePaneLayout(639)).toBe("below")
    expect(sourcePaneLayout(360)).toBe("below")
  })
})
