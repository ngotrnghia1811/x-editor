import { EditorState } from "@milkdown/kit/prose/state"
import { describe, expect, it } from "vitest"
import {
  FOLD_STORAGE_PREFIX,
  foldKey,
  foldsHiding,
  foldTargets,
  hasContent,
  headingKeys,
  hiddenRangeAt,
  hiddenRanges,
  isClosed,
  legacyOpenToggles,
  MAX_STORED_FOLDS,
  openTarget,
  outermostFoldHiding,
  parseStoredFolds,
  remapFolded,
  serializeFolds,
  targetAt,
} from "../src/folding/fold-logic"
import { createFoldStore } from "../src/folding/fold-store"
import { docOf, h, li, p, startOf, toggle, ul } from "./blocks-test-schema"

// Unit 28C: the rules of the folds (`folding/fold-logic.ts`).

const sample = docOf(
  h(1, "Alpha"),
  p("alpha one"),
  h(2, "Beta"),
  p("beta one"),
  ul(li(p("item a"), ul(li(p("sub a1")), li(p("sub a2")))), li(p("item b"))),
  h(1, "Gamma"),
  p("gamma one"),
  toggle("Inside", p("toggle body")),
  h(2, "Alpha"),
  p("second alpha"),
)

describe("foldTargets", () => {
  it("finds the headings with a section, the list items with sub-items, and the toggle blocks, with stable keys", () => {
    const targets = foldTargets(sample)
    expect(targets.map((target) => `${target.kind}:${target.key}:${target.hidden.length}:${target.markerText}`)).toEqual([
      "heading:h:Alpha#0:4:4 blocks",
      "heading:h:Beta#0:2:2 blocks",
      "item:l:item a#0:1:2 items",
      "heading:h:Gamma#0:4:4 blocks",
      "toggle:o:Inside#0:1:",
      "heading:h:Alpha#1:1:1 block",
    ])
  })

  it("ends the section of a heading at the next heading of the same or a higher level", () => {
    const [alpha, beta] = foldTargets(sample)
    const texts = (target: typeof alpha) => target!.hidden.map((range) => sample.slice(range.from, range.to).content.firstChild?.textContent)
    expect(texts(alpha)).toEqual(["alpha one", "Beta", "beta one", "item asub a1sub a2item b"])
    expect(texts(beta)).toEqual(["beta one", "item asub a1sub a2item b"])
  })

  it("gives no target to a heading with an empty section, or to a list item with no sub-item", () => {
    const doc = docOf(h(1, "One"), h(1, "Two"), ul(li(p("plain"))))
    expect(foldTargets(doc).map((target) => target.key)).toEqual(["h:Two#0"])
  })

  it("keeps the key of a block after an edit above it", () => {
    const before = foldTargets(sample).map((target) => target.key)
    const after = foldTargets(docOf(p("a new first line"), ...sample.children)).map((target) => target.key)
    expect(after).toEqual(before)
  })

  it("trims and limits the text of a key", () => {
    expect(foldKey("heading", "  a   b  ", 2)).toBe("h:a b#2")
    expect(foldKey("item", "x".repeat(300), 0)).toBe(`l:${"x".repeat(120)}#0`)
  })
})

describe("hidden ranges", () => {
  const targets = foldTargets(sample)
  const alpha = targets[0]!
  const beta = targets[1]!

  it("merges the ranges of nested folds", () => {
    const ranges = hiddenRanges(targets, new Set([alpha.key, beta.key, "o:Inside#0"]))
    expect(ranges).toEqual([{ from: alpha.hidden[0]!.from, to: alpha.hidden[alpha.hidden.length - 1]!.to }])
  })

  it("finds a caret inside a hidden block, and not at the end of the folded heading", () => {
    const ranges = hiddenRanges(targets, new Set([alpha.key]))
    const inside = startOf(sample, "beta one")
    expect(hiddenRangeAt(ranges, inside, inside, inside)).not.toBeNull()
    expect(hiddenRangeAt(ranges, alpha.caretPos, alpha.caretPos, alpha.caretPos)).toBeNull()
    expect(hiddenRangeAt(ranges, startOf(sample, "gamma one"), startOf(sample, "gamma one"), startOf(sample, "gamma one"))).toBeNull()
  })

  it("names every fold that hides a position, the outer one first for the caret", () => {
    const folded = new Set([alpha.key, beta.key])
    const pos = startOf(sample, "beta one")
    expect(foldsHiding(targets, folded, pos).sort()).toEqual([alpha.key, beta.key].sort())
    expect(outermostFoldHiding(targets, folded, pos)?.key).toBe(alpha.key)
  })
})

