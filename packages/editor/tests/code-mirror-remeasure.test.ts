import { EditorState } from "@codemirror/state"
import { describe, expect, it } from "vitest"
import { remeasureExtension } from "../src/code-block/code-mirror-remeasure"
import { isStyleAttribute, STYLE_ATTRIBUTES } from "../src/code-block/code-mirror-remeasure-logic"

describe("remeasureExtension (unit 32C)", () => {
  it("goes into the state of an editor next to other extensions, and one editor can hold only one copy", () => {
    expect(() => EditorState.create({ doc: "a\nb", extensions: [remeasureExtension()] })).not.toThrow()
    // A second copy in one state names the same compartment twice.
    expect(() => EditorState.create({ doc: "a", extensions: [remeasureExtension(), remeasureExtension()] })).toThrow()
  })

  it("lets two editors hold the extension at the same time", () => {
    const extension = remeasureExtension()
    expect(() => [EditorState.create({ extensions: [extension] }), EditorState.create({ extensions: [extension] })]).not.toThrow()
  })
})

describe("isStyleAttribute (unit 32C)", () => {
  it("accepts the attributes of <html> that change the height of a line", () => {
    for (const name of ["style", "data-x-theme", "data-x-colors", "class"]) expect(isStyleAttribute(name)).toBe(true)
  })

  it("rejects other attributes and a missing name", () => {
    for (const name of ["lang", "dir", "data-section", "id", ""]) expect(isStyleAttribute(name)).toBe(false)
    expect(isStyleAttribute(null)).toBe(false)
  })

  it("lists every accepted attribute once, for the filter of the observer", () => {
    expect(new Set(STYLE_ATTRIBUTES).size).toBe(STYLE_ATTRIBUTES.length)
    expect(STYLE_ATTRIBUTES.every((name) => isStyleAttribute(name))).toBe(true)
  })
})
