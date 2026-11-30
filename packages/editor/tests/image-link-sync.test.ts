import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode, ySyncPluginKey } from "y-prosemirror"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { imageLinkTransaction } from "../src/images/image-link-logic"
import { imageSchema } from "./image-test-schema"

// Unit 38I (Q-A 37.2): the link of a picture reaches a second client and stays
// after a reload, through y-prosemirror, the binding of the editor. A reload
// reads the stored state into a new Yjs document, as the hub and the offline
// copy do.

const serialize = SerializerState.create(imageSchema, remark().use(remarkGfm) as never)
const fragmentOf = (doc: Y.Doc): Y.XmlFragment => doc.getXmlFragment("prosemirror")
const read = (doc: Y.Doc): PMNode => yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), imageSchema)
const write = (doc: Y.Doc, next: PMNode): void =>
  doc.transact(() => {
    updateYFragment(doc, fragmentOf(doc), next, { mapping: new Map(), isOMark: new Map() })
  }, ySyncPluginKey)
const sync = (from: Y.Doc, to: Y.Doc): void => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)))
const reload = (doc: Y.Doc): Y.Doc => {
  const next = new Y.Doc()
  Y.applyUpdate(next, Y.encodeStateAsUpdate(doc))
  return next
}

const URL = "https://example.com/u"
const picture = (marked = false) =>
  imageSchema.node("image", { src: "images/a.png", alt: "a" }, undefined, marked ? [imageSchema.marks["link"]!.create({ href: URL })] : undefined)
const docOf = (...children: PMNode[]) => imageSchema.node("doc", null, [imageSchema.node("paragraph", null, children)])
// The picture is the first node of the first paragraph, at position 1.
const withHref = (doc: PMNode, href: string | null) => EditorState.create({ doc }).tr.setNodeAttribute(1, "href", href).doc
const hrefOf = (doc: Y.Doc) => read(doc).firstChild?.firstChild?.attrs["href"] as string | null

describe("the link of a picture in Yjs", () => {
  it("reaches a second client, stays after a reload, and its removal comes back", () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(picture()), fragmentOf(a))
    sync(a, b)
    expect(hrefOf(b)).toBeNull()

    write(a, withHref(read(a), URL))
    sync(a, b)
    expect(hrefOf(b)).toBe(URL)
    expect(serialize(read(b))).toBe("[![a](images/a.png)](https://example.com/u)\n")
    expect(hrefOf(reload(b))).toBe(URL)

    write(b, withHref(read(b), null))
    sync(b, a)
    expect(hrefOf(a)).toBeNull()
    expect(hrefOf(reload(a))).toBeNull()
    expect(serialize(read(a))).toBe("![a](images/a.png)\n")
  })

  // WHY this test: it shows the cause of the bug and why the link is an
  // attribute. It fails when y-prosemirror starts to keep such a mark.
  it("loses a link mark on a picture, and keeps it after the move into the attribute", () => {
    const marked = new Y.Doc()
    prosemirrorToYXmlFragment(docOf(picture(true)), fragmentOf(marked))
    const lost = read(reload(marked))
    expect(lost.firstChild?.firstChild?.marks).toEqual([])
    expect(lost.firstChild?.firstChild?.attrs["href"]).toBeNull()

    const moved = new Y.Doc()
    const tr = imageLinkTransaction(EditorState.create({ doc: docOf(picture(true)) }))
    prosemirrorToYXmlFragment(tr!.doc, fragmentOf(moved))
    expect(hrefOf(reload(moved))).toBe(URL)
  })
})
