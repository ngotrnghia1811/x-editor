import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import {
  FRONTMATTER_META_KEY,
  readFrontmatterExtrasFromMeta,
  writeFrontmatterExtrasToMeta,
} from "../src/collab/frontmatter-sync"
import { EMPTY_FRONTMATTER_EXTRAS, extractFrontmatter } from "../src/markdown/frontmatter"

// Round 18 audit minor fix: a value that arrives over the wire is checked
// entry by entry before export trusts it. Each test uses a real `Y.Doc`,
// the same `meta` map shape `document-session.ts` reads.
function metaWith(value: unknown): Y.Map<unknown> {
  const meta = new Y.Doc().getMap<unknown>("meta")
  meta.set(FRONTMATTER_META_KEY, value)
  return meta
}

describe("readFrontmatterExtrasFromMeta", () => {
  it("returns the extras that writeFrontmatterExtrasToMeta stored, unchanged", () => {
    const { extras } = extractFrontmatter("---\ntitle: A: B\ntags:\n  - one\ntheme: sepia\ndate: 2026-09-24\n---\n\nBody\n")
    const meta = new Y.Doc().getMap<unknown>("meta")
    writeFrontmatterExtrasToMeta(meta, extras)
    expect(readFrontmatterExtrasFromMeta(meta)).toEqual(extras)
  })

  it("rejects the whole value when one entry has a field of the wrong type", () => {
    const meta = metaWith({
      entries: [
        { type: "pair", key: "title", value: "Kept only if every entry is valid" },
        { type: "pair", key: 5, value: "not a string key" },
      ],
      themeIndex: null,
    })
    expect(readFrontmatterExtrasFromMeta(meta)).toBe(EMPTY_FRONTMATTER_EXTRAS)
  })

  it("rejects an entry with an unknown type", () => {
    const meta = metaWith({ entries: [{ type: "script", text: "alert(1)" }], themeIndex: null })
    expect(readFrontmatterExtrasFromMeta(meta)).toBe(EMPTY_FRONTMATTER_EXTRAS)
  })

  it("rejects an entry that is not an object", () => {
    const meta = metaWith({ entries: ["title: plain string"], themeIndex: null })
    expect(readFrontmatterExtrasFromMeta(meta)).toBe(EMPTY_FRONTMATTER_EXTRAS)
  })

  it("rejects a field with a line feed, which would add lines to the exported block", () => {
    const meta = metaWith({ entries: [{ type: "pair", key: "title", value: "a\n---\nb" }], themeIndex: null })
    expect(readFrontmatterExtrasFromMeta(meta)).toBe(EMPTY_FRONTMATTER_EXTRAS)
  })

  it("rejects a pair with an empty key", () => {
    const meta = metaWith({ entries: [{ type: "pair", key: " ", value: "x" }], themeIndex: null })
    expect(readFrontmatterExtrasFromMeta(meta)).toBe(EMPTY_FRONTMATTER_EXTRAS)
  })

  it("rejects a themeIndex that is negative or not a whole number", () => {
    const entries = [{ type: "raw", text: "  - one" }]
    expect(readFrontmatterExtrasFromMeta(metaWith({ entries, themeIndex: -1 }))).toBe(EMPTY_FRONTMATTER_EXTRAS)
    expect(readFrontmatterExtrasFromMeta(metaWith({ entries, themeIndex: 0.5 }))).toBe(EMPTY_FRONTMATTER_EXTRAS)
    expect(readFrontmatterExtrasFromMeta(metaWith({ entries, themeIndex: 0 }))).toEqual({ entries, themeIndex: 0 })
  })
})
