import { copyText } from "../clipboard/copy-text"

// Crepe's own CodeMirror feature ships a copy button (see
// node_modules/@milkdown/components/src/code-block/view/components/copy-button.tsx),
// but it calls `navigator.clipboard.writeText` and `document.execCommand`
// directly, bypassing the one required `copyText` helper. Section 6.3 makes
// `copyText` the only copy site in the whole codebase, so this module hides
// Crepe's button with CSS (see code-block.css) and adds one of our own,
// wired to `copyText`, to every code block already in the DOM and to every
// one added later.
const BLOCK_SELECTOR = ".milkdown-code-block"
const BUTTON_CLASS = "x-code-copy-button"
const RESET_DELAY_MS = 1500

// CodeMirror 6 renders each source line as its own `.cm-line` element.
// `Element.textContent` on the shared container would run every line
// together with no separator, so the lines are read and joined by hand.
function readCodeText(block: Element): string {
  const lines = block.querySelectorAll(".cm-content .cm-line")
  if (lines.length > 0) {
    return Array.from(lines)
      .map((line) => line.textContent ?? "")
      .join("\n")
  }
  const placeholder = block.querySelector(".milkdown-code-block-placeholder code")
  return placeholder?.textContent ?? ""
}

function createButton(): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.className = BUTTON_CLASS
  button.textContent = "Copy"
  button.setAttribute("aria-label", "Copy code block")
  return button
}

function wireButton(button: HTMLButtonElement, block: Element): void {
  let resetTimer: ReturnType<typeof setTimeout> | undefined

  button.addEventListener("click", () => {
    const text = readCodeText(block)
    void copyText(text).then((succeeded) => {
      window.clearTimeout(resetTimer)
      button.classList.toggle("is-copied", succeeded)
      button.classList.toggle("is-failed", !succeeded)
      button.textContent = succeeded ? "Copied" : "Copy failed"
      resetTimer = setTimeout(() => {
        button.textContent = "Copy"
        button.classList.remove("is-copied", "is-failed")
      }, RESET_DELAY_MS)
    })
  })
}

function ensureEnhanced(block: Element): void {
  if (!(block instanceof HTMLElement)) return

  const header = block.querySelector(".tools")
  if (header instanceof HTMLElement) {
    header.setAttribute("contenteditable", "false")
  }

  if (block.querySelector(`:scope > .${BUTTON_CLASS}`)) return
  const button = createButton()
  wireButton(button, block)
  block.appendChild(button)
}

// Watches `root` for code blocks that appear, re-appear after the lazy
// teardown Crepe runs for off-screen blocks, or arrive later because the
// user typed a new fenced code block.
export function enhanceCodeBlockCopyButtons(root: HTMLElement): () => void {
  const scan = (): void => {
    root.querySelectorAll(BLOCK_SELECTOR).forEach((block) => ensureEnhanced(block))
  }

  scan()

  const observer = new MutationObserver(scan)
  observer.observe(root, { childList: true, subtree: true })

  return () => observer.disconnect()
}
