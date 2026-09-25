import { describe, expect, it } from "vitest"
import { escapeHandledElsewhere, focusModeKeyAction, parseStoredFocusMode, type FocusModeKeyEvent } from "../src/focus-mode/focus-mode-logic"
import { TOGGLE_FOCUS_MODE_SHORTCUT } from "../src/editor/shortcuts"

function key(key: string, modifiers: Partial<FocusModeKeyEvent> = {}): FocusModeKeyEvent {
  return { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, handledElsewhere: false, isComposing: false, ...modifiers }
}

describe("focus mode keys", () => {
  it("uses Mod-Shift-Enter", () => {
    expect(TOGGLE_FOCUS_MODE_SHORTCUT).toBe("Mod-Shift-Enter")
  })

  it("toggles with Cmd+Shift+Enter on macOS and Ctrl+Shift+Enter elsewhere", () => {
    expect(focusModeKeyAction(key("Enter", { metaKey: true, shiftKey: true }), TOGGLE_FOCUS_MODE_SHORTCUT, true, false)).toBe("toggle")
    expect(focusModeKeyAction(key("Enter", { ctrlKey: true, shiftKey: true }), TOGGLE_FOCUS_MODE_SHORTCUT, false, true)).toBe("toggle")
    expect(focusModeKeyAction(key("Enter", { ctrlKey: true, shiftKey: true }), TOGGLE_FOCUS_MODE_SHORTCUT, true, false)).toBeNull()
    expect(focusModeKeyAction(key("Enter", { metaKey: true }), TOGGLE_FOCUS_MODE_SHORTCUT, true, false)).toBeNull()
  })

  it("leaves focus mode with a plain Escape only while it is on", () => {
    expect(focusModeKeyAction(key("Escape"), TOGGLE_FOCUS_MODE_SHORTCUT, true, true)).toBe("exit")
    expect(focusModeKeyAction(key("Escape"), TOGGLE_FOCUS_MODE_SHORTCUT, true, false)).toBeNull()
    expect(focusModeKeyAction(key("Escape", { shiftKey: true }), TOGGLE_FOCUS_MODE_SHORTCUT, true, true)).toBeNull()
  })

  it("leaves an Escape that another control handled alone", () => {
    expect(focusModeKeyAction(key("Escape", { handledElsewhere: true }), TOGGLE_FOCUS_MODE_SHORTCUT, true, true)).toBeNull()
  })

  it("counts an Escape as handled elsewhere when it closed a menu or a control, not for the document text alone", () => {
    // ProseMirror calls preventDefault for selectParentNode, but nothing closed.
    expect(escapeHandledElsewhere({ defaultPrevented: true, fromEditorText: true, floatingMenuOpen: false })).toBe(false)
    // A Crepe menu was open, so this Escape closed it.
    expect(escapeHandledElsewhere({ defaultPrevented: true, fromEditorText: true, floatingMenuOpen: true })).toBe(true)
    // The palette or an inline form handled it.
    expect(escapeHandledElsewhere({ defaultPrevented: true, fromEditorText: false, floatingMenuOpen: false })).toBe(true)
    expect(escapeHandledElsewhere({ defaultPrevented: false, fromEditorText: false, floatingMenuOpen: false })).toBe(false)
  })

  it("ignores keys during an IME composition", () => {
    expect(focusModeKeyAction(key("Escape", { isComposing: true }), TOGGLE_FOCUS_MODE_SHORTCUT, true, true)).toBeNull()
  })

  it("reads the saved state", () => {
    expect(parseStoredFocusMode("1")).toBe(true)
    expect(parseStoredFocusMode(null)).toBe(false)
    expect(parseStoredFocusMode("0")).toBe(false)
  })
})
