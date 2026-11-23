import { EXCLUDE_ATTRIBUTE } from "./visual-issue-logic"

// Unit 34E: the toast of the visual issue tool ("Issue sent. Thank you."
// and the message of a failed picture). WHY not the Undo toast
// (`../undo-toast/undo-toast.ts`): that toast needs an action button, and it
// shows one message at a time for a delete. This toast is a plain status line
// that fades after a few seconds.

export type IssueToastTone = "success" | "error"

export interface IssueToast {
  element: HTMLElement
  show(message: string, tone?: IssueToastTone): void
  hide(): void
}

// Long enough to read one short sentence, short enough to leave the round
// button free again.
export const ISSUE_TOAST_MS = 4000

export function createIssueToast(): IssueToast {
  const element = document.createElement("div")
  element.className = "x-visual-issue-toast"
  element.setAttribute(EXCLUDE_ATTRIBUTE, "")
  element.setAttribute("role", "status")
  element.setAttribute("aria-live", "polite")
  element.hidden = true
  let timer: ReturnType<typeof setTimeout> | null = null

  function hide(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
    element.hidden = true
    element.textContent = ""
  }

  return {
    element,
    show(message, tone = "success"): void {
      if (timer !== null) clearTimeout(timer)
      element.dataset["tone"] = tone
      // A live region speaks a change of text, so the text is set after the
      // element shows.
      element.hidden = false
      element.textContent = message
      timer = setTimeout(hide, ISSUE_TOAST_MS)
    },
    hide,
  }
}
