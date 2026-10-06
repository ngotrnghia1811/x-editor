import { EditorView } from "@codemirror/view"
import { copyText } from "../clipboard/copy-text"
import { COPY_BUTTON_NAME, COPY_BUTTON_TEXT, COPY_FEEDBACK_MS, copyFeedback, pickCodeText } from "./copy-button-logic"

// Crepe's own CodeMirror feature ships a copy button, with the
// `copyText`, `copyIcon`, and `onCopy` options (see
// node_modules/@milkdown/components/src/code-block/view/components/copy-button.tsx).
// Its click handler always calls `navigator.clipboard.writeText` itself
// and calls `onCopy` only after that, so no option makes it use the
// desktop clipboard bridge first. Section 6.3 makes `copyText` the only
// copy site in the whole codebase, so this module hides Crepe's button
// with CSS (see code-block.css) and adds one of our own, wired to
// `copyText`, to every code block already in the DOM and to every one
// added later.
const BLOCK_SELECTOR = ".milkdown-code-block"
const BUTTON_CLASS = "x-code-copy-button"

function readCodeText(block: Element): string {
  const editor = block.querySelector(".cm-editor")
  const view = editor instanceof HTMLElement ? EditorView.findFromDOM(editor) : null
  const placeholder = block.querySelector(".milkdown-code-block-placeholder code")
  return pickCodeText(view ? view.state.doc.toString() : null, placeholder?.textContent ?? null)
}

function createButton(): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.className = BUTTON_CLASS
  button.textContent = COPY_BUTTON_TEXT
  button.setAttribute("aria-label", COPY_BUTTON_NAME)
  button.title = COPY_BUTTON_NAME
  // WHY: the button sits inside the editable document. A non-editable
  // island keeps the caret out of it and keeps it in the Tab order.
  button.contentEditable = "false"
  return button
}

// Watches `root` for code blocks that appear, re-appear after the lazy
// teardown Crepe runs for off-screen blocks, or arrive later because the
// user typed a new fenced code block.
//
// The button is plain DOM inside Crepe's code block node view. That node
// view has no content element, so ProseMirror ignores every DOM change in
// it. The button never reaches the document, the Yjs update, the Markdown
// export, or the Markdown source.
export function enhanceCodeBlockCopyButtons(root: HTMLElement): () => void {
  // One polite live region for every Copy button of this document. It
  // exists before the first copy, so a screen reader reads the text that
  // arrives later. It sits outside the editable document.
  const status = document.createElement("span")
  status.className = "x-code-copy-status x-visually-hidden"
  status.setAttribute("role", "status")
  document.body.appendChild(status)

  const timers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>()
  let statusTimer: ReturnType<typeof setTimeout> | undefined

  function showResult(button: HTMLButtonElement, succeeded: boolean): void {
    const feedback = copyFeedback(succeeded)
    clearTimeout(timers.get(button))
    button.classList.remove("is-copied", "is-failed")
    button.classList.add(feedback.className)
    button.textContent = feedback.text
    timers.set(
      button,
      setTimeout(() => {
        timers.delete(button)
        button.textContent = COPY_BUTTON_TEXT
        button.classList.remove("is-copied", "is-failed")
      }, COPY_FEEDBACK_MS)
    )
    clearTimeout(statusTimer)
    status.textContent = feedback.announcement
    statusTimer = setTimeout(() => {
      status.textContent = ""
    }, COPY_FEEDBACK_MS)
  }

  function ensureEnhanced(block: Element): void {
    if (!(block instanceof HTMLElement)) return

    const header = block.querySelector(".tools")
    if (header instanceof HTMLElement) {
      header.setAttribute("contenteditable", "false")
    }

    if (block.querySelector(`:scope > .${BUTTON_CLASS}`)) return
    const button = createButton()
    button.addEventListener("click", () => {
      void copyText(readCodeText(block)).then((succeeded) => showResult(button, succeeded))
    })
    block.appendChild(button)
  }

  const scan = (): void => {
    root.querySelectorAll(BLOCK_SELECTOR).forEach((block) => ensureEnhanced(block))
  }

  scan()

  const observer = new MutationObserver(scan)
  observer.observe(root, { childList: true, subtree: true })

  return () => {
    observer.disconnect()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    clearTimeout(statusTimer)
    status.remove()
  }
}
