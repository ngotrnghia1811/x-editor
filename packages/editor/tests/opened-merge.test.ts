import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { mergeFileIntoRoom, type MergeConverter } from "../src/opened/opened-merge"

// Unit 35B: the merge of an outside edit into a document. The converter is a
// fake that keeps the text in a Y.Text, so the test needs no editor. The real
// converter has its own check in verify-opened-desktop.

const converter: MergeConverter = {
  markdownOf: (doc) => doc.getText("t").toString(),
  applyMarkdown: (doc, markdown) => {
    const text = doc.getText("t")
    text.delete(0, text.length)
    text.insert(0, markdown)
    return true
  },
}

function docWith(text: string): Y.Doc {
  const doc = new Y.Doc()
  doc.getText("t").insert(0, text)
  return doc
}

describe("merge of an outside edit (unit 35B)", () => {
  it("takes an outside edit when the document did not change", () => {
    const doc = docWith("one\ntwo\n")
    const result = mergeFileIntoRoom({ text: "one\ntwo\nthree\n", base: "one\ntwo\n" }, doc, converter)
    expect(result).toEqual({ outcome: "done", text: "one\ntwo\nthree\n", before: "one\ntwo\n" })
    expect(doc.getText("t").toString()).toBe("one\ntwo\nthree\n")
  })

  it("keeps an edit of the document that the file lacks", () => {
    const doc = docWith("ONE\ntwo\n")
    const result = mergeFileIntoRoom({ text: "one\ntwo\nthree\n", base: "one\ntwo\n" }, doc, converter)
    expect(result.text).toBe("ONE\ntwo\nthree\n")
    expect(result.before).toBe("ONE\ntwo\n")
  })

  it("keeps both texts when both sides changed the same line, the document first", () => {
    const doc = docWith("from the app\n")
    const result = mergeFileIntoRoom({ text: "from the file\n", base: "start\n" }, doc, converter)
    expect(result.text).toContain("from the app")
    expect(result.text).toContain("from the file")
    expect(result.text.indexOf("from the app")).toBeLessThan(result.text.indexOf("from the file"))
  })

  it("takes the file text for an empty document", () => {
    const doc = docWith("")
    const result = mergeFileIntoRoom({ text: "# Hello\n", base: "# Old\n" }, doc, converter)
    expect(result).toEqual({ outcome: "done", text: "# Hello\n", before: "" })
  })

  it("merges with no base, from the lines that the two texts share", () => {
    const doc = docWith("a\nb\n")
    const result = mergeFileIntoRoom({ text: "a\nb\nc\n", base: null }, doc, converter)
    expect(result.text).toContain("c")
  })

  it("does not touch the document when the merge gives the same text", () => {
    const doc = docWith("same\n")
    let applied = 0
    const counting: MergeConverter = {
      markdownOf: converter.markdownOf,
      applyMarkdown: (target, markdown) => {
        applied += 1
        return converter.applyMarkdown(target, markdown)
      },
    }
    const result = mergeFileIntoRoom({ text: "same\n", base: "same\n" }, doc, counting)
    expect(applied).toBe(0)
    expect(result).toEqual({ outcome: "done", text: "same\n", before: "same\n" })
  })
})
