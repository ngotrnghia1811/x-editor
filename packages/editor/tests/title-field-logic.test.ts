import { describe, expect, it } from "vitest"
import {
  resolveTitleCommit,
  TITLE_PLACEHOLDER,
  titleFieldValue,
  titleKeyAction,
  windowTitleFor,
  type TitleKeyEvent,
} from "../src/title/title-field-logic"

const derivedUntitled = { title: "Untitled", titleIsExplicit: false }
const derivedHeading = { title: "First heading", titleIsExplicit: false }
const explicit = { title: "My notes", titleIsExplicit: true }

function key(name: string, extra: Partial<TitleKeyEvent> = {}): TitleKeyEvent {
  return { key: name, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...extra }
}

describe("titleFieldValue", () => {
  it("shows a derived Untitled as an empty field with the Untitled placeholder", () => {
    expect(titleFieldValue(derivedUntitled)).toBe("")
    expect(TITLE_PLACEHOLDER).toBe("Untitled")
  })

  it("shows a derived heading title and an explicit title as text", () => {
    expect(titleFieldValue(derivedHeading)).toBe("First heading")
    expect(titleFieldValue(explicit)).toBe("My notes")
    expect(titleFieldValue({ title: "Untitled", titleIsExplicit: true })).toBe("Untitled")
  })

  it("shows nothing with no document", () => {
    expect(titleFieldValue(null)).toBe("")
  })
})

describe("resolveTitleCommit", () => {
  it("renames with the trimmed text, which makes the title explicit", () => {
    expect(resolveTitleCommit(derivedUntitled, "  Plan  ")).toEqual({ kind: "rename", title: "Plan" })
    expect(resolveTitleCommit(derivedHeading, "First heading, edited")).toEqual({ kind: "rename", title: "First heading, edited" })
    expect(resolveTitleCommit(explicit, "Other")).toEqual({ kind: "rename", title: "Other" })
  })

  it("writes nothing for unchanged text", () => {
    expect(resolveTitleCommit(explicit, "My notes")).toEqual({ kind: "none" })
    expect(resolveTitleCommit(explicit, " My notes ")).toEqual({ kind: "none" })
    expect(resolveTitleCommit(derivedHeading, "First heading")).toEqual({ kind: "none" })
  })

  it("clears an explicit title for an empty field, and writes nothing when the title already follows the document", () => {
    expect(resolveTitleCommit(explicit, "   ")).toEqual({ kind: "clear" })
    expect(resolveTitleCommit(derivedHeading, "")).toEqual({ kind: "none" })
    expect(resolveTitleCommit(derivedUntitled, "")).toEqual({ kind: "none" })
  })

  it("writes nothing with no document", () => {
    expect(resolveTitleCommit(null, "Plan")).toEqual({ kind: "none" })
  })
})

describe("titleKeyAction", () => {
  it("moves into the document on Enter, and on ArrowDown only with the caret at the end", () => {
    expect(titleKeyAction(key("Enter"), { caretAtEnd: false, dirty: false })).toBe("commit-and-enter-body")
    expect(titleKeyAction(key("ArrowDown"), { caretAtEnd: true, dirty: true })).toBe("commit-and-enter-body")
    expect(titleKeyAction(key("ArrowDown"), { caretAtEnd: false, dirty: true })).toBeNull()
  })

  it("reverts on Escape only when there is text to put back", () => {
    expect(titleKeyAction(key("Escape"), { caretAtEnd: true, dirty: true })).toBe("revert")
    expect(titleKeyAction(key("Escape"), { caretAtEnd: true, dirty: false })).toBeNull()
  })

  it("ignores a key during IME composition and a key with a modifier", () => {
    expect(titleKeyAction(key("Enter", { isComposing: true }), { caretAtEnd: true, dirty: true })).toBeNull()
    expect(titleKeyAction(key("Enter", { shiftKey: true }), { caretAtEnd: true, dirty: true })).toBeNull()
    expect(titleKeyAction(key("Escape", { metaKey: true }), { caretAtEnd: true, dirty: true })).toBeNull()
    expect(titleKeyAction(key("ArrowDown", { ctrlKey: true }), { caretAtEnd: true, dirty: true })).toBeNull()
    expect(titleKeyAction(key("a"), { caretAtEnd: true, dirty: true })).toBeNull()
  })
})

describe("windowTitleFor", () => {
  it("puts the document title before the application name", () => {
    expect(windowTitleFor("My notes")).toBe("My notes - x-editor")
    expect(windowTitleFor("  ")).toBe("x-editor")
    expect(windowTitleFor(null)).toBe("x-editor")
  })
})
