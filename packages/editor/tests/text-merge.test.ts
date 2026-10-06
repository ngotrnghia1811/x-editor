import { describe, expect, it } from "vitest"
import { applyTextChanges, diffSequences, droppedWords, mergeThreeWay, splitLines, textChanges } from "../src/view-mode/text-merge"

// Unit 28B: the text rules of the editable Markdown source.

// A small random text generator with a fixed seed, so a failure repeats.
function randomTexts(seed: number, count: number): string[] {
  let state = seed
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  const pieces = ["# Title\n", "\n", "Alpha beta.\n", "- item\n", "> quote\n", "word ", "😀", "x", "\n\n", "**bold** "]
  return Array.from({ length: count }, () => Array.from({ length: Math.floor(next() * 12) }, () => pieces[Math.floor(next() * pieces.length)]).join(""))
}

describe("diffSequences (unit 28B)", () => {
  it("finds no hunk for two equal lists, and one hunk for one change", () => {
    expect(diffSequences([1, 2, 3], [1, 2, 3])).toEqual([])
    expect(diffSequences([1, 2, 3], [1, 9, 3])).toEqual([{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 }])
  })

  it("keeps two separate changes apart", () => {
    expect(diffSequences(["a", "b", "c", "d", "e"], ["A", "b", "c", "d", "E"])).toEqual([
      { aStart: 0, aEnd: 1, bStart: 0, bEnd: 1 },
      { aStart: 4, aEnd: 5, bStart: 4, bEnd: 5 },
    ])
  })

  it("gives one hunk for the changed middle above the edit limit", () => {
    const a = Array.from({ length: 50 }, (_, index) => index)
    const b = a.map((value) => value + 1000)
    expect(diffSequences(a, b, Object.is, 10)).toEqual([{ aStart: 0, aEnd: 50, bStart: 0, bEnd: 50 }])
  })
})

describe("textChanges (unit 28B)", () => {
  it("turns any text into any other text", () => {
    const texts = randomTexts(7, 120)
    for (let index = 0; index + 1 < texts.length; index += 1) {
      const before = texts[index] as string
      const after = texts[index + 1] as string
      expect(applyTextChanges(before, textChanges(before, after))).toBe(after)
    }
  })

  it("changes only the changed characters, so a caret elsewhere stays", () => {
    const before = "# Title\n\n* one\n* two\n\nEnd text.\n"
    const after = "# Title\n\n- one\n- two\n\nEnd text.\n"
    const changes = textChanges(before, after)
    expect(changes).toEqual([
      { from: 9, to: 10, insert: "-" },
      { from: 15, to: 16, insert: "-" },
    ])
  })

  it("never splits an emoji", () => {
    const changes = textChanges("a😀b", "a😃b")
    expect(changes).toEqual([{ from: 1, to: 3, insert: "😃" }])
  })

  it("keeps the line breaks in the lines", () => {
    expect(splitLines("a\n\nb")).toEqual(["a\n", "\n", "b"])
    expect(splitLines("")).toEqual([])
  })
})

describe("mergeThreeWay (unit 28B)", () => {
  const base = "# Notes\n\nAlpha paragraph.\n\nBeta paragraph.\n\nGamma paragraph.\n"

  it("keeps a typed edit and a remote edit in other paragraphs", () => {
    const ours = base.replace("Alpha paragraph.", "Alpha paragraph, typed here.")
    const theirs = base.replace("Gamma paragraph.", "Gamma paragraph, from the other machine.")
    const merged = mergeThreeWay(base, ours, theirs)
    expect(merged.conflicts).toBe(0)
    expect(merged.text).toBe("# Notes\n\nAlpha paragraph, typed here.\n\nBeta paragraph.\n\nGamma paragraph, from the other machine.\n")
  })

  it("merges two edits of one paragraph character by character", () => {
    const ours = base.replace("Beta paragraph.", "Typed Beta paragraph.")
    const theirs = base.replace("Beta paragraph.", "Beta paragraph. Remote end.")
    const merged = mergeThreeWay(base, ours, theirs)
    expect(merged.conflicts).toBe(0)
    expect(merged.text).toContain("Typed Beta paragraph. Remote end.\n")
  })

  it("keeps both versions when both sides changed the same words", () => {
    const ours = base.replace("Beta paragraph.", "Beta typed.")
    const theirs = base.replace("Beta paragraph.", "Beta remote.")
    const merged = mergeThreeWay(base, ours, theirs)
    expect(merged.conflicts).toBe(1)
    expect(merged.text).toContain("Beta remote.\nBeta typed.\n")
    expect(merged.text).toContain("Alpha paragraph.")
    expect(merged.text).toContain("Gamma paragraph.")
  })

  it("keeps a remote paragraph that arrived at the end and a typed paragraph at the end", () => {
    const ours = `${base}\nTyped last.\n`
    const theirs = `${base}\nRemote last.\n`
    const merged = mergeThreeWay(base, ours, theirs)
    expect(merged.text).toContain("Typed last.")
    expect(merged.text).toContain("Remote last.")
  })

  it("takes one side as it is when the other side has no change", () => {
    expect(mergeThreeWay(base, base, "x\n")).toEqual({ text: "x\n", conflicts: 0 })
    expect(mergeThreeWay(base, "y\n", base)).toEqual({ text: "y\n", conflicts: 0 })
  })

  it("loses no line of either side for random edits", () => {
    const texts = randomTexts(11, 90)
    for (let index = 0; index + 2 < texts.length; index += 3) {
      const start = texts[index] as string
      const ours = start + (texts[index + 1] as string) + "OURS-LINE\n"
      const theirs = "THEIRS-LINE\n" + start + (texts[index + 2] as string)
      const merged = mergeThreeWay(start, ours, theirs).text
      expect(merged).toContain("OURS-LINE")
      expect(merged).toContain("THEIRS-LINE")
    }
  })
})

describe("droppedWords (unit 28B)", () => {
  it("names the words that the document did not keep", () => {
    expect(droppedWords("Text [a][ref]\n\n[ref]: https://example.com\n", "Text [a](https://example.com)\n")).toEqual(["ref"])
    expect(droppedWords("* one\n* two\n", "- one\n- two\n")).toEqual([])
  })

  it("does not count the letters of an HTML entity", () => {
    expect(droppedWords("Tom &amp; Jerry\n", "Tom & Jerry\n")).toEqual([])
  })
})
