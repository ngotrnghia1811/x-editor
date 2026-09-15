import { Schema } from "@milkdown/kit/prose/model"
import { describe, expect, it } from "vitest"
import { deriveTitleFromDoc, UNTITLED } from "../src/documents/derive-title"

// A minimal real `prosemirror-model` schema, not a hand-rolled stand-in
// object, so `deriveTitleFromDoc` runs against the real `Node` shape it
// will see from a live editor's `view.state.doc`.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block" },
    heading: {
      content: "inline*",
      group: "block",
      attrs: { level: { default: 1 } },
    },
    text: { group: "inline" },
  },
})

describe("deriveTitleFromDoc", () => {
  it("uses the text of a level-1 heading that opens the document", () => {
    const doc = schema.node("doc", null, [
      schema.node("heading", { level: 1 }, schema.text("My Document Title")),
      schema.node("paragraph", null, schema.text("Body text.")),
    ])

    expect(deriveTitleFromDoc(doc)).toBe("My Document Title")
  })

  it("falls back to Untitled when the first block is a paragraph, not a heading", () => {
    const doc = schema.node("doc", null, [schema.node("paragraph", null, schema.text("Just a paragraph."))])

    expect(deriveTitleFromDoc(doc)).toBe(UNTITLED)
  })

  it("falls back to Untitled for a level-2 heading, section 2.6 names level-1 only", () => {
    const doc = schema.node("doc", null, [schema.node("heading", { level: 2 }, schema.text("Not a level 1"))])

    expect(deriveTitleFromDoc(doc)).toBe(UNTITLED)
  })

  it("falls back to Untitled for an empty level-1 heading", () => {
    const doc = schema.node("doc", null, [schema.node("heading", { level: 1 }, [])])

    expect(deriveTitleFromDoc(doc)).toBe(UNTITLED)
  })
})
