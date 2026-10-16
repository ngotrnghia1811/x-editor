import { filterSettings, noResultText, resultSummary, type SearchEntry, type SearchEntryKind, type SearchSection, type SearchVerdict } from "./settings-search-logic"

// Unit 32C: the search box at the top of the Settings window. It filters the
// rows of every section while you type. The rules are in
// `settings-search-logic.ts`. This module reads the rows from the DOM, applies
// the verdict, and owns one hide mechanism: the class `SEARCH_HIDDEN_CLASS`.
//
// WHY a class and not the `hidden` attribute: other code hides rows on
// purpose with `hidden` and `style.display` (the Language row of Spelling on
// macOS, the buttons of File storage, the warning of the hub toggle). The
// search never reads or writes those two. It adds and removes only its own
// class, so clearing the box gives every row back exactly as it was, and a
// row that other code hides stays hidden under any query.
//
// Marks that a section can put on an element, as the attribute
// `data-settings-search`:
// - "text": a note, a hint, or a label that follows a row and shows with it
//   (the "Full width" box after the page width),
// - "note": a hint for the whole block under the last heading,
// - "row": a row with no control,
// - "section-row": a row that stands outside the block of the last heading,
// - "skip": the search ignores the element.
// An element with no mark is read by its tag and its controls (`classify`).

export const SEARCH_HIDDEN_CLASS = "x-settings-search-hidden"
const MARK = "data-settings-search"
const CONTROLS = "input, select, textarea, button"

export interface SettingsSearchPanel {
  readonly id: string
  readonly title: string
  // The content of the section: the element that `section.render()` returns.
  readonly content: HTMLElement
}

export interface SettingsSearchOptions {
  readonly panels: readonly SettingsSearchPanel[]
  // Runs after each apply, with the new verdict.
  onChange(verdict: SearchVerdict): void
}

export interface SettingsSearch {
  // The bar with the box. It goes between the header and the body.
  readonly element: HTMLElement
  readonly input: HTMLInputElement
  // The line "No setting matches ...". It goes below the panels.
  readonly emptyElement: HTMLElement
  query(): string
  isActive(): boolean
  verdict(): SearchVerdict
  // Empties the box and shows every row. Returns false when the box was
  // empty already.
  clear(): boolean
  // Puts the caret in the box and selects its text.
  focus(): void
  // Reads the rows again and applies the query. The observer calls it after
  // a change of a row while a query is active.
  apply(): void
  destroy(): void
}

interface Leaf {
  readonly element: Element
  readonly entry: SearchEntry
}

function hasRowClass(element: Element): boolean {
  return Array.from(element.classList).some((name) => name.endsWith("-row"))
}

function isWrapper(element: Element): boolean {
  if (element.hasAttribute(MARK)) return false
  const tag = element.tagName
  if (tag === "TABLE" || tag === "TBODY") return true
  if (tag !== "DIV" && tag !== "SECTION") return false
  if (hasRowClass(element)) return false
  return !Array.from(element.children).some((child) => child.matches(CONTROLS))
}

function classify(element: Element): { kind: SearchEntryKind; top: boolean } {
  const mark = element.getAttribute(MARK)
  if (mark === "text" || mark === "note" || mark === "row") return { kind: mark, top: false }
  if (mark === "section-row") return { kind: "row", top: true }
  if (/^H[1-6]$/.test(element.tagName)) return { kind: "heading", top: false }
  if (element.tagName === "TR" || hasRowClass(element) || element.matches(CONTROLS) || element.querySelector(CONTROLS) !== null) return { kind: "row", top: false }
  return { kind: "text", top: false }
}

// True when the element, or an element above it in the section, has no box
// because other code hides it. The search class is off while this runs.
function hiddenByOwner(element: Element, content: Element): boolean {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return true
    if (node === content) break
  }
  return false
}

// The words that a user can read in the element, and the names of its
// controls: the text, the `aria-label`, and every option of a select. It
// leaves out what the user cannot see (a hidden element, the samples that
// carry `aria-hidden`).
function textOf(element: Element): string {
  const parts: string[] = []
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? "")
      return
    }
    if (!(node instanceof Element)) return
    if (node.getAttribute("aria-hidden") === "true" || node.tagName === "SCRIPT" || node.tagName === "STYLE") return
    if (node !== element && getComputedStyle(node).display === "none") return
    const label = node.getAttribute("aria-label")
    if (label) parts.push(label)
    if (node instanceof HTMLSelectElement) {
      for (const option of Array.from(node.options)) parts.push(option.textContent ?? "")
      return
    }
    for (const child of Array.from(node.childNodes)) visit(child)
  }
  visit(element)
  return parts.join(" ")
}

