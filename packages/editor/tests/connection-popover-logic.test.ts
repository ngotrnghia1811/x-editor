import { describe, expect, it, vi } from "vitest"
import {
  closesOnFocusOut,
  closesOnKey,
  closesOnPointerDown,
  createDisclosure,
  focusAfterClose,
  type PopoverKeyEvent,
} from "../src/collab/connection-popover-logic"
import { hasDiagnosticsFlag, withDiagnosticsFlag } from "../src/diagnostics/diagnostics-flag"

function key(name: string, extra: Partial<PopoverKeyEvent> = {}): PopoverKeyEvent {
  return { key: name, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...extra }
}

describe("connection popover disclosure", () => {
  it("opens, closes, and toggles, with one callback for each real change", () => {
    const onChange = vi.fn()
    const disclosure = createDisclosure(onChange)
    expect(disclosure.isOpen()).toBe(false)
    disclosure.open()
    disclosure.open()
    expect(onChange.mock.calls).toEqual([[true]])
    expect(disclosure.close("escape")).toBe("toggle")
    expect(disclosure.close("escape")).toBeNull()
    expect(onChange.mock.calls).toEqual([[true], [false]])
    disclosure.toggle()
    expect(disclosure.isOpen()).toBe(true)
    disclosure.toggle()
    expect(disclosure.isOpen()).toBe(false)
  })

  it("returns the focus to the button after Escape only", () => {
    expect(focusAfterClose("escape")).toBe("toggle")
    expect(focusAfterClose("outside-pointer")).toBe("keep")
    expect(focusAfterClose("focus-left")).toBe("keep")
    expect(focusAfterClose("toggle")).toBe("keep")
  })

  it("closes on a plain Escape while open", () => {
    expect(closesOnKey(key("Escape"), true)).toBe(true)
    expect(closesOnKey(key("Escape"), false)).toBe(false)
    expect(closesOnKey(key("Escape", { isComposing: true }), true)).toBe(false)
    expect(closesOnKey(key("Escape", { shiftKey: true }), true)).toBe(false)
    expect(closesOnKey(key("Enter"), true)).toBe(false)
  })

  it("closes on a pointer press outside the control only", () => {
    expect(closesOnPointerDown(true, false)).toBe(true)
    expect(closesOnPointerDown(true, true)).toBe(false)
    expect(closesOnPointerDown(false, false)).toBe(false)
  })

  it("closes when the focus moves to the page outside the control, and stays open when the focus leaves the window", () => {
    expect(closesOnFocusOut(true, "outside")).toBe(true)
    expect(closesOnFocusOut(true, "inside")).toBe(false)
    expect(closesOnFocusOut(true, "none")).toBe(false)
    expect(closesOnFocusOut(false, "outside")).toBe(false)
  })
})

describe("diagnostics link", () => {
  it("turns the flag on and off and keeps the room", () => {
    const base = "http://127.0.0.1:5173/?room=abc"
    const on = withDiagnosticsFlag(base, true)
    expect(on).toBe("http://127.0.0.1:5173/?room=abc&diagnostics=1")
    expect(hasDiagnosticsFlag(on)).toBe(true)
    expect(withDiagnosticsFlag(on, false)).toBe(base)
    expect(hasDiagnosticsFlag(base)).toBe(false)
  })

  it("keeps a file:// address of the desktop app", () => {
    expect(withDiagnosticsFlag("file:///app/editor/index.html?room=r1", true)).toBe("file:///app/editor/index.html?room=r1&diagnostics=1")
  })
})
