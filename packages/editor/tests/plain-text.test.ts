import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { prosemirrorToYDoc } from "y-prosemirror"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { extractPlainText, PROSEMIRROR_FRAGMENT_NAME } from "../src/search/plain-text"
import { testSchema } from "./pm-test-schema"

// Unit 24C, O1: the search reads the text of a closed document from its
// `Y.Doc`, with no editor. `prosemirrorToYDoc` writes a ProseMirror
// document in the same form as the live editor (`ySyncPlugin`).
const { doc, paragraph, heading, code_block: codeBlock, hr } = testSchema.nodes
const strong = testSchema.marks.strong

function yDocOf(...blocks: PMNode[]): Y.Doc {
  return prosemirrorToYDoc(doc!.create(null, blocks), PROSEMIRROR_FRAGMENT_NAME)
}

describe("extractPlainText", () => {
  it("reads every block, with one line break after each block, and no mark syntax", () => {
    const yDoc = yDocOf(
      heading!.create({ level: 1 }, testSchema.text("Title line")),
      paragraph!.create(null, [testSchema.text("Hello "), testSchema.text("bold", [strong!.create()]), testSchema.text(" world")]),
      hr!.create(),
      codeBlock!.create(null, testSchema.text("const x = 1")),
    )
    expect(extractPlainText(yDoc)).toBe("Title line\nHello bold world\n\nconst x = 1\n")
  })

  it("gives the empty string for a document that holds nothing", () => {
    expect(extractPlainText(new Y.Doc())).toBe("")
  })

  it("follows a later edit of the same Y.Doc", () => {
    const yDoc = yDocOf(paragraph!.create(null, testSchema.text("first")))
    const block = yDoc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME).get(0) as Y.XmlElement
    ;(block.get(0) as Y.XmlText).insert(5, " and second")
    expect(extractPlainText(yDoc)).toBe("first and second\n")
  })
})
