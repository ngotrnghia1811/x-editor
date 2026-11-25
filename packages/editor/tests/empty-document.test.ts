import { describe, expect, it } from "vitest"
import { isEmptyDocument } from "../src/workspace/empty-document"
import { testSchema } from "./pm-test-schema"

// Unit 35B: the check that keeps a seed out of a room that holds content.

const s = testSchema

describe("isEmptyDocument (unit 35B)", () => {
  it("is true for a new room: one empty paragraph", () => {
    expect(isEmptyDocument(s.node("doc", null, [s.node("paragraph")]))).toBe(true)
  })

  it("is true for a room with only empty paragraphs", () => {
    expect(isEmptyDocument(s.node("doc", null, [s.node("paragraph"), s.node("paragraph")]))).toBe(true)
  })

  it("is false for one character of text", () => {
    expect(isEmptyDocument(s.node("doc", null, [s.node("paragraph", null, [s.text("a")])]))).toBe(false)
  })

  it("is false for a heading, even with no text", () => {
    expect(isEmptyDocument(s.node("doc", null, [s.node("heading", { level: 1 })]))).toBe(false)
  })

  it("is false for a divider alone, a block with no text", () => {
    expect(isEmptyDocument(s.node("doc", null, [s.node("hr")]))).toBe(false)
  })

  it("is false when a text block follows empty paragraphs", () => {
    expect(isEmptyDocument(s.node("doc", null, [s.node("paragraph"), s.node("paragraph", null, [s.text("x")])]))).toBe(false)
  })
})
