import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { getMetaMap, readThemeFromMeta, writeThemeToMeta } from "../src/collab/theme-sync"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"
import { resolveThemeName } from "../src/themes"

// Part 4, test 1: the theme must survive a full trip through the Markdown
// file format ADR Decision 5 locks down, by way of the synced `meta` map,
// not by way of a plain string field a test invents for convenience.
describe("theme round trip through Markdown", () => {
  it("keeps the theme value after it is written to the meta map, serialised, and parsed back", () => {
    const doc = new Y.Doc()
    const meta = getMetaMap(doc)
    writeThemeToMeta(meta, "serif-large")

    const document = parseMarkdown("# Heading\n\nBody text.")
    document.theme = readThemeFromMeta(meta)
    const serialized = serializeMarkdown(document)

    expect(serialized.startsWith("---\ntheme: serif-large\n---\n\n")).toBe(true)

    // "When you parse Markdown, read the frontmatter and write the value
    // into the Y.Map" (section 1.2): a second machine reading this same
    // file text writes the parsed theme into its own map the same way.
    const parsedBack = parseMarkdown(serialized)
    const otherDoc = new Y.Doc()
    const otherMeta = getMetaMap(otherDoc)
    writeThemeToMeta(otherMeta, resolveThemeName(parsedBack.theme))

    expect(readThemeFromMeta(otherMeta)).toBe("serif-large")

    doc.destroy()
    otherDoc.destroy()
  })

  it("falls back to default and does not throw for a theme name this build does not ship", () => {
    const doc = new Y.Doc()
    const meta = getMetaMap(doc)
    // A newer build on another machine could write a theme name this build
    // never shipped. Setting it directly on the map, bypassing the typed
    // `writeThemeToMeta` helper, is exactly how that arrives here: as a
    // plain string this build does not recognise.
    meta.set("theme", "future-theme-name")

    expect(() => readThemeFromMeta(meta)).not.toThrow()
    expect(readThemeFromMeta(meta)).toBe("default")

    const document = parseMarkdown("Body only, no heading.")
    document.theme = readThemeFromMeta(meta)
    const serialized = serializeMarkdown(document)
    expect(serialized.startsWith("---\ntheme: default\n---\n\n")).toBe(true)

    doc.destroy()
  })

  // Round 22 (Unit 22C): the 8 old ids still resolve to themselves, so an
  // old document keeps its theme, and each new id resolves too.
  it("keeps every old theme id and reads every new one from the meta map", () => {
    const ids = [
      "default",
      "serif-large",
      "mono-compact",
      "high-contrast-dark",
      "warm-reading",
      "technical-wide",
      "compact-dense",
      "generous-legible",
      "solarized-light",
      "solarized-dark",
      "nord",
      "gruvbox-dark",
      "high-contrast",
      "sepia-paper",
      "master",
    ]
    const doc = new Y.Doc()
    const meta = getMetaMap(doc)
    for (const id of ids) {
      meta.set("theme", id)
      expect(readThemeFromMeta(meta)).toBe(id)
    }
    // Near misses of a new id are unknown ids, and fall back to default.
    for (const unknown of ["gruvbox", "Nord", "solarized", "high-contrast-light", ""]) {
      expect(resolveThemeName(unknown)).toBe("default")
    }
    doc.destroy()
  })
})

// Part 4, test 2: two real `Y.Doc` instances, exchanging updates the way a
// hub relays them, must converge on the same `meta` map contents.
describe("theme syncs between two documents", () => {
  it("converges the meta map after two real Y.Doc instances exchange updates", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const metaA = getMetaMap(docA)
    const metaB = getMetaMap(docB)

    writeThemeToMeta(metaA, "mono-compact")

    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))

    expect(readThemeFromMeta(metaB)).toBe("mono-compact")

    // The reverse direction also converges: a change on B reaches A.
    writeThemeToMeta(metaB, "default")
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))

    expect(readThemeFromMeta(metaA)).toBe("default")
    expect(readThemeFromMeta(metaB)).toBe("default")

    docA.destroy()
    docB.destroy()
  })
})
