import { describe, expect, it } from "vitest"
import {
  createInlineEditSession,
  inlineEditBlurAction,
  inlineEditKeyAction,
  placeInlineForm,
  readImageFormValues,
  readLinkFormValues,
  resolveRenameTitle,
} from "../src/editor/inline-edit-logic"

// Round 20, C1 item 1: the inline rename field and the inline link and
// image form replace `window.prompt`, which the Electron renderer does not
// support. These are the parts of that editing that need no DOM.
describe("inlineEditKeyAction", () => {
  it("submits on Enter and cancels on Escape", () => {
    expect(inlineEditKeyAction("Enter", false)).toBe("submit")
    expect(inlineEditKeyAction("Escape", false)).toBe("cancel")
  })

  it("ignores every other key", () => {
    expect(inlineEditKeyAction("a", false)).toBeNull()
    expect(inlineEditKeyAction("Tab", false)).toBeNull()
  })

  it("ignores Enter and Escape while an input method editor composes a character", () => {
    expect(inlineEditKeyAction("Enter", true)).toBeNull()
    expect(inlineEditKeyAction("Escape", true)).toBeNull()
  })
})

describe("inlineEditBlurAction", () => {
  const facts = { focusMovedToElement: false, pointerDownOutside: false, documentHasFocus: true }

  it("saves when the focus moves to another element of the page", () => {
    expect(inlineEditBlurAction({ ...facts, focusMovedToElement: true })).toBe("commit")
    expect(inlineEditBlurAction({ ...facts, focusMovedToElement: true, documentHasFocus: false })).toBe("commit")
  })

  it("saves after a click elsewhere, also on an element that takes no focus", () => {
    expect(inlineEditBlurAction({ ...facts, pointerDownOutside: true })).toBe("commit")
  })

  it("keeps the field open when the window loses the focus", () => {
    expect(inlineEditBlurAction({ ...facts, documentHasFocus: false })).toBe("keep")
  })

  it("puts the focus back in the field after a focus loss with no user action in the page", () => {
    expect(inlineEditBlurAction(facts)).toBe("refocus")
  })
})

describe("createInlineEditSession", () => {
  function recordingSession() {
    const calls: string[] = []
    const session = createInlineEditSession<string>({
      onCommit: (value) => calls.push(`commit:${value}`),
      onCancel: () => calls.push("cancel"),
    })
    return { calls, session }
  }

  it("commits once, even when a blur after Enter commits a second time", () => {
    const { calls, session } = recordingSession()
    session.commit("First")
    session.commit("Second")
    expect(calls).toEqual(["commit:First"])
    expect(session.isSettled()).toBe(true)
  })

  it("keeps a cancel when the blur that follows Escape tries to commit", () => {
    const { calls, session } = recordingSession()
    session.cancel()
    session.commit("typed text")
    expect(calls).toEqual(["cancel"])
  })

  it("is not settled before the first call", () => {
    const { session } = recordingSession()
    expect(session.isSettled()).toBe(false)
  })
})

describe("resolveRenameTitle", () => {
  it("returns the trimmed new title", () => {
    expect(resolveRenameTitle("Old title", "  New title  ")).toBe("New title")
  })

  it("cancels on empty or whitespace-only text", () => {
    expect(resolveRenameTitle("Old title", "")).toBeNull()
    expect(resolveRenameTitle("Old title", "   \t ")).toBeNull()
  })

  it("writes nothing when the title did not change", () => {
    expect(resolveRenameTitle("Same", "Same")).toBeNull()
    expect(resolveRenameTitle("Same", "  Same ")).toBeNull()
  })
})

describe("readLinkFormValues and readImageFormValues", () => {
  it("reads a trimmed link URL", () => {
    expect(readLinkFormValues({ url: " https://example.com/a " })).toEqual({ href: "https://example.com/a" })
  })

  it("returns null for an empty or missing link URL", () => {
    expect(readLinkFormValues({ url: "  " })).toBeNull()
    expect(readLinkFormValues({})).toBeNull()
  })

  it("reads an image URL with optional alt text", () => {
    expect(readImageFormValues({ src: " pic.png ", alt: " A cat " })).toEqual({ src: "pic.png", alt: "A cat" })
    expect(readImageFormValues({ src: "pic.png" })).toEqual({ src: "pic.png", alt: "" })
  })

  it("returns null for an image with no URL", () => {
    expect(readImageFormValues({ src: " ", alt: "A cat" })).toBeNull()
  })
})

describe("placeInlineForm", () => {
  const base = { containerLeft: 100, containerTop: 50, containerWidth: 600, formWidth: 300, gap: 6 }

  it("places the form under the selection start, in container coordinates", () => {
    expect(placeInlineForm({ ...base, anchorLeft: 250, anchorBottom: 200 })).toEqual({ left: 150, top: 156 })
  })

  it("keeps the form inside the right edge of the container", () => {
    expect(placeInlineForm({ ...base, anchorLeft: 650, anchorBottom: 200 }).left).toBe(300)
  })

  it("keeps the form inside the left edge of the container", () => {
    expect(placeInlineForm({ ...base, anchorLeft: 20, anchorBottom: 200 }).left).toBe(0)
  })

  it("pins the form to the left edge when the form is wider than the container", () => {
    expect(placeInlineForm({ ...base, formWidth: 900, anchorLeft: 400, anchorBottom: 200 }).left).toBe(0)
  })
})
