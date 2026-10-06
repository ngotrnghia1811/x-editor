import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as Y from "yjs"
import { createSourceSync, SOURCE_APPLY_PAUSE_MS, SOURCE_FOLLOW_DELAY_MS } from "../src/view-mode/source-sync"
import { fragmentOf, parseToy, readDoc, serializeToy, syncDocs, toyHost, writeDoc } from "./source-sync-helpers"

// Unit 28B: the link between the editable Markdown source and the
// document, with two Y.Docs that stand in for two machines. Machine A types
// in its source. Machine B edits its editor at the same time.

const START = "# Notes\n\nAlpha paragraph.\n\nBeta paragraph.\n\nGamma paragraph.\n"

function twoMachines(): { a: Y.Doc; b: Y.Doc } {
  const a = new Y.Doc()
  const b = new Y.Doc()
  writeDoc(a, parseToy(START))
  syncDocs(a, b)
  return { a, b }
}

// An edit of machine B in its editor: one paragraph changes.
function remoteEdit(b: Y.Doc, from: string, to: string): void {
  writeDoc(b, parseToy(serializeToy(readDoc(b)).replace(from, to)))
}

describe("source sync (unit 28B)", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows the document Markdown when it turns on", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    sync.setActive(true)
    expect(host.source).toBe(START)
  })

  it("puts the typed Markdown into the document only after the pause", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(host.source.replace("Beta paragraph.", "Beta paragraph, typed."))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS - 1)
    expect(serializeToy(readDoc(a))).toBe(START)
    vi.advanceTimersByTime(1)
    expect(serializeToy(readDoc(a))).toContain("Beta paragraph, typed.")
  })

  it("keeps the typed text and a remote edit that arrived during the typing, on both machines", () => {
    const { a, b } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    a.on("update", () => sync.noteDocumentChange())
    sync.setActive(true)

    // A types in the first paragraph. The pause has not ended yet.
    host.type(host.source.replace("Alpha paragraph.", "Alpha paragraph, typed on A."))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(200)

    // B edits the last paragraph, and the hub brings the edit to A.
    remoteEdit(b, "Gamma paragraph.", "Gamma paragraph, edited on B.")
    syncDocs(b, a)
    // The source follows the remote edit and keeps the typed text.
    vi.advanceTimersByTime(SOURCE_FOLLOW_DELAY_MS)
    expect(host.source).toContain("Alpha paragraph, typed on A.")
    expect(host.source).toContain("Gamma paragraph, edited on B.")

    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    syncDocs(a, b)
    for (const doc of [a, b]) {
      const markdown = serializeToy(readDoc(doc))
      expect(markdown).toContain("Alpha paragraph, typed on A.")
      expect(markdown).toContain("Gamma paragraph, edited on B.")
    }
    expect(serializeToy(readDoc(a))).toBe(serializeToy(readDoc(b)))
  })

  it("keeps both texts when the remote edit is in the typed paragraph", () => {
    const { a, b } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    a.on("update", () => sync.noteDocumentChange())
    sync.setActive(true)
    host.type(host.source.replace("Beta paragraph.", "Typed Beta paragraph."))
    sync.noteSourceEdit()
    remoteEdit(b, "Beta paragraph.", "Beta paragraph. Remote end.")
    syncDocs(b, a)
    // No wait for the follow: the apply merges the remote edit first.
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    syncDocs(a, b)
    expect(serializeToy(readDoc(b))).toContain("Typed Beta paragraph. Remote end.")
  })

  it("keeps the blocks that the source did not change, so a remote cursor in them stays", () => {
    const { a, b } = twoMachines()
    // B has its cursor after "Gamma" in the last paragraph.
    const gammaB = fragmentOf(b).get(3) as Y.XmlElement
    const cursor = Y.createRelativePositionFromTypeIndex(gammaB.get(0) as Y.XmlText, 5)
    const gammaA = fragmentOf(a).get(3)

    const host = toyHost(a)
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(host.source.replace("Alpha paragraph.", "Alpha paragraph, typed on A."))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    syncDocs(a, b)

    expect(fragmentOf(a).get(3)).toBe(gammaA)
    const resolved = Y.createAbsolutePositionFromRelativePosition(cursor, b)
    expect(resolved?.type).toBe(gammaB.get(0))
    expect(resolved?.index).toBe(5)
  })

  it("loses that remote cursor with a replace of the whole fragment, the rule that the unit forbids", () => {
    const { a, b } = twoMachines()
    const gammaB = fragmentOf(b).get(3) as Y.XmlElement
    const cursor = Y.createRelativePositionFromTypeIndex(gammaB.get(0) as Y.XmlText, 5)
    const host = toyHost(a, { replaceWholeDocument: true })
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(host.source.replace("Alpha paragraph.", "Alpha paragraph, typed on A."))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    syncDocs(a, b)
    const resolved = Y.createAbsolutePositionFromRelativePosition(cursor, b)
    expect(resolved?.type === gammaB.get(0) && resolved?.index === 5).toBe(false)
  })

  it("rewrites the source to the standard form after the pause, only where it differs", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const writes: Array<{ origin: string; changes: unknown }> = []
    const writeSource = host.writeSource
    host.writeSource = (changes, origin) => {
      writes.push({ origin, changes })
      writeSource(changes, origin)
    }
    const sync = createSourceSync(host)
    sync.setActive(true)
    writes.length = 0
    host.type(`${host.source}\n#    Delta\n`)
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    expect(host.source).toBe(`${START}\n# Delta\n`)
    expect(writes).toEqual([{ origin: "rewrite", changes: [{ from: START.length + 3, to: START.length + 6, insert: "" }] }])
  })

  it("never rewrites while the user still types", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(`${host.source}\n#    Delta`)
    sync.noteSourceEdit()
    for (let step = 0; step < 5; step += 1) {
      vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS - 100)
      host.type(`${host.source}x`)
      sync.noteSourceEdit()
    }
    expect(host.source).toBe(`${START}\n#    Deltaxxxxx`)
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    expect(host.source).toBe(`${START}\n# Deltaxxxxx\n`)
  })

  it("puts the waiting text into the document on flush and when it turns off", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(host.source.replace("Beta", "Beta flushed"))
    sync.noteSourceEdit()
    sync.flush()
    expect(serializeToy(readDoc(a))).toContain("Beta flushed")
    host.type(host.source.replace("Gamma", "Gamma off"))
    sync.noteSourceEdit()
    sync.setActive(false)
    expect(serializeToy(readDoc(a))).toContain("Gamma off")
  })

  it("waits while an input method composes text", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    let composing = true
    host.isComposing = () => composing
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(host.source.replace("Beta", "Beta 日本"))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS * 3)
    expect(serializeToy(readDoc(a))).not.toContain("日本")
    composing = false
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    expect(serializeToy(readDoc(a))).toContain("Beta 日本")
  })

  it("names the words that the document did not keep", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const dropped: string[][] = []
    host.applySource = (markdown) => {
      writeDoc(a, parseToy(markdown.replace(/<div>.*<\/div>\n/, "")), false)
      return serializeToy(readDoc(a))
    }
    host.onDropped = (words) => dropped.push([...words])
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(`${host.source}\n<div>raw</div>\n`)
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    expect(dropped).toEqual([["div", "raw"]])
    // The source keeps the text that the document left out.
    expect(host.source).toContain("<div>raw</div>")
    expect(serializeToy(readDoc(a))).not.toContain("raw")
    // The next pause tells the user again, and the document stays as it is.
    host.type(host.source.replace("Beta paragraph.", "Beta paragraph, again."))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    expect(dropped).toHaveLength(2)
    expect(serializeToy(readDoc(a))).toContain("Beta paragraph, again.")
    expect(host.source).toContain("<div>raw</div>")
  })

  it("does nothing while it is off", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    const sync = createSourceSync(host)
    sync.noteDocumentChange()
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS * 2)
    expect(host.source).toBe("")
  })
})
