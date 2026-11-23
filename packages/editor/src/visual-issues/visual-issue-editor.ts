import type { IssueResult, IssueSend } from "../workspace/hub-visual-issues"
import type { IssueReport } from "./visual-issue-logic"
import type { CapturedPicture } from "./capture-area"
import {
  BUTTON_LABEL,
  COMMENT_LIMIT,
  EXCLUDE_ATTRIBUTE,
  PEN_COLOR,
  PEN_SCREEN_WIDTH,
  PICTURE_TOO_LARGE_MESSAGE,
  commentCounter,
  commentProblem,
  firstFittingScale,
  pngBytesOf,
} from "./visual-issue-logic"

// Unit 34E: the editor of one report. It shows the picture of the selected
// area, a red pen, the comment, and the two buttons. Words and sizes follow
// the oc2 skill `visual-issue-tool`.

// What the page knows when the report starts. The window size is the size at
// the time of the selection, not at the time of the send.
export type IssueContext = Omit<IssueSend, "picture" | "comment">

export interface IssueEditorOptions {
  picture: CapturedPicture
  context: IssueContext
  send(report: IssueSend): Promise<IssueResult<IssueReport>>
  // Runs after the dialog left the page, for a Cancel and for a send.
  onClose(sent: boolean): void
}

export interface IssueEditor {
  element: HTMLElement
  // Removes the dialog with no callback.
  destroy(): void
}

interface Stroke {
  // The width in pixels of the picture.
  width: number
  points: Array<[number, number]>
}

function drawStrokes(context: CanvasRenderingContext2D, strokes: readonly Stroke[], scale: number): void {
  context.strokeStyle = PEN_COLOR
  context.fillStyle = PEN_COLOR
  context.lineCap = "round"
  context.lineJoin = "round"
  for (const stroke of strokes) {
    const [first] = stroke.points
    if (!first) continue
    context.lineWidth = stroke.width * scale
    if (stroke.points.length === 1) {
      // A click draws a dot.
      context.beginPath()
      context.arc(first[0] * scale, first[1] * scale, (stroke.width * scale) / 2, 0, Math.PI * 2)
      context.fill()
      continue
    }
    context.beginPath()
    context.moveTo(first[0] * scale, first[1] * scale)
    for (const point of stroke.points.slice(1)) context.lineTo(point[0] * scale, point[1] * scale)
    context.stroke()
  }
}

function loadPicture(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("The picture of the area did not load."))
    image.src = dataUrl
  })
}

function button(label: string, className: string): HTMLButtonElement {
  const element = document.createElement("button")
  element.type = "button"
  element.className = className
  element.textContent = label
  return element
}

