import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { describe, expect, it } from "vitest"
import { documentLinkHref } from "../src/links/document-link"
import { isOpenLinkClick, isOpenLinkHint, linkTargetOf, openableLinkAt, openButtonLabels, openLinkHint, type LinkClick } from "../src/links/link-open"
import { testSchema } from "./pm-test-schema"

// Unit 28A: "Open links with Cmd+click only". A plain click edits the link
// text. Cmd+click (macOS, iPad) or Ctrl+click (other systems) opens it.

const click = (extra: Partial<LinkClick> = {}): LinkClick => ({ button: 0, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })
const ID = "6f1c2b3a-1111-4222-8333-944445555666"
const DRIVE = "https://drive.google.com/file/d/fakeDriveReport01/view"

describe("the click that opens a link", () => {
  it("a plain click never opens a link, on any system", () => {
    expect(isOpenLinkClick(click(), true)).toBe(false)
    expect(isOpenLinkClick(click(), false)).toBe(false)
  })

  it("Cmd+click opens on a Mac or an iPad, Ctrl+click does not", () => {
    expect(isOpenLinkClick(click({ metaKey: true }), true)).toBe(true)
    expect(isOpenLinkClick(click({ ctrlKey: true }), true)).toBe(false)
    expect(isOpenLinkClick(click({ metaKey: true, ctrlKey: true }), true)).toBe(false)
  })

  it("Ctrl+click opens on Linux and other systems, the Windows key or Cmd does not", () => {
    expect(isOpenLinkClick(click({ ctrlKey: true }), false)).toBe(true)
    expect(isOpenLinkClick(click({ metaKey: true }), false)).toBe(false)
  })

  it("Shift, Alt, or a button other than the main button opens nothing", () => {
    expect(isOpenLinkClick(click({ metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(isOpenLinkClick(click({ metaKey: true, altKey: true }), true)).toBe(false)
    expect(isOpenLinkClick(click({ metaKey: true, button: 1 }), true)).toBe(false)
  })

  it("the tooltip hint names the key of the system, and the parse knows both hints", () => {
    expect(openLinkHint(true)).toBe("Cmd+click to open")
    expect(openLinkHint(false)).toBe("Ctrl+click to open")
    expect(isOpenLinkHint("Cmd+click to open")).toBe(true)
    expect(isOpenLinkHint("Ctrl+click to open")).toBe(true)
    expect(isOpenLinkHint("A title of the user")).toBe(false)
  })
})

describe("what a link opens", () => {
  it("knows a document link, a Drive file chip, and a web link, and nothing else", () => {
    expect(linkTargetOf(documentLinkHref(ID))).toEqual({ kind: "document", id: ID })
    expect(linkTargetOf(DRIVE)).toEqual({ kind: "drive", url: DRIVE })
    expect(linkTargetOf("https://example.com/a")).toEqual({ kind: "web", url: "https://example.com/a" })
    expect(linkTargetOf("mailto:a@example.com")).toEqual({ kind: "web", url: "mailto:a@example.com" })
    expect(linkTargetOf("javascript:alert(1)")).toBeNull()
    expect(linkTargetOf("x-editor://doc/__index")).toBeNull()
    expect(linkTargetOf("")).toBeNull()
    expect(linkTargetOf(null)).toBeNull()
  })

  it("names the Open button for a screen reader", () => {
    expect(openButtonLabels({ kind: "document", id: ID }, "Notes")).toEqual({ text: "Open", name: "Open the linked document Notes" })
    expect(openButtonLabels({ kind: "drive", url: DRIVE }, "report.pdf")).toEqual({ text: "Open", name: "Open report.pdf in Drive" })
    expect(openButtonLabels({ kind: "web", url: "https://example.com" }, "Example")).toEqual({ text: "Open", name: "Open the web link Example" })
  })
})

describe("the link at the caret, for the Open button", () => {
  const { doc, paragraph } = testSchema.nodes
  const { link, strong } = testSchema.marks
  const linked = (text: string, href: string, extra = [] as ReturnType<typeof strong.create>[]): PMNode => testSchema.text(text, [...extra, link!.create({ href })])
  // "See " (positions 1 to 5), "Notes" bold and plain in one link (5 to 10),
  // " and " (10 to 15), "web" (15 to 18).
  const d = doc!.create(null, [
    paragraph!.create(null, [testSchema.text("See "), linked("No", documentLinkHref(ID), [strong!.create()]), linked("tes", documentLinkHref(ID)), testSchema.text(" and "), linked("web", "https://example.com")]),
  ])

  it("finds the whole link at a caret inside it or at its ends, with bold and plain text as one link", () => {
    for (const pos of [5, 7, 10]) expect(openableLinkAt(d, link!, pos)).toMatchObject({ from: 5, to: 10, target: { kind: "document", id: ID } })
    expect(openableLinkAt(d, link!, 16)).toMatchObject({ from: 15, to: 18, target: { kind: "web" } })
  })

  it("finds nothing outside a link", () => {
    expect(openableLinkAt(d, link!, 2)).toBeNull()
    expect(openableLinkAt(d, link!, 12)).toBeNull()
  })

  it("finds nothing for a link with an address that opens nothing", () => {
    const other = doc!.create(null, [paragraph!.create(null, [linked("bad", "javascript:void(0)")])])
    expect(openableLinkAt(other, link!, 2)).toBeNull()
  })
})
