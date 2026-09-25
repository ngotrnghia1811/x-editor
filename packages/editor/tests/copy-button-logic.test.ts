import { describe, expect, it } from "vitest"
import { COPY_BUTTON_NAME, COPY_BUTTON_TEXT, COPY_FEEDBACK_MS, copyFeedback, pickCodeText } from "../src/code-block/copy-button-logic"

describe("code block Copy button", () => {
  it("has the accessible name Copy code and the visible text Copy", () => {
    expect(COPY_BUTTON_NAME).toBe("Copy code")
    expect(COPY_BUTTON_TEXT).toBe("Copy")
  })

  it("shows the result for about 1.5 seconds", () => {
    expect(COPY_FEEDBACK_MS).toBe(1500)
  })

  it("shows and announces Copied after a copy that worked", () => {
    expect(copyFeedback(true)).toEqual({ text: "Copied", announcement: "Copied", className: "is-copied" })
  })

  it("shows a failure and tells the user what to do after a copy that failed", () => {
    const feedback = copyFeedback(false)
    expect(feedback.text).toBe("Copy failed")
    expect(feedback.className).toBe("is-failed")
    expect(feedback.announcement).toContain("copy it with the keyboard")
  })

  it("copies the CodeMirror text first, then the placeholder text, and an empty text last", () => {
    expect(pickCodeText("const a = 1\nconst b = 2", "old")).toBe("const a = 1\nconst b = 2")
    expect(pickCodeText(null, "const a = 1")).toBe("const a = 1")
    expect(pickCodeText(null, null)).toBe("")
    // An empty code block copies an empty text, not the placeholder.
    expect(pickCodeText("", "stale")).toBe("")
  })
})