describe("targetAt", () => {
  const targets = foldTargets(sample)
  it("picks the innermost block that can fold at the cursor", () => {
    expect(targetAt(targets, startOf(sample, "Alpha"))?.key).toBe("h:Alpha#0")
    expect(targetAt(targets, startOf(sample, "alpha one"))?.key).toBe("h:Alpha#0")
    expect(targetAt(targets, startOf(sample, "beta one"))?.key).toBe("h:Beta#0")
    expect(targetAt(targets, startOf(sample, "sub a1"))?.key).toBe("l:item a#0")
    expect(targetAt(targets, startOf(sample, "toggle body"))?.key).toBe("o:Inside#0")
    expect(targetAt(foldTargets(docOf(p("no heading"))), 1)).toBeNull()
  })
})

describe("remapFolded", () => {
  it("moves the fold of a heading whose text the user edited, and keeps a key with no block", () => {
    const before = foldTargets(sample)
    const state = EditorState.create({ doc: sample })
    const tr = state.tr.insertText("!", startOf(sample, "Alpha") + "Alpha".length)
    const after = foldTargets(tr.doc)
    const next = remapFolded(new Set(["h:Alpha#0", "h:Missing#0"]), before, after, (pos) => {
      const result = tr.mapping.mapResult(pos, 1)
      return result.deleted ? null : result.pos
    })
    expect([...next].sort()).toEqual(["h:Alpha!#0", "h:Missing#0"])
  })

  it("keeps the fold on its block when a block with the same text comes above it", () => {
    const before = foldTargets(sample)
    const state = EditorState.create({ doc: sample })
    const tr = state.tr.insert(0, h(3, "Alpha"))
    const after = foldTargets(docOf(h(3, "Alpha"), p("x"), ...sample.children))
    const mapped = foldTargets(tr.doc)
    expect(after.length).toBeGreaterThan(0)
    const next = remapFolded(new Set(["h:Alpha#0"]), before, mapped, (pos) => {
      const result = tr.mapping.mapResult(pos, 1)
      return result.deleted ? null : result.pos
    })
    // The new heading has no section of its own here, so it is no target,
    // and the old first "Alpha" is now the second one.
    expect([...next]).toEqual(["h:Alpha#1"])
  })

  it("keeps a key that still names a block after a replace of the whole document (a remote edit)", () => {
    const before = foldTargets(sample)
    const after = foldTargets(docOf(p("remote line"), ...sample.children))
    const next = remapFolded(new Set(["h:Gamma#0"]), before, after, () => 0)
    expect([...next]).toEqual(["h:Gamma#0"])
  })

  it("lists the headings for Fold all headings", () => {
    expect(headingKeys(foldTargets(sample))).toEqual(["h:Alpha#0", "h:Beta#0", "h:Gamma#0", "h:Alpha#1"])
  })
})

