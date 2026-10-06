import { describe, expect, it } from "vitest"
import { findTags, MAX_TAG_LENGTH, tagKey, tagPrefixAt, uniqueTags } from "../src/tags/tag-rule"

// Unit 28A, O3: the rule of a tag: "#" and a letter, then letters, digits,
// "-", "_", or "/". Inline text, the same as Obsidian.

const labels = (text: string, skip = [] as { index: number; length: number }[]): string[] => findTags(text, skip).map((tag) => tag.label)

describe("the tag rule", () => {
  it("finds tags at the start, in the middle, and at the end of a text", () => {
    expect(labels("#start of a line, a #middle tag, and the #end")).toEqual(["start", "middle", "end"])
  })

  it("takes digits, -, _, and / after the first letter, and nested tags", () => {
    expect(labels("#project/x-2 #a_b #v2 #todo/later/maybe")).toEqual(["project/x-2", "a_b", "v2", "todo/later/maybe"])
  })

  it("counts Unicode letters as letters", () => {
    expect(labels("#café #ghi-chú #日本 #Ελλάδα")).toEqual(["café", "ghi-chú", "日本", "Ελλάδα"])
  })

  it("ends a tag at a space or a sign, and drops a / at the end", () => {
    expect(labels("(#inside), #comma, #dot. #slash/ #q?")).toEqual(["inside", "comma", "dot", "slash", "q"])
  })

  it("is no tag: a heading mark with a space, a digit first, a # after a word, an HTML entity, a double #", () => {
    expect(labels("# Heading")).toEqual([])
    expect(labels("#1 and #2nd")).toEqual([])
    expect(labels("C# and a#b and &#123; and ##x and \\#escaped")).toEqual([])
  })

  it("is no tag inside a web address, with or without a slash before the #", () => {
    expect(labels("See https://example.com/page#part and example.org/#x and www.site.net/a#b")).toEqual([])
    expect(labels("https://a.org/x #after")).toEqual(["after"])
  })

  it("is no tag in a part that the caller skips (code, the text of a link)", () => {
    const text = "code #inside then #outside"
    expect(labels(text, [{ index: 0, length: 12 }])).toEqual(["outside"])
    expect(labels(text, [{ index: 10, length: 2 }])).toEqual(["outside"])
  })

  it("gives the place of the # and the length with the #", () => {
    expect(findTags("ab #Tag cd")).toEqual([{ index: 3, length: 4, label: "Tag", key: "tag" }])
  })

  it("treats #Work and #work as one tag, and keeps the first form", () => {
    expect(tagKey("Work")).toBe("work")
    expect(tagKey("Cafe\u0301")).toBe(tagKey("Café"))
    expect(uniqueTags(findTags("#Work #work #home #WORK"))).toEqual([
      { key: "work", label: "Work" },
      { key: "home", label: "home" },
    ])
  })

  it("is no tag past the longest length", () => {
    expect(labels(`#${"a".repeat(MAX_TAG_LENGTH)}`)).toHaveLength(1)
    expect(labels(`#${"a".repeat(MAX_TAG_LENGTH + 1)}`)).toEqual([])
  })
})

describe("the tag that the user types (autocomplete)", () => {
  it("finds the typed name after a # at the caret", () => {
    expect(tagPrefixAt("text #pro")).toEqual({ index: 5, query: "pro" })
    expect(tagPrefixAt("#a")).toEqual({ index: 0, query: "a" })
    expect(tagPrefixAt("#project/x")).toEqual({ index: 0, query: "project/x" })
  })

  it("finds nothing after a space, for a lone #, after a word, or in a web address", () => {
    expect(tagPrefixAt("#pro ")).toBeNull()
    expect(tagPrefixAt("text #")).toBeNull()
    expect(tagPrefixAt("C#")).toBeNull()
    expect(tagPrefixAt("https://x.org/#ab")).toBeNull()
  })
})
