import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState } from "@milkdown/kit/prose/state"
import { SerializerState } from "@milkdown/kit/transformer"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { describe, expect, it } from "vitest"
import { IMAGE_HREF_ATTRIBUTE, imageDomSpec, imageLinkTransaction, pastedImageHref } from "../src/images/image-link-logic"
import { withoutDocumentLinks } from "../src/links/link-logic"
import { imageSchema } from "./image-test-schema"

// Unit 38I (Q-A 37.2): the pure rules of the link of a picture: the move of a
// `link` mark into the attribute `href`, the HTML of a copy, the address of a
// paste, and the export of a document link.

const serialize = SerializerState.create(imageSchema, remark().use(remarkGfm) as never)
const linkType = imageSchema.marks["link"]!
const marksOf = (link: Record<string, unknown> | null) => (link === null ? undefined : [linkType.create(link)])
const picture = (attrs: Record<string, unknown> = {}, link: Record<string, unknown> | null = null) =>
  imageSchema.node("image", { src: "images/a.png", alt: "a", ...attrs }, undefined, marksOf(link))
const text = (value: string, link: Record<string, unknown> | null = null) => imageSchema.text(value, marksOf(link))
const docOf = (...children: PMNode[]) => imageSchema.node("doc", null, [imageSchema.node("paragraph", null, children)])

function pictures(doc: PMNode): Array<{ href: string | null; mark: string | null }> {
  const found: Array<{ href: string | null; mark: string | null }> = []
  doc.descendants((node) => {
    if (node.type.name !== "image") return
    const mark = node.marks.find((candidate) => candidate.type === linkType)
    found.push({ href: node.attrs["href"] as string | null, mark: mark ? String(mark.attrs["href"]) : null })
  })
  return found
}

const migrate = (doc: PMNode) => imageLinkTransaction(EditorState.create({ doc }))?.doc ?? null

const URL = "https://example.com/u"
const OLD = "https://example.com/old"

describe("the move of a link mark into the picture", () => {
  it("moves the mark of a lone picture, with the same Markdown before and after", () => {
    for (const attrs of [{}, { title: "cap" }, { width: 80, align: "left" }]) {
      const before = docOf(text("See "), picture(attrs, { href: URL }), text(" here."))
      const after = migrate(before)
      expect(after).not.toBeNull()
      expect(pictures(after!)).toEqual([{ href: URL, mark: null }])
      expect(serialize(after!)).toBe(serialize(before))
    }
  })

  it("moves the marks of two pictures with two addresses", () => {
    const after = migrate(docOf(picture({}, { href: URL }), picture({}, { href: OLD })))
    expect(pictures(after!)).toEqual([
      { href: URL, mark: null },
      { href: OLD, mark: null },
    ])
  })

  it("lets a new mark replace an older href", () => {
    const after = migrate(docOf(picture({ href: OLD }, { href: URL })))
    expect(pictures(after!)).toEqual([{ href: URL, mark: null }])
  })

  it("does nothing for a document with no mark on a picture", () => {
    expect(migrate(docOf(picture(), picture({ href: URL }), text("a link", { href: URL })))).toBeNull()
  })

  it("keeps a mark that holds more than the picture", () => {
    for (const doc of [
      docOf(text("text ", { href: URL }), picture({}, { href: URL })),
      docOf(picture({}, { href: URL }), text(" text", { href: URL })),
      docOf(picture({}, { href: URL }), picture({}, { href: URL })),
      docOf(picture({}, { href: URL, title: "Page" })),
      docOf(picture({}, { href: "" })),
    ]) {
      expect(migrate(doc), doc.toString()).toBeNull()
    }
  })

  it("clears an older href when a mark that cannot move has another address", () => {
    const after = migrate(docOf(text("text ", { href: URL }), picture({ href: OLD }, { href: URL })))
    expect(pictures(after!)).toEqual([{ href: null, mark: URL }])
    expect(migrate(docOf(text("text ", { href: URL }), picture({ href: URL }, { href: URL })))).toBeNull()
  })

  it("is done after one step", () => {
    const after = migrate(docOf(picture({}, { href: URL })))
    expect(migrate(after!)).toBeNull()
  })
})

describe("the address of a pasted picture", () => {
  it("keeps a web, mail, relative, file path, and document address", () => {
    for (const href of [URL, "http://example.com", "mailto:a@example.com", "tel:123", "ftp://example.com/a", "other.md", "#section", "/Users/me/a.pdf", "x-editor://doc/notes"]) {
      expect(pastedImageHref(href), href).toBe(href)
    }
  })

  it("drops a script, a program, and an empty address", () => {
    for (const href of ["javascript:alert(1)", "JavaScript:alert(1)", "java\tscript:alert(1)", " javascript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "x-editor://other", ""]) {
      expect(pastedImageHref(href), JSON.stringify(href)).toBeNull()
    }
    expect(pastedImageHref(null)).toBeNull()
  })
})

describe("the HTML of a copied picture", () => {
  const attrs = { src: "images/a.png", alt: "a", title: "", width: null, align: null }

  it("is the img element alone for a picture with no link", () => {
    expect(imageDomSpec({ ...attrs, href: null })).toEqual(["img", attrs])
    expect(imageDomSpec({ ...attrs, href: "" })).toEqual(["img", attrs])
  })

  it("is the picture inside a link, with the address in the data attribute too", () => {
    expect(imageDomSpec({ ...attrs, href: "x-editor://doc/notes" })).toEqual(["a", { href: "x-editor://doc/notes", [IMAGE_HREF_ATTRIBUTE]: "x-editor://doc/notes" }, ["img", attrs]])
    expect(imageDomSpec({ ...attrs, href: URL })).toEqual(["a", { href: URL, [IMAGE_HREF_ATTRIBUTE]: URL }, ["img", attrs]])
  })

  it("gives a script address no href", () => {
    const spec = imageDomSpec({ ...attrs, href: "javascript:alert(1)" }) as unknown as [string, Record<string, string>]
    expect(spec[1]["href"]).toBe("")
  })
})

describe("the export of a picture with a document link", () => {
  it("writes the picture only, and keeps every other link", () => {
    const doc = docOf(picture({ href: "x-editor://doc/notes" }), text(" and "), picture({ href: URL }), text(" end", { href: "x-editor://doc/notes" }))
    const exported = withoutDocumentLinks(doc, linkType)
    expect(pictures(exported).map((entry) => entry.href)).toEqual([null, URL])
    expect(serialize(exported)).toBe("![a](images/a.png) and [![a](images/a.png)](https://example.com/u) end\n")
    expect(exported.content.size).toBe(doc.content.size)
    expect(pictures(doc)[0]?.href).toBe("x-editor://doc/notes")
  })

  it("gives the same document back when no link goes to a document", () => {
    const doc = docOf(picture({ href: URL }))
    expect(withoutDocumentLinks(doc, linkType)).toBe(doc)
  })
})
