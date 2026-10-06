import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it, vi } from "vitest"
import { buildContextMenuTemplate, documentLinkId, MAX_SUGGESTIONS, templateLabels, type ContextMenuActions, type ContextMenuFacts } from "../src/main/context-menu"

// Unit 28D, D2: the right-click menu, with fake `params` of the
// `context-menu` event of Electron (`src/main/context-menu.ts`).

const allFlags = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }

function facts(change: Partial<ContextMenuFacts>): ContextMenuFacts {
  return { misspelledWord: "", dictionarySuggestions: [], isEditable: true, selectionText: "", linkURL: "", editFlags: allFlags, ...change }
}

function actions(): ContextMenuActions & Record<string, ReturnType<typeof vi.fn>> {
  return {
    replaceMisspelling: vi.fn(),
    addToDictionary: vi.fn(),
    pastePlainText: vi.fn(),
    openExternalLink: vi.fn(),
    openDocumentLink: vi.fn(),
    copyText: vi.fn(),
  }
}

function click(item: MenuItemConstructorOptions | undefined): void {
  ;(item?.click as unknown as () => void)()
}

const EDIT_ROWS = ["Cut", "Copy", "Paste", "Paste as plain text", "-", "Select all"]

describe("buildContextMenuTemplate (unit 28D)", () => {
  it("shows up to 5 suggestions and Add to dictionary for a misspelled word, then the edit items", () => {
    const fake = actions()
    const template = buildContextMenuTemplate(facts({ misspelledWord: "teh", dictionarySuggestions: ["the", "tech", "ten", "tea", "eh", "tee", "Te"] }), fake)
    expect(templateLabels(template)).toEqual(["the", "tech", "ten", "tea", "eh", "Add to dictionary", "-", ...EDIT_ROWS])
    expect(MAX_SUGGESTIONS).toBe(5)
    click(template[0])
    expect(fake.replaceMisspelling).toHaveBeenCalledWith("the")
    click(template[5])
    expect(fake.addToDictionary).toHaveBeenCalledWith("teh")
  })

  it("says that no suggestion exists, and still offers Add to dictionary", () => {
    const template = buildContextMenuTemplate(facts({ misspelledWord: "qzxv" }), actions())
    expect(templateLabels(template).slice(0, 2)).toEqual(["No spelling suggestions", "Add to dictionary"])
    expect(template[0]?.enabled).toBe(false)
  })

  it("shows only the edit items outside a misspelled word, for example in a code block where Chromium gives no misspelled word", () => {
    expect(templateLabels(buildContextMenuTemplate(facts({}), actions()))).toEqual(EDIT_ROWS)
  })

  it("uses the edit roles and the edit flags of Chromium, and runs the page command for Paste as plain text", () => {
    const fake = actions()
    const template = buildContextMenuTemplate(facts({ editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true } }), fake)
    expect(template.map((item) => item.role ?? null)).toEqual(["cut", "copy", "paste", null, null, "selectAll"])
    expect(template.map((item) => item.enabled ?? null)).toEqual([false, false, true, true, null, true])
    click(template[3])
    expect(fake.pastePlainText).toHaveBeenCalledTimes(1)
  })

  it("adds Open link and Copy link address for a web link, and opens a document link in the page", () => {
    const fake = actions()
    const web = buildContextMenuTemplate(facts({ linkURL: "https://example.com/a" }), fake)
    expect(templateLabels(web)).toEqual(["Open link", "Copy link address", "-", ...EDIT_ROWS])
    click(web[0])
    click(web[1])
    expect(fake.openExternalLink).toHaveBeenCalledWith("https://example.com/a")
    expect(fake.copyText).toHaveBeenCalledWith("https://example.com/a")
    const doc = buildContextMenuTemplate(facts({ linkURL: "x-editor://doc/abc-123" }), fake)
    expect(templateLabels(doc)).toEqual(["Open link", "-", ...EDIT_ROWS])
    click(doc[0])
    expect(fake.openDocumentLink).toHaveBeenCalledWith("abc-123")
  })

  it("offers no Open link for a file link or a script link", () => {
    expect(templateLabels(buildContextMenuTemplate(facts({ linkURL: "file:///etc/passwd" }), actions()))).toEqual(EDIT_ROWS)
    expect(templateLabels(buildContextMenuTemplate(facts({ linkURL: "javascript:alert(1)" }), actions()))).toEqual(EDIT_ROWS)
  })

  it("shows Copy only for a selection outside an editable text, and no menu with nothing to act on", () => {
    expect(templateLabels(buildContextMenuTemplate(facts({ isEditable: false, selectionText: "word" }), actions()))).toEqual(["Copy"])
    expect(buildContextMenuTemplate(facts({ isEditable: false }), actions())).toEqual([])
  })
})

describe("documentLinkId (unit 28D)", () => {
  it("reads the id of an x-editor document link only", () => {
    expect(documentLinkId("x-editor://doc/A1_b-2")).toBe("A1_b-2")
    expect(documentLinkId("x-editor://doc/../x")).toBeNull()
    expect(documentLinkId("https://doc/abc")).toBeNull()
  })
})
