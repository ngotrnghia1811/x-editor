import type { MenuItemConstructorOptions } from "electron"

// Unit 28D, D2: the right-click menu of the page. Electron shows no menu of
// its own, so before this unit a right-click did nothing. The menu holds:
// 1. On a word with a red line: up to `MAX_SUGGESTIONS` suggestions, then
//    "Add to dictionary".
// 2. On a link: "Open link" and "Copy link address".
// 3. In a text that takes typing (the editor, a code block, the Markdown
//    source, a text field): Cut, Copy, Paste, Paste as plain text, and
//    Select all.
// 4. On a selection in other text: Copy.
// With none of these, no menu shows.
//
// A code block, inline code, and the Markdown source have `spellcheck` off,
// so Chromium gives no misspelled word there, and the menu has no
// suggestion row.
//
// Only a type import of `electron`, so `tests/context-menu.test.ts` builds
// the template under plain Node with a fake `params`.

export const MAX_SUGGESTIONS = 5

// The part of the `context-menu` params of Electron that the menu reads.
export interface ContextMenuFacts {
  misspelledWord: string
  dictionarySuggestions: readonly string[]
  isEditable: boolean
  selectionText: string
  linkURL: string
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

export interface ContextMenuActions {
  replaceMisspelling: (word: string) => void
  addToDictionary: (word: string) => void
  pastePlainText: () => void
  // A web link or a mail link: the browser of the system opens it.
  openExternalLink: (url: string) => void
  // A link to another x-editor document: the page opens the document.
  openDocumentLink: (id: string) => void
  copyText: (text: string) => void
}

// The id of an x-editor document link, `x-editor://doc/<id>`, or null. The
// pattern is the one of `packages/editor/src/links/link-schema.ts`.
export function documentLinkId(url: string): string | null {
  const match = /^x-editor:\/\/doc\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/.exec(url)
  return match ? (match[1] ?? null) : null
}

function isWebOrMailLink(url: string): boolean {
  return /^(https?:|mailto:)/i.test(url)
}

export function buildContextMenuTemplate(facts: ContextMenuFacts, actions: ContextMenuActions): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = []

  const word = facts.misspelledWord.trim()
  if (word.length > 0) {
    const suggestions = facts.dictionarySuggestions.slice(0, MAX_SUGGESTIONS)
    const rows: MenuItemConstructorOptions[] =
      suggestions.length > 0
        ? suggestions.map((suggestion) => ({ label: suggestion, click: () => actions.replaceMisspelling(suggestion) }))
        : [{ label: "No spelling suggestions", enabled: false }]
    rows.push({ label: "Add to dictionary", click: () => actions.addToDictionary(word) })
    groups.push(rows)
  }

  const link = facts.linkURL
  if (link.length > 0) {
    const documentId = documentLinkId(link)
    if (documentId !== null) {
      groups.push([{ label: "Open link", click: () => actions.openDocumentLink(documentId) }])
    } else if (isWebOrMailLink(link)) {
      groups.push([
        { label: "Open link", click: () => actions.openExternalLink(link) },
        { label: "Copy link address", click: () => actions.copyText(link.replace(/^mailto:/i, "")) },
      ])
    }
  }

  if (facts.isEditable) {
    groups.push([
      { role: "cut", label: "Cut", enabled: facts.editFlags.canCut },
      { role: "copy", label: "Copy", enabled: facts.editFlags.canCopy },
      { role: "paste", label: "Paste", enabled: facts.editFlags.canPaste },
      { label: "Paste as plain text", enabled: facts.editFlags.canPaste, click: () => actions.pastePlainText() },
    ])
    groups.push([{ role: "selectAll", label: "Select all", enabled: facts.editFlags.canSelectAll }])
  } else if (facts.selectionText.trim().length > 0) {
    groups.push([{ role: "copy", label: "Copy", enabled: facts.editFlags.canCopy }])
  }

  const template: MenuItemConstructorOptions[] = []
  for (const group of groups) {
    if (template.length > 0) template.push({ type: "separator" })
    template.push(...group)
  }
  return template
}

// The labels of a template, for the log of a test run and the checks.
export function templateLabels(template: readonly MenuItemConstructorOptions[]): string[] {
  return template.map((item) => (item.type === "separator" ? "-" : String(item.label ?? item.role ?? "")))
}
