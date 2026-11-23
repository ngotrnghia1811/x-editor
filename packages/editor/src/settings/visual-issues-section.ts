import { listIssuesOnHub, readIssuePictureOnHub, resolveIssueOnHub, type IssueResult } from "../workspace/hub-visual-issues"
import { NOTE_LIMIT, openCountText, reportFacts, type IssueList, type IssueReport } from "../visual-issues/visual-issue-logic"
import type { SettingsSection } from "./settings-registry"

// Unit 34E (Q-A 10.6): the "Visual issues" section of Settings. It lists the
// reports of the hub with the count of the open ones. Open reports come first,
// then resolved ones, newest first in each group. An open report has an
// optional resolution note and the button "Mark resolved". A resolved report
// stays on the list with its note. No report can be deleted or reopened.

export const VISUAL_ISSUES_SECTION_ID = "visual-issues"
export const VISUAL_ISSUES_LABEL = "Visual issues"

export interface VisualIssuesSectionDeps {
  hubUrl(): string | null
  list?: (hubUrl: string | null) => Promise<IssueResult<IssueList>>
  resolve?: (hubUrl: string | null, id: string, note: string) => Promise<IssueResult<IssueReport>>
  readPicture?: (hubUrl: string | null, id: string) => Promise<IssueResult<string>>
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

export function createVisualIssuesSection(deps: VisualIssuesSectionDeps): SettingsSection {
  const list = deps.list ?? listIssuesOnHub
  const resolve = deps.resolve ?? resolveIssueOnHub
  const readPicture = deps.readPicture ?? readIssuePictureOnHub

  const root = document.createElement("div")
  root.className = "x-visual-issues"
  root.dataset["open"] = ""

  const summary = document.createElement("p")
  summary.className = "x-visual-issues-summary"

  const status = document.createElement("p")
  status.className = "x-visual-issues-status"
  status.setAttribute("role", "status")
  status.hidden = true

  const items = document.createElement("div")
  items.className = "x-visual-issues-list"

  root.append(summary, status, items)

  // A render that a newer render replaced must not add pictures.
  let renderToken = 0

  function setStatus(message: string | null): void {
    status.hidden = message === null
    status.textContent = message ?? ""
  }

  function renderItem(report: IssueReport): HTMLElement {
    const item = document.createElement("div")
    item.className = "x-visual-issues-item"
    item.dataset["id"] = report.id
    item.dataset["status"] = report.status

    const head = document.createElement("div")
    head.className = "x-visual-issues-head"
    const badge = document.createElement("span")
    badge.className = "x-visual-issues-badge"
    badge.textContent = report.status
    const time = document.createElement("span")
    time.textContent = formatTime(report.createdAt)
    head.append(badge, time)

    const comment = document.createElement("p")
    comment.className = "x-visual-issues-comment"
    comment.textContent = report.comment

    const facts = document.createElement("p")
    facts.className = "x-visual-issues-facts"
    facts.textContent = reportFacts(report)

    const picture = document.createElement("button")
    picture.type = "button"
    picture.className = "x-visual-issues-picture"
    picture.setAttribute("aria-label", "Show the picture at full size")
    picture.hidden = true
    const image = document.createElement("img")
    image.alt = "Picture of the report"
    picture.append(image)
    picture.addEventListener("click", () => {
      const full = picture.classList.toggle("is-full")
      picture.setAttribute("aria-label", full ? "Show the picture small" : "Show the picture at full size")
    })

    item.append(head, comment, facts, picture)

    if (report.status === "Resolved") {
      const note = document.createElement("p")
      note.className = "x-visual-issues-note"
      const when = report.resolution ? ` ${formatTime(report.resolution.at)}.` : ""
      const text = report.resolution?.note ?? ""
      note.textContent = `Resolved${when} ${text.length > 0 ? `Note: ${text}` : "No note."}`
      item.append(note)
      return item
    }

    const row = document.createElement("div")
    row.className = "x-visual-issues-resolve-row"
    const noteLabel = document.createElement("label")
    noteLabel.textContent = "Resolution note (optional)"
    const noteInput = document.createElement("input")
    noteInput.type = "text"
    noteInput.maxLength = NOTE_LIMIT
    noteInput.id = `x-visual-issues-note-${report.id}`
    noteLabel.htmlFor = noteInput.id
    const resolveButton = document.createElement("button")
    resolveButton.type = "button"
    resolveButton.className = "x-visual-issue-resolve"
    resolveButton.textContent = "Mark resolved"
    const error = document.createElement("p")
    error.className = "x-visual-issues-error"
    error.setAttribute("role", "alert")
    error.hidden = true
    resolveButton.addEventListener("click", () => {
      resolveButton.disabled = true
      error.hidden = true
      void resolve(deps.hubUrl(), report.id, noteInput.value.trim()).then((result) => {
        if (!result.ok) {
          resolveButton.disabled = false
          error.textContent = result.message
          error.hidden = false
          return
        }
        void load()
      })
    })
    row.append(noteLabel, noteInput, resolveButton)
    item.append(row, error)
    return item
  }

  // Loads the pictures one at a time, so a long list does not open many
  // requests at once.
  async function loadPictures(reports: readonly IssueReport[], token: number): Promise<void> {
    for (const report of reports) {
      if (token !== renderToken) return
      const result = await readPicture(deps.hubUrl(), report.id)
      if (token !== renderToken || !result.ok) continue
      const item = items.querySelector<HTMLElement>(`[data-id="${report.id}"]`)
      const picture = item?.querySelector<HTMLButtonElement>(".x-visual-issues-picture")
      const image = picture?.querySelector("img")
      if (!picture || !image) continue
      image.src = result.value
      picture.hidden = false
    }
  }

  function showList(value: IssueList): void {
    renderToken += 1
    const token = renderToken
    root.dataset["open"] = String(value.open)
    root.dataset["resolved"] = String(value.resolved)
    summary.textContent = openCountText(value.open)
    items.replaceChildren(...value.reports.map(renderItem))
    setStatus(value.reports.length === 0 ? "No reports yet. Use the round button at the bottom right of the page to report one." : null)
    void loadPictures(value.reports, token)
  }

  async function load(): Promise<void> {
    setStatus("Reading the reports from the hub...")
    const result = await list(deps.hubUrl())
    if (!result.ok) {
      renderToken += 1
      root.dataset["open"] = ""
      summary.textContent = "The reports are not available."
      items.replaceChildren()
      setStatus(result.message)
      return
    }
    showList(result.value)
  }

  summary.textContent = "The reports are not read yet."
  return { id: VISUAL_ISSUES_SECTION_ID, label: VISUAL_ISSUES_LABEL, render: () => root, onShow: () => void load() }
}