describe("the toggle default (Unit 29A)", () => {
  const targets = foldTargets(sample)
  const inside = targets.find((target) => target.kind === "toggle")!
  const alpha = targets[0]!

  it("keeps a toggle with no key closed, and a heading or an item with no key open", () => {
    const none = new Set<string>()
    expect(isClosed(inside, none)).toBe(true)
    expect(isClosed(alpha, none)).toBe(false)
    expect(hiddenRanges(targets, none).map((range) => sample.textBetween(range.from, range.to))).toEqual(["toggle body"])
    expect(isClosed(inside, new Set(["o:Inside#0"]))).toBe(false)
    expect(hiddenRanges(targets, new Set(["o:Inside#0"]))).toEqual([])
  })

  it("opens a toggle with its key, and a heading without its key", () => {
    const keys = new Set(["h:Alpha#0"])
    openTarget(keys, "h:Alpha#0")
    openTarget(keys, "o:Inside#0")
    expect([...keys]).toEqual(["o:Inside#0"])
    expect(foldsHiding(targets, new Set(), startOf(sample, "toggle body"))).toEqual(["o:Inside#0"])
  })

  it("migrates a list from Unit 28C: a toggle with no t: key was open and gets its o: key, a toggle with a t: key stays closed", () => {
    const two = foldTargets(docOf(toggle("Open one", p("a")), toggle("Closed one", p("b")), toggle("Open one", p("c"))))
    expect(legacyOpenToggles(two, new Set(["t:Closed one#0"]))).toEqual(["o:Open one#0", "o:Open one#1"])
    expect(legacyOpenToggles(two, new Set(["t:Open one#1", "t:Closed one#0"]))).toEqual(["o:Open one#0"])
  })

  it("waits for content: the one empty paragraph of the editor before the Yjs document binds has none", () => {
    expect(hasContent(docOf(p()))).toBe(false)
    expect(hasContent(docOf(p("x")))).toBe(true)
    expect(hasContent(docOf(p(), p()))).toBe(true)
    expect(hasContent(docOf(toggle("", p())))).toBe(true)
  })
})

describe("the fold store", () => {
  it("reads only a list of short strings, and keeps the newest 500", () => {
    const empty = { keys: [], legacyClosedToggles: null }
    expect(parseStoredFolds(null)).toEqual(empty)
    expect(parseStoredFolds("not json")).toEqual(empty)
    expect(parseStoredFolds('{"a":1}')).toEqual(empty)
    expect(parseStoredFolds('{"v":3,"keys":["h:A#0"]}')).toEqual(empty)
    expect(parseStoredFolds('{"v":2,"keys":["h:A#0", 3, "", "o:B#1"]}')).toEqual({ keys: ["h:A#0", "o:B#1"], legacyClosedToggles: null })
    const many = Array.from({ length: MAX_STORED_FOLDS + 20 }, (_, index) => `h:${index}#0`)
    expect(parseStoredFolds(serializeFolds(many)).keys).toHaveLength(MAX_STORED_FOLDS)
    expect(serializeFolds([])).toBeNull()
    expect(serializeFolds(["h:A#0", "o:B#0"])).toBe('{"v":2,"keys":["h:A#0","o:B#0"]}')
  })

  it("reads a plain list from Unit 28C as an old store, with its t: keys apart", () => {
    expect(parseStoredFolds('["h:A#0", 3, "", "t:B#1"]')).toEqual({ keys: ["h:A#0"], legacyClosedToggles: ["t:B#1"] })
    expect(parseStoredFolds('["h:A#0"]')).toEqual({ keys: ["h:A#0"], legacyClosedToggles: [] })
  })

  it("keeps the folds of each document under its own key, and removes the key when nothing is folded", () => {
    const data = new Map<string, string>()
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) }
    const one = createFoldStore("room-1", () => storage)
    const two = createFoldStore("room-2", () => storage)
    one.save(["h:A#0"])
    expect(one.load()).toEqual({ keys: ["h:A#0"], legacyClosedToggles: null })
    expect(two.load()).toEqual({ keys: [], legacyClosedToggles: null })
    expect(data.get(`${FOLD_STORAGE_PREFIX}room-1`)).toBe('{"v":2,"keys":["h:A#0"]}')
    one.save([])
    expect(data.has(`${FOLD_STORAGE_PREFIX}room-1`)).toBe(false)
    const blocked = createFoldStore("room-3", () => {
      throw new Error("blocked")
    })
    expect(blocked.load()).toEqual({ keys: [], legacyClosedToggles: null })
    expect(() => blocked.save(["h:A#0"])).not.toThrow()
  })
})
