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

// Unit 32B: the source text is never rewritten while the caret is in it. The
// toy parser trims the end of a block, the same as the real parser drops a
// trailing space, so "hello " becomes "hello" in the standard form.
describe("no rewrite while the caret is in the source (unit 32B)", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // Types `text` at the end of the source, the way a user does, in steps with
  // a pause between them.
  function typeAndPause(host: ReturnType<typeof toyHost>, sync: ReturnType<typeof createSourceSync>, text: string, pauseMs = SOURCE_APPLY_PAUSE_MS + 200): void {
    host.type(host.source + text)
    sync.noteSourceEdit()
    vi.advanceTimersByTime(pauseMs)
  }

  it('keeps the typed space after a pause longer than 600 ms: "hello ", the pause, "world" reads "hello world"', () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type("")
    typeAndPause(host, sync, "hello ")
    expect(host.source).toBe("hello ")
    typeAndPause(host, sync, "world")
    expect(host.source).toBe("hello world")
  })

  it("still puts the typed text into the document after the pause, so the editor pane shows it", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(host.source.replace("Beta paragraph.", "Beta paragraph, typed. "))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS - 1)
    expect(serializeToy(readDoc(a))).toBe(START)
    vi.advanceTimersByTime(1)
    expect(serializeToy(readDoc(a))).toContain("Beta paragraph, typed.\n")
    expect(host.source).toContain("Beta paragraph, typed. ")
    expect(sync.isDirty()).toBe(true)
  })

  const shapes: Array<[string, string, string, string]> = [
    ["a paragraph", "alpha beta ", "gamma", "alpha beta gamma"],
    ["a list item", "- item ", "two", "- item two"],
    ["a heading", "# Head ", "line", "# Head line"],
  ]
  for (const [name, first, second, want] of shapes) {
    it(`keeps the space in ${name}, and the standard form comes on blur`, () => {
      const { a } = twoMachines()
      const host = toyHost(a)
      host.focused = true
      const sync = createSourceSync(host)
      sync.setActive(true)
      host.type("")
      typeAndPause(host, sync, first)
      expect(host.source).toBe(first)
      typeAndPause(host, sync, second)
      expect(host.source).toBe(want)
      // The blur writes the standard form once.
      host.focused = false
      const writes: string[] = []
      const writeSource = host.writeSource
      host.writeSource = (changes, origin) => {
        writes.push(origin)
        writeSource(changes, origin)
      }
      sync.noteBlur()
      expect(host.source).toBe(`${want}\n`)
      expect(writes).toEqual(["rewrite"])
      expect(sync.isDirty()).toBe(false)
      // A second blur has nothing to write.
      sync.noteBlur()
      expect(writes).toEqual(["rewrite"])
    })
  }

  it("writes the standard form on blur that comes before the pause ends", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type("")
    host.type("typed ")
    sync.noteSourceEdit()
    vi.advanceTimersByTime(100)
    host.focused = false
    sync.noteBlur()
    expect(host.source).toBe("typed\n")
    expect(serializeToy(readDoc(a))).toBe("typed\n")
  })

  it("holds the rewrite on a flush while the source has the focus, and writes it on a flush without the focus", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type("")
    host.type("flushed ")
    sync.noteSourceEdit()
    sync.flush()
    expect(serializeToy(readDoc(a))).toBe("flushed\n")
    expect(host.source).toBe("flushed ")
    host.focused = false
    sync.flush()
    expect(host.source).toBe("flushed\n")
  })

  it("writes the standard form when the mode turns the source off, also with the focus", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type("")
    host.type("leaving ")
    sync.noteSourceEdit()
    sync.setActive(false)
    expect(serializeToy(readDoc(a))).toBe("leaving\n")
    expect(host.source).toBe("leaving\n")
  })

  it("keeps the trailing space and a remote edit, and both machines agree after the blur", () => {
    const { a, b } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    a.on("update", () => sync.noteDocumentChange())
    sync.setActive(true)
    host.type(host.source.replace("Alpha paragraph.", "Alpha paragraph, typed on A. "))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS + 100)
    syncDocs(a, b)
    expect(host.source).toContain("typed on A. \n")
    // B edits the last paragraph in its editor.
    remoteEdit(b, "Gamma paragraph.", "Gamma paragraph, edited on B.")
    syncDocs(b, a)
    vi.advanceTimersByTime(SOURCE_FOLLOW_DELAY_MS)
    // The source follows and keeps the typed space.
    expect(host.source).toContain("Alpha paragraph, typed on A. \n")
    expect(host.source).toContain("Gamma paragraph, edited on B.")
    expect(sync.isDirty()).toBe(true)
    host.focused = false
    sync.noteBlur()
    syncDocs(a, b)
    expect(host.source).toBe(serializeToy(readDoc(a)))
    expect(host.source).toContain("Alpha paragraph, typed on A.\n")
    for (const doc of [a, b]) {
      const markdown = serializeToy(readDoc(doc))
      expect(markdown).toContain("Alpha paragraph, typed on A.")
      expect(markdown).toContain("Gamma paragraph, edited on B.")
    }
    expect(serializeToy(readDoc(a))).toBe(serializeToy(readDoc(b)))
  })

  it("keeps the words that the document dropped, and shows the notice, while the source has the focus", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const dropped: string[][] = []
    host.applySource = (markdown) => {
      writeDoc(a, parseToy(markdown.replace(/<div>.*<\/div>\n/, "")), false)
      return serializeToy(readDoc(a))
    }
    host.onDropped = (words) => dropped.push([...words])
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type(`${host.source}\n<div>raw</div>\n#    Delta\n`)
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS)
    expect(dropped).toEqual([["div", "raw"]])
    expect(host.source).toContain("#    Delta")
    host.focused = false
    sync.noteBlur()
    expect(host.source).toContain("<div>raw</div>")
    expect(host.source).toContain("# Delta")
    expect(host.source).not.toContain("#    Delta")
  })

  it("writes the held standard form before it merges a change of the document that comes just before the blur, so no text doubles", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    a.on("update", () => sync.noteDocumentChange())
    sync.setActive(true)
    host.type("")
    typeAndPause(host, sync, "alpha ")
    expect(host.source).toBe("alpha ")
    expect(sync.isDirty()).toBe(true)
    // The user clicks into the editor pane and types at once. The edit reaches
    // the document before the source reports its blur.
    writeDoc(a, parseToy("alpha more\n"))
    host.focused = false
    sync.noteBlur()
    expect(host.source).toBe("alpha more\n")
    expect(serializeToy(readDoc(a))).toBe("alpha more\n")
    expect(sync.isDirty()).toBe(false)
  })

  it("keeps a change of the document that the follow made while the standard form waited, and writes the standard form around it", () => {
    const { a, b } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    a.on("update", () => sync.noteDocumentChange())
    sync.setActive(true)
    host.type(host.source.replace("Alpha paragraph.", "Alpha paragraph. "))
    sync.noteSourceEdit()
    vi.advanceTimersByTime(SOURCE_APPLY_PAUSE_MS + 50)
    expect(host.source).toContain("Alpha paragraph. \n")
    remoteEdit(b, "Gamma paragraph.", "Gamma paragraph, remote.")
    syncDocs(b, a)
    vi.advanceTimersByTime(SOURCE_FOLLOW_DELAY_MS)
    expect(host.source).toContain("Alpha paragraph. \n")
    expect(host.source).toContain("Gamma paragraph, remote.")
    host.focused = false
    sync.noteBlur()
    expect(host.source).toBe(START.replace("Gamma paragraph.", "Gamma paragraph, remote."))
    expect(sync.isDirty()).toBe(false)
  })

  it("turns the held standard form into text when the mode turns the source off after a follow", () => {
    const { a } = twoMachines()
    const host = toyHost(a)
    host.focused = true
    const sync = createSourceSync(host)
    sync.setActive(true)
    host.type("")
    typeAndPause(host, sync, "held ")
    expect(host.source).toBe("held ")
    sync.setActive(false)
    expect(host.source).toBe("held\n")
    expect(sync.isDirty()).toBe(false)
  })
})