export function openIssueEditor(options: IssueEditorOptions): IssueEditor {
  const { picture } = options
  const strokes: Stroke[] = []
  let base: HTMLImageElement | null = null
  let sending = false
  let finished = false

  const backdrop = document.createElement("div")
  backdrop.className = "x-visual-issue-backdrop"
  backdrop.setAttribute(EXCLUDE_ATTRIBUTE, "")

  const dialog = document.createElement("div")
  dialog.className = "x-visual-issue-dialog"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", "x-visual-issue-title")
  dialog.setAttribute("aria-describedby", "x-visual-issue-description")

  const title = document.createElement("h2")
  title.id = "x-visual-issue-title"
  title.className = "x-visual-issue-title"
  title.textContent = BUTTON_LABEL

  const description = document.createElement("p")
  description.id = "x-visual-issue-description"
  description.className = "x-visual-issue-description"
  description.textContent = "Draw on the picture to mark the issue. Then write what is wrong."

  const tools = document.createElement("div")
  tools.className = "x-visual-issue-tools"
  const undoButton = button("Undo", "x-visual-issue-tool")
  const clearButton = button("Clear", "x-visual-issue-tool")
  tools.append(undoButton, clearButton)

  const canvas = document.createElement("canvas")
  canvas.className = "x-visual-issue-canvas"
  canvas.width = picture.width
  canvas.height = picture.height
  canvas.setAttribute("aria-label", "Picture of the selected area. Draw on it to mark the issue.")
  canvas.setAttribute("role", "img")
  // The picture shows at its size on the screen, and never wider than the
  // dialog or taller than 55 percent of the window.
  const shownWidth = picture.width / picture.ratio
  canvas.style.width = `min(${shownWidth}px, 100%, calc(55vh * ${picture.width / picture.height}))`
  canvas.style.aspectRatio = `${picture.width} / ${picture.height}`

  const label = document.createElement("label")
  label.className = "x-visual-issue-label"
  label.htmlFor = "x-visual-issue-comment"
  label.textContent = "Comment (required)"

  const comment = document.createElement("textarea")
  comment.id = "x-visual-issue-comment"
  comment.className = "x-visual-issue-comment"
  comment.maxLength = COMMENT_LIMIT
  comment.rows = 4
  // 16 px stops the zoom of the iPad on a focus.
  comment.style.fontSize = "16px"

  const counter = document.createElement("div")
  counter.className = "x-visual-issue-counter"

  const error = document.createElement("p")
  error.className = "x-visual-issue-error"
  error.setAttribute("role", "alert")
  error.hidden = true

  const actions = document.createElement("div")
  actions.className = "x-visual-issue-actions"
  const cancelButton = button("Cancel", "x-visual-issue-cancel")
  const sendButton = button("Send issue", "x-visual-issue-send")
  actions.append(cancelButton, sendButton)

  dialog.append(title, description, tools, canvas, label, comment, counter, error, actions)
  backdrop.append(dialog)

  function redraw(): void {
    const context = canvas.getContext("2d")
    if (!context || !base) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.drawImage(base, 0, 0, canvas.width, canvas.height)
    drawStrokes(context, strokes, 1)
  }

  function refresh(): void {
    undoButton.disabled = sending || strokes.length === 0
    clearButton.disabled = sending || strokes.length === 0
    sendButton.disabled = sending || commentProblem(comment.value) !== null
    counter.textContent = commentCounter(comment.value)
  }

  function showError(message: string | null): void {
    error.hidden = message === null
    error.textContent = message ?? ""
  }

  // The picture with the strokes merged in, as a PNG data address of at most
  // 4 MB. It shrinks to 3/4, 1/2, and 1/3 of its size until it fits. Null
  // when even 1/3 is too large.
  function mergedPicture(): string | null {
    const made = new Map<number, string>()
    const scale = firstFittingScale((candidate) => {
      const merged = document.createElement("canvas")
      merged.width = Math.max(1, Math.round(picture.width * candidate))
      merged.height = Math.max(1, Math.round(picture.height * candidate))
      const context = merged.getContext("2d")
      if (!context || !base) return Number.POSITIVE_INFINITY
      context.drawImage(base, 0, 0, merged.width, merged.height)
      drawStrokes(context, strokes, candidate)
      const url = merged.toDataURL("image/png")
      made.set(candidate, url)
      return pngBytesOf(url)
    })
    return scale === null ? null : (made.get(scale) ?? null)
  }

  function close(sent: boolean): void {
    if (finished) return
    finished = true
    document.removeEventListener("keydown", onKeydown, true)
    backdrop.remove()
    options.onClose(sent)
  }

  async function send(): Promise<void> {
    if (sending || commentProblem(comment.value) !== null) return
    sending = true
    showError(null)
    refresh()
    try {
      const merged = mergedPicture()
      if (merged === null) {
        showError(PICTURE_TOO_LARGE_MESSAGE)
        return
      }
      const result = await options.send({ ...options.context, picture: merged, comment: comment.value })
      if (!result.ok) {
        // The drawing and the comment stay, so the user can send again.
        showError(result.message)
        return
      }
      close(true)
    } finally {
      sending = false
      if (!finished) refresh()
    }
  }

  function focusable(): HTMLElement[] {
    return [...dialog.querySelectorAll<HTMLElement>("button, textarea")].filter((element) => !(element instanceof HTMLButtonElement && element.disabled))
  }

  // A capture listener: it runs before the handlers of the page and of the
  // dialogs under this one (Settings, Trash), so Escape closes this editor
  // only.
  function onKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      if (!sending) close(false)
      return
    }
    if (event.key === "Tab") {
      const items = focusable()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      if (!dialog.contains(active)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
      return
    }
    // Keys inside the dialog stay inside: the page under it has shortcuts.
    if (dialog.contains(event.target as Node | null) && (event.metaKey || event.ctrlKey)) event.stopPropagation()
  }

  // The pen. The width on the screen is 3 CSS pixels, so the width in pixels
  // of the picture depends on how far the canvas is scaled down on the page.
  function pointOf(event: PointerEvent): [number, number] {
    const rect = canvas.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height
    return [Math.min(Math.max(x, 0), canvas.width), Math.min(Math.max(y, 0), canvas.height)]
  }

  let current: Stroke | null = null
  canvas.addEventListener("pointerdown", (event) => {
    if (sending || event.button !== 0) return
    event.preventDefault()
    canvas.setPointerCapture(event.pointerId)
    const rect = canvas.getBoundingClientRect()
    current = { width: PEN_SCREEN_WIDTH * (canvas.width / Math.max(rect.width, 1)), points: [pointOf(event)] }
    strokes.push(current)
    redraw()
    refresh()
  })
  canvas.addEventListener("pointermove", (event) => {
    if (!current) return
    current.points.push(pointOf(event))
    redraw()
  })
  const endStroke = (event: PointerEvent): void => {
    if (!current) return
    current = null
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
    redraw()
  }
  canvas.addEventListener("pointerup", endStroke)
  canvas.addEventListener("pointercancel", endStroke)

  undoButton.addEventListener("click", () => {
    strokes.pop()
    redraw()
    refresh()
  })
  clearButton.addEventListener("click", () => {
    strokes.length = 0
    redraw()
    refresh()
  })
  comment.addEventListener("input", () => {
    showError(null)
    refresh()
  })
  cancelButton.addEventListener("click", () => close(false))
  sendButton.addEventListener("click", () => void send())

  document.body.appendChild(backdrop)
  document.addEventListener("keydown", onKeydown, true)
  refresh()
  comment.focus()
  void loadPicture(picture.dataUrl).then(
    (image) => {
      base = image
      redraw()
    },
    (loadError: unknown) => showError(loadError instanceof Error ? loadError.message : "The picture of the area did not load."),
  )

  return {
    element: backdrop,
    destroy(): void {
      finished = true
      document.removeEventListener("keydown", onKeydown, true)
      backdrop.remove()
    },
  }
}
