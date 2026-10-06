import type { LinkedFromRow } from "./backlink-index"

// Unit 27C, W3: the "Linked from" panel below the document, inside the
// document column. Each row names a document that links to the open one,
// with the text around its first link there. A click or Enter on a row
// opens that document and selects the link. The panel hides when no
// document links here. `main.ts` creates it once for the whole page, like
// the outline panel, and gives it new rows after each change
// (`links/backlink-index.ts`, `linkedFromRows`).

export interface BacklinksPanelOptions {
  onOpen(id: string): void
}

export interface BacklinksPanel {
  element: HTMLElement
  update(rows: readonly LinkedFromRow[]): void
  isShown(): boolean
  // Puts the focus on the first row and scrolls the panel into view.
  // Returns false when the panel shows no row.
  focusFirst(): boolean
}

export function createBacklinksPanel(options: BacklinksPanelOptions): BacklinksPanel {
  const region = document.createElement("section")
  region.className = "x-backlinks"
  region.setAttribute("aria-labelledby", "x-backlinks-title")
  region.hidden = true

  const heading = document.createElement("h2")
  heading.className = "x-backlinks-title"
  heading.id = "x-backlinks-title"
  heading.textContent = "Linked from"

  const list = document.createElement("ul")
  list.className = "x-backlinks-list"

  region.append(heading, list)

  let shownKey = ""
  let buttons: HTMLButtonElement[] = []

  // ArrowDown and ArrowUp move between the rows, the same as a list of
  // buttons in the sidebar. Tab leaves the panel.
  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    event.preventDefault()
    const next = buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]
    next?.focus()
  })

  return {
    element: region,

    update(rows): void {
      // WHY a key: the panel gets new rows after each edit of the open
      // document. Rows that did not change keep their elements, so the
      // focus of a row stays.
      const key = JSON.stringify(rows.map((row) => [row.id, row.title, row.snippet.before, row.snippet.match, row.snippet.after, row.count]))
      if (key === shownKey) return
      shownKey = key
      const focused = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons = rows.map((row) => {
        const button = document.createElement("button")
        button.type = "button"
        button.className = "x-backlinks-row"
        button.dataset["documentId"] = row.id
        const title = document.createElement("span")
        title.className = "x-backlinks-row-title"
        title.textContent = row.title
        const snippet = document.createElement("span")
        snippet.className = "x-backlinks-row-snippet"
        const match = document.createElement("mark")
        match.textContent = row.snippet.match
        snippet.append(row.snippet.before, match, row.snippet.after)
        button.append(title, snippet)
        if (row.count > 1) {
          const count = document.createElement("span")
          count.className = "x-backlinks-row-count"
          count.textContent = `${row.count} links`
          button.appendChild(count)
        }
        button.setAttribute("aria-label", `${row.title}: ${row.snippet.before}${row.snippet.match}${row.snippet.after}`)
        button.addEventListener("click", () => options.onOpen(row.id))
        return button
      })
      list.replaceChildren(
        ...buttons.map((button) => {
          const item = document.createElement("li")
          item.appendChild(button)
          return item
        }),
      )
      region.hidden = rows.length === 0
      if (focused >= 0) buttons[Math.min(focused, buttons.length - 1)]?.focus()
    },

    isShown(): boolean {
      return !region.hidden
    },

    focusFirst(): boolean {
      const first = buttons[0]
      if (region.hidden || !first) return false
      region.scrollIntoView({ block: "nearest" })
      first.focus()
      return true
    },
  }
}
