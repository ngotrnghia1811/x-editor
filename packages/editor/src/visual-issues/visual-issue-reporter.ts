import { sendIssueToHub } from "../workspace/hub-visual-issues"
import { captureArea } from "./capture-area"
import { openIssueEditor, type IssueEditor } from "./visual-issue-editor"
import type { IssueToast } from "./visual-issue-toast"
import {
  BUTTON_LABEL,
  EXCLUDE_ATTRIBUTE,
  SENT_MESSAGE,
  areaBetween,
  isSelectableArea,
  themeKindOf,
  type Area,
  type Point,
} from "./visual-issue-logic"

// Unit 34E (Q-A 9.9, 10.5): the round button, the selection of an area, the
// picture, and the editor. The button is a fixed round button of 40 x 40
// pixels, 16 pixels from the right and the bottom edge. The status row of
// x-editor sits at the TOP of the page, so a button in the corner never
// covers the connection status.

// What the page tells the reporter about itself when a report starts.
export interface IssuePage {
  screen: string
  // The title of the open document, or null when none is open.
  document: string | null
  // "Editor", "Source", or "Side by side", or null.
  viewMode: string | null
}

export interface IssueReporterOptions {
  page(): IssuePage
  hubUrl(): string | null
  toast: IssueToast
}

export type IssuePhase = "idle" | "selecting" | "capturing" | "editing"

export interface IssueReporter {
  button: HTMLButtonElement
  phase(): IssuePhase
  // Starts the selection, the same as a click on the button.
  start(): void
  // Stops the selection or the editor with no report.
  stop(): void
}

const SELECT_HINT = "Drag over the part of the screen with the issue. Press Esc to stop."
const CAPTURE_HINT = "Wait for the picture. Press Esc to cancel."

const ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  '<path d="M4 21V4"/><path d="M4 4h13l-2 4 2 4H4"/></svg>'

export function createIssueReporter(options: IssueReporterOptions): IssueReporter {
  let phase: IssuePhase = "idle"
  let start: Point | null = null
  let end: Point | null = null
  // A capture that was cancelled must not open the editor when it ends.
  let captureToken = 0
  let editor: IssueEditor | null = null

  const button = document.createElement("button")
  button.type = "button"
  button.className = "x-visual-issue-button"
  button.setAttribute(EXCLUDE_ATTRIBUTE, "")
  button.setAttribute("aria-label", BUTTON_LABEL)
  button.title = BUTTON_LABEL
  button.dataset["phase"] = phase
  button.innerHTML = ICON

  const layer = document.createElement("div")
  layer.className = "x-visual-issue-layer"
  layer.setAttribute(EXCLUDE_ATTRIBUTE, "")
  layer.hidden = true

  const selection = document.createElement("div")
  selection.className = "x-visual-issue-selection"
  selection.hidden = true

  const hint = document.createElement("div")
  hint.className = "x-visual-issue-hint"
  const hintText = document.createElement("span")
  hintText.setAttribute("role", "status")
  const hintCancel = document.createElement("button")
  hintCancel.type = "button"
  hintCancel.className = "x-visual-issue-hint-cancel"
  hintCancel.textContent = "Cancel"
  hint.append(hintText, hintCancel)

  layer.append(selection, hint)
  document.body.append(button, layer)

  function setPhase(next: IssuePhase): void {
    phase = next
    button.dataset["phase"] = next
    layer.hidden = next !== "selecting" && next !== "capturing"
    layer.classList.toggle("is-capturing", next === "capturing")
    hintText.textContent = next === "capturing" ? CAPTURE_HINT : SELECT_HINT
    hintCancel.hidden = start !== null
    if (next === "idle" || next === "editing") window.removeEventListener("keydown", onKeydown, true)
    else window.addEventListener("keydown", onKeydown, true)
  }

  function currentArea(): Area | null {
    if (!start || !end) return null
    return areaBetween(start, end, { width: window.innerWidth, height: window.innerHeight })
  }

  function paintSelection(): void {
    const area = currentArea()
    selection.hidden = area === null
    if (area === null) return
    selection.style.left = `${area.x}px`
    selection.style.top = `${area.y}px`
    selection.style.width = `${area.width}px`
    selection.style.height = `${area.height}px`
  }

  function dropDrag(): void {
    start = null
    end = null
    paintSelection()
    hintCancel.hidden = false
  }

  function stop(): void {
    captureToken += 1
    editor?.destroy()
    editor = null
    dropDrag()
    setPhase("idle")
    button.focus()
  }

  // Esc drops a drag first. Without a drag, or while the picture is made, it
  // stops the selection. A capture listener on the window runs before the
  // handlers of the page and of the dialogs under the layer.
  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    if (phase === "selecting" && start !== null) {
      dropDrag()
      return
    }
    stop()
  }

  function pointOf(event: PointerEvent): Point {
    return {
      x: Math.min(Math.max(event.clientX, 0), window.innerWidth),
      y: Math.min(Math.max(event.clientY, 0), window.innerHeight),
    }
  }

  async function capture(area: Area): Promise<void> {
    captureToken += 1
    const token = captureToken
    const page = options.page()
    const size = { width: window.innerWidth, height: window.innerHeight }
    const theme = themeKindOf(getComputedStyle(document.documentElement).colorScheme, getComputedStyle(document.body).backgroundColor)
    setPhase("capturing")
    try {
      const picture = await captureArea(area)
      if (token !== captureToken) return
      setPhase("editing")
      editor = openIssueEditor({
        picture,
        context: { screen: page.screen, document: page.document, viewMode: page.viewMode, width: size.width, height: size.height, theme },
        send: (report) => sendIssueToHub(options.hubUrl(), report),
        onClose: (sent) => {
          editor = null
          dropDrag()
          setPhase("idle")
          button.focus()
          if (sent) options.toast.show(SENT_MESSAGE)
        },
      })
    } catch (error) {
      if (token !== captureToken) return
      dropDrag()
      setPhase("idle")
      button.focus()
      options.toast.show(`The picture failed: ${error instanceof Error ? error.message : String(error)}`, "error")
    }
  }

  layer.addEventListener("pointerdown", (event) => {
    if (phase !== "selecting" || event.button !== 0) return
    if (event.target instanceof Node && hint.contains(event.target)) return
    event.preventDefault()
    layer.setPointerCapture(event.pointerId)
    start = pointOf(event)
    end = start
    hintCancel.hidden = true
    paintSelection()
  })
  layer.addEventListener("pointermove", (event) => {
    if (phase !== "selecting" || start === null) return
    end = pointOf(event)
    paintSelection()
  })
  layer.addEventListener("pointerup", (event) => {
    if (phase !== "selecting" || start === null) return
    end = pointOf(event)
    const area = currentArea()
    if (layer.hasPointerCapture(event.pointerId)) layer.releasePointerCapture(event.pointerId)
    // An area under 16 x 16 pixels takes no picture: the selection goes on.
    if (area === null || !isSelectableArea(area)) {
      dropDrag()
      return
    }
    void capture(area)
  })
  layer.addEventListener("pointercancel", () => {
    if (phase === "selecting") dropDrag()
  })
  hintCancel.addEventListener("click", () => stop())
  button.addEventListener("click", () => {
    if (phase === "idle") api.start()
  })

  const api: IssueReporter = {
    button,
    phase: () => phase,
    start(): void {
      if (phase !== "idle") return
      dropDrag()
      setPhase("selecting")
    },
    stop,
  }
  return api
}
