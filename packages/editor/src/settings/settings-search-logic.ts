// Unit 32C: the search box of the Settings window. No DOM code here, so
// `tests/settings-search-logic.test.ts` runs the rules under plain Node.
// `settings-search.ts` reads the entries from the DOM and applies the result.
//
// The rules, in short:
// - The query splits on spaces. A row matches when every word is in its
//   text, in any order. The case and the accents do not count.
// - A row is a group of entries: a control row, and the notes, hints, and
//   labels that follow it up to the next control row.
// - The title of the section and the text of a heading add to the text of
//   each row below them. So "page size" finds "Font size" in "Page setup".
// - A query that matches a title, a heading, or a block note shows the
//   whole section, or the whole block.

// "heading": a sub-heading inside a section (for example "Indent guides").
// "row": a row with a control, or a row of a table.
// "text": a note, a hint, or a label. It follows a row and shows with it.
// "note": a hint for the whole block under the last heading.
export type SearchEntryKind = "heading" | "row" | "text" | "note"

export interface SearchEntry {
  readonly kind: SearchEntryKind
  // The words a user can read in the entry, and the names of its controls.
  readonly text: string
  // True when other code hides the entry on purpose. The search leaves it
  // alone and counts it as no match.
  readonly skip?: boolean
  // True for a row that stands outside the block of the last heading, for
  // example "Reset all" after the indent guides.
  readonly top?: boolean
}

export interface SearchSection {
  readonly id: string
  readonly title: string
  readonly entries: readonly SearchEntry[]
}

export interface SectionVerdict {
  readonly id: string
  readonly shown: boolean
  // One flag for each entry of the section, in the same order. An entry
  // with `skip` is false here, and the DOM code does not touch it.
  readonly entries: readonly boolean[]
}

export interface SearchVerdict {
  // False for an empty query. Then every entry shows.
  readonly active: boolean
  readonly sections: readonly SectionVerdict[]
  // The number of sections that show.
  readonly sectionCount: number
  // The number of groups (rows with their hints) that show.
  readonly itemCount: number
}

// Lower case, with no accents, and one space between the words.
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

export function searchWords(query: string): string[] {
  const normal = normalizeSearchText(query)
  return normal === "" ? [] : normal.split(" ")
}

// True when every word is in the text. Zero words match everything.
export function matchesWords(words: readonly string[], text: string): boolean {
  if (words.length === 0) return true
  const normal = normalizeSearchText(text)
  return words.every((word) => normal.includes(word))
}

interface Group {
  readonly indexes: number[]
  readonly parts: string[]
  hasRow: boolean
}

interface Block {
  heading: number | null
  readonly groups: Group[]
  readonly notes: number[]
}

// Splits the entries of a section into blocks. A heading, or a row with
// `top`, starts a block. A row starts a group, and a text entry joins the
// group of the row before it.
function buildBlocks(entries: readonly SearchEntry[]): Block[] {
  const blocks: Block[] = []
  let current: Block = { heading: null, groups: [], notes: [] }
  blocks.push(current)
  entries.forEach((entry, index) => {
    if (entry.skip === true) return
    if (entry.kind === "heading") {
      current = { heading: index, groups: [], notes: [] }
      blocks.push(current)
      return
    }
    if (entry.top === true) {
      current = { heading: null, groups: [], notes: [] }
      blocks.push(current)
    }
    if (entry.kind === "note") {
      current.notes.push(index)
      return
    }
    const last = current.groups[current.groups.length - 1]
    if (entry.kind === "text" && last?.hasRow === true) {
      last.indexes.push(index)
      last.parts.push(entry.text)
      return
    }
    current.groups.push({ indexes: [index], parts: [entry.text], hasRow: entry.kind === "row" })
  })
  return blocks
}

export function filterSettings(sections: readonly SearchSection[], query: string): SearchVerdict {
  const words = searchWords(query)
  if (words.length === 0) {
    return {
      active: false,
      sections: sections.map((section) => ({ id: section.id, shown: true, entries: section.entries.map(() => true) })),
      sectionCount: sections.length,
      itemCount: 0,
    }
  }
  let itemCount = 0
  let sectionCount = 0
  const verdicts = sections.map((section): SectionVerdict => {
    const shown = section.entries.map(() => false)
    const titleHit = matchesWords(words, section.title)
    let any = titleHit
    for (const block of buildBlocks(section.entries)) {
      const heading = block.heading === null ? null : section.entries[block.heading]
      const headingHit = heading !== null && heading !== undefined && matchesWords(words, heading.text)
      const noteHit = block.notes.some((index) => matchesWords(words, section.entries[index]?.text ?? ""))
      const whole = titleHit || headingHit || noteHit
      const context = `${section.title} ${heading?.text ?? ""}`
      let blockHasGroup = false
      for (const group of block.groups) {
        if (!whole && !matchesWords(words, `${context} ${group.parts.join(" ")}`)) continue
        blockHasGroup = true
        itemCount += 1
        for (const index of group.indexes) shown[index] = true
      }
      if (whole) for (const index of block.notes) shown[index] = true
      if (block.heading !== null && (whole || blockHasGroup)) shown[block.heading] = true
      if (whole || blockHasGroup) any = true
    }
    // A title match with no entry in a block still shows the whole section.
    if (titleHit) section.entries.forEach((entry, index) => (shown[index] = entry.skip !== true))
    if (any) sectionCount += 1
    return { id: section.id, shown: any, entries: shown }
  })
  return { active: true, sections: verdicts, sectionCount, itemCount }
}

// The line under the box when nothing matches. It names the query.
export function noResultText(query: string): string {
  const text = query.trim().replace(/\s+/g, " ")
  const shortText = text.length > 60 ? `${text.slice(0, 57)}...` : text
  return `No setting matches "${shortText}".`
}

// The text for a screen reader after each change of the query.
export function resultSummary(verdict: SearchVerdict): string {
  if (!verdict.active) return ""
  if (verdict.sectionCount === 0) return "No result."
  const items = verdict.itemCount === 1 ? "1 setting" : `${verdict.itemCount} settings`
  const sections = verdict.sectionCount === 1 ? "1 section" : `${verdict.sectionCount} sections`
  return `${items} in ${sections}.`
}

// What Escape does while the dialog is open: it clears a box that has text,
// and it closes the dialog when the box is empty.
export function searchEscapeAction(boxText: string): "clear" | "close" {
  return boxText === "" ? "close" : "clear"
}

export interface FindKeyEvent {
  readonly key: string
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

// True for Cmd+F on macOS and the iPad, and for Ctrl+F elsewhere. Settings
// takes this key for its own box, so the find of the browser and the find of
// the editor stay closed.
export function isFindKey(event: FindKeyEvent, isMac: boolean): boolean {
  if (event.key.toLowerCase() !== "f" || event.shiftKey || event.altKey) return false
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}
