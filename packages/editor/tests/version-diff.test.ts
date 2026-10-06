import { describe, expect, it } from "vitest"
import { diffSequences, diffText, splitWords, summarizeDiff } from "../src/history/version-diff"
import { diffSummaryText, gapText, versionSizeText } from "../src/history/history-panel"

// Unit 27B, S4: the changes that the History dialog shows. "added" is text
// that the document holds now and the version does not, "removed" is text
// of the version that the document does not hold now.
describe("diffSequences", () => {
  it("finds the shortest edit of two lists, with the removed run before the added run", () => {
    const runs = diffSequences(["a", "b", "c", "d"], ["a", "x", "c", "d", "e"])
    expect(runs).toEqual([
      { kind: "same", items: ["a"] },
      { kind: "removed", items: ["b"] },
      { kind: "added", items: ["x"] },
      { kind: "same", items: ["c", "d"] },
      { kind: "added", items: ["e"] },
    ])
  })

  it("keeps a middle item that both lists hold", () => {
    expect(diffSequences(["x", "a", "y"], ["p", "a", "q"])).toEqual([
      { kind: "removed", items: ["x"] },
      { kind: "added", items: ["p"] },
      { kind: "same", items: ["a"] },
      { kind: "removed", items: ["y"] },
      { kind: "added", items: ["q"] },
    ])
  })

  it("gives one removed and one added run above the edit limit", () => {
    expect(diffSequences(["a", "b", "c"], ["x", "y", "z"], 2)).toEqual([
      { kind: "removed", items: ["a", "b", "c"] },
      { kind: "added", items: ["x", "y", "z"] },
    ])
  })

  it("handles empty lists", () => {
    expect(diffSequences([], [])).toEqual([])
    expect(diffSequences(["a"], [])).toEqual([{ kind: "removed", items: ["a"] }])
    expect(diffSequences([], ["a"])).toEqual([{ kind: "added", items: ["a"] }])
  })
})

describe("diffText", () => {
  it("marks the words that changed inside a block, not the whole block", () => {
    const parts = diffText("Intro\nThe quick brown fox.\nEnd\n", "Intro\nThe slow brown fox jumps.\nEnd\n")
    expect(parts).toEqual([
      { kind: "same", text: "Intro\nThe " },
      { kind: "removed", text: "quick" },
      { kind: "added", text: "slow" },
      { kind: "same", text: " brown fox" },
      { kind: "added", text: " jumps" },
      { kind: "same", text: ".\nEnd\n" },
    ])
  })

  it("shows a sentence that changed as a whole as the old words, then the new words", () => {
    expect(diffText("The original text.\n", "A bad edit.\n")).toEqual([
      { kind: "removed", text: "The original text" },
      { kind: "added", text: "A bad edit" },
      { kind: "same", text: ".\n" },
    ])
  })

  it("marks a whole new block and a whole removed block", () => {
    expect(diffText("A\nB\n", "A\nB\nC\n")).toEqual([
      { kind: "same", text: "A\nB\n" },
      { kind: "added", text: "C\n" },
    ])
    expect(diffText("A\nB\nC\n", "A\nC\n")).toEqual([
      { kind: "same", text: "A\n" },
      { kind: "removed", text: "B\n" },
      { kind: "same", text: "C\n" },
    ])
  })

  it("gives one same part for the same text, and adds and removes every character of the two texts", () => {
    expect(diffText("Same\ntext\n", "Same\ntext\n")).toEqual([{ kind: "same", text: "Same\ntext\n" }])
    const before = "One two three\nfour five\n"
    const after = "One 2 three\nfive six\nseven\n"
    const parts = diffText(before, after)
    expect(parts.filter((part) => part.kind !== "added").map((part) => part.text).join("")).toBe(before)
    expect(parts.filter((part) => part.kind !== "removed").map((part) => part.text).join("")).toBe(after)
    expect(summarizeDiff(parts)).toEqual({
      addedChars: parts.filter((part) => part.kind === "added").reduce((total, part) => total + part.text.length, 0),
      removedChars: parts.filter((part) => part.kind === "removed").reduce((total, part) => total + part.text.length, 0),
    })
  })

  it("splits words of any language, white space, and signs", () => {
    expect(splitWords("Xin chào, thế giới!  ok_1")).toEqual(["Xin", " ", "chào", ",", " ", "thế", " ", "giới", "!", "  ", "ok_1"])
  })

  it("takes less than 200 ms for a 10,000-line document with 3 changes", () => {
    const lines = Array.from({ length: 10_000 }, (_, index) => `Line ${index}: the quick brown fox jumps over the lazy dog.`)
    const before = `${lines.join("\n")}\n`
    const changed = [...lines]
    changed[10] = "Line 10: changed text."
    changed.splice(5000, 1)
    changed.splice(9000, 0, "A new line.")
    const after = `${changed.join("\n")}\n`
    const started = performance.now()
    const parts = diffText(before, after)
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(200)
    expect(parts.filter((part) => part.kind !== "added").map((part) => part.text).join("")).toBe(before)
    expect(parts.filter((part) => part.kind !== "removed").map((part) => part.text).join("")).toBe(after)
  })
})

describe("the texts of the History dialog", () => {
  const item = (chars: number | null, bytes = 2048) => ({ id: "1790000000000-00000000", createdAt: 0, reason: "edit" as const, bytes, chars })

  it("names the length and the change against the older version", () => {
    expect(versionSizeText(item(4210), item(4090), "en-US")).toBe("4,210 characters, +120")
    expect(versionSizeText(item(10), item(45), "en-US")).toBe("10 characters, -35")
    expect(versionSizeText(item(10), item(10), "en-US")).toBe("10 characters, same length")
    expect(versionSizeText(item(1), undefined, "en-US")).toBe("1 character")
    expect(versionSizeText(item(null, 5000), undefined, "en-US")).toBe("5 KB on the hub")
  })

  it("names the save gap in minutes, or in seconds for a short gap", () => {
    expect(gapText(10)).toBe("10 minutes")
    expect(gapText(1)).toBe("1 minute")
    expect(gapText(0.025)).toBe("2 seconds")
  })

  it("sums up the changes above the preview", () => {
    expect(diffSummaryText([{ kind: "same", text: "a" }], "en-US")).toBe("The document holds the same text as this version.")
    expect(
      diffSummaryText(
        [
          { kind: "added", text: "abc" },
          { kind: "removed", text: "de" },
        ],
        "en-US",
      ),
    ).toBe("Since this version: 3 characters added, 2 removed.")
  })
})