function collectLeaves(content: HTMLElement): Leaf[] {
  const leaves: Leaf[] = []
  const walk = (parent: Element): void => {
    for (const child of Array.from(parent.children)) {
      if (child.tagName === "THEAD" || child.getAttribute(MARK) === "skip") continue
      if (isWrapper(child)) {
        walk(child)
        continue
      }
      const { kind, top } = classify(child)
      const skip = hiddenByOwner(child, content)
      leaves.push({ element: child, entry: { kind, top, skip, text: skip ? "" : textOf(child) } })
    }
  }
  walk(content)
  return leaves
}

export function createSettingsSearch(options: SettingsSearchOptions): SettingsSearch {
  const element = document.createElement("div")
  element.className = "x-settings-search"

  const input = document.createElement("input")
  input.type = "search"
  input.className = "x-settings-search-input"
  input.placeholder = "Search settings"
  input.setAttribute("aria-label", "Search settings")
  input.autocomplete = "off"
  input.spellcheck = false
  input.setAttribute("autocapitalize", "off")
  input.setAttribute("autocorrect", "off")
  input.enterKeyHint = "search"

  // WHY an own Clear button and not the cross of the browser: the cross of
  // WebKit takes a Tab stop that the page cannot reach, and the next Tab
  // leaves the dialog. This button is a normal Tab stop, and it works with a
  // tap on the iPad, where no Escape key shows.
  const clearButton = document.createElement("button")
  clearButton.type = "button"
  clearButton.className = "x-settings-button x-settings-search-clear"
  clearButton.textContent = "Clear"
  clearButton.setAttribute("aria-label", "Clear search")
  clearButton.hidden = true

  // WHY a live region: a screen reader user hears how many settings are left.
  const summary = document.createElement("span")
  summary.className = "x-visually-hidden"
  summary.setAttribute("role", "status")
  element.append(input, clearButton, summary)

  const emptyElement = document.createElement("p")
  emptyElement.className = "x-settings-note x-settings-search-empty"
  emptyElement.setAttribute("role", "status")
  emptyElement.hidden = true

  let marked: Element[] = []
  let last: SearchVerdict = filterSettings([], "")

  function apply(): void {
    // 1. Give back every row that the search hid, so the next steps see the
    //    rows as other code left them.
    for (const node of marked) node.classList.remove(SEARCH_HIDDEN_CLASS)
    marked = []

    const query = input.value
    const leavesById = options.panels.map((panel) => ({ panel, leaves: collectLeaves(panel.content) }))
    const sections: SearchSection[] = leavesById.map(({ panel, leaves }) => ({ id: panel.id, title: panel.title, entries: leaves.map((leaf) => leaf.entry) }))
    last = filterSettings(sections, query)

    // 2. Hide the rows with no match. A row that other code hides has
    //    `skip`, and the search leaves it alone.
    if (last.active) {
      leavesById.forEach(({ leaves }, sectionIndex) => {
        const flags = last.sections[sectionIndex]?.entries ?? []
        leaves.forEach((leaf, index) => {
          if (leaf.entry.skip === true || flags[index] === true) return
          leaf.element.classList.add(SEARCH_HIDDEN_CLASS)
          marked.push(leaf.element)
        })
      })
    }

    clearButton.hidden = query === ""
    const noResult = last.active && last.sectionCount === 0
    emptyElement.hidden = !noResult
    emptyElement.textContent = noResult ? noResultText(query) : ""
    summary.textContent = resultSummary(last)
    options.onChange(last)
  }

  input.addEventListener("input", apply)
  clearButton.addEventListener("click", () => {
    if (input.value !== "") {
      input.value = ""
      apply()
    }
    input.focus()
  })

  // A row can change while a query is active, for example the Language row
  // after the spelling state arrives, or the hub controls after a document
  // switch. The microtask joins many changes into one apply.
  let queued = false
  const observer = new MutationObserver(() => {
    if (!last.active || queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (last.active) apply()
    })
  })
  for (const panel of options.panels) {
    observer.observe(panel.content, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "style"] })
  }

  return {
    element,
    input,
    emptyElement,
    query: () => input.value,
    isActive: () => last.active,
    verdict: () => last,
    clear(): boolean {
      if (input.value === "") return false
      input.value = ""
      apply()
      return true
    },
    focus(): void {
      input.focus()
      input.select()
    },
    apply,
    destroy(): void {
      observer.disconnect()
    },
  }
}
