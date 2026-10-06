import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { replaceBodyWithVersion, VERSION_RESTORE_ORIGIN, versionText } from "../src/history/version-body"
import { extractPlainText, PROSEMIRROR_FRAGMENT_NAME } from "../src/search/plain-text"

// Unit 27B, S4: the restore of a version puts its body into the open
// document as one Yjs transaction, and a second machine gets it as one
// normal update.

function docWithBlocks(blocks: Array<[string, string]>, theme?: string): Y.Doc {
  const doc = new Y.Doc()
  const elements = blocks.map(([name, text]) => {
    const element = new Y.XmlElement(name)
    element.insert(0, [new Y.XmlText(text)])
    return element
  })
  doc.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME).insert(0, elements)
  if (theme) doc.getMap("meta").set("theme", theme)
  return doc
}

describe("replaceBodyWithVersion", () => {
  it("replaces the body in one transaction with the restore origin, keeps the meta map, and a second machine gets the same text", () => {
    const version = docWithBlocks([
      ["heading", "Old title"],
      ["paragraph", "Old text"],
    ])
    const versionState = Y.encodeStateAsUpdate(version)

    const live = docWithBlocks([["paragraph", "Bad edit"]], "nord")
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(live))

    const updates: Uint8Array[] = []
    const origins: unknown[] = []
    live.on("update", (update: Uint8Array, origin: unknown) => {
      updates.push(update)
      origins.push(origin)
    })
    let transactions = 0
    live.on("afterTransaction", () => {
      transactions += 1
    })

    replaceBodyWithVersion(live, versionState)

    expect(transactions).toBe(1)
    expect(updates).toHaveLength(1)
    expect(origins).toEqual([VERSION_RESTORE_ORIGIN])
    expect(extractPlainText(live)).toBe("Old title\nOld text\n")
    expect(live.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME).toArray().map((node) => (node as Y.XmlElement).nodeName)).toEqual(["heading", "paragraph"])
    expect(live.getMap("meta").get("theme")).toBe("nord")

    // The one update brings the other machine to the same text.
    Y.applyUpdate(other, updates[0] ?? new Uint8Array())
    expect(extractPlainText(other)).toBe("Old title\nOld text\n")
  })

  it("keeps the formatting marks of the text", () => {
    const version = new Y.Doc()
    const paragraph = new Y.XmlElement("paragraph")
    const text = new Y.XmlText()
    paragraph.insert(0, [text])
    version.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME).insert(0, [paragraph])
    text.insert(0, "plain ")
    text.insert(6, "bold", { strong: true })
    const live = docWithBlocks([["paragraph", "x"]])
    replaceBodyWithVersion(live, Y.encodeStateAsUpdate(version))
    const restored = (live.getXmlFragment(PROSEMIRROR_FRAGMENT_NAME).get(0) as Y.XmlElement).get(0) as Y.XmlText
    expect(restored.toDelta()).toEqual([{ insert: "plain " }, { insert: "bold", attributes: { strong: true } }])
  })

  it("throws for a state that does not parse, and the document stays as it is", () => {
    const live = docWithBlocks([["paragraph", "keep me"]])
    let changed = false
    live.on("update", () => {
      changed = true
    })
    expect(() => replaceBodyWithVersion(live, new Uint8Array([1, 2, 3, 250, 251]))).toThrow()
    expect(changed).toBe(false)
    expect(extractPlainText(live)).toBe("keep me\n")
  })
})

describe("versionText", () => {
  it("reads the plain text of a version, and null for a state that does not parse", () => {
    expect(versionText(Y.encodeStateAsUpdate(docWithBlocks([["paragraph", "Hello"]])))).toBe("Hello\n")
    expect(versionText(new Uint8Array([1, 2, 3, 250, 251]))).toBeNull()
  })
})
