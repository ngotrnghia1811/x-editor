// The panel's own styles load with this lazily loaded module, not with the
// entry chunk (round 18, part 2.7).
import "./diagnostics-panel.css"
import { copyText, getLastCopyTier } from "../clipboard/copy-text"

// The ADR names one trigger test for the deferred desktop-shell decision:
// open this page in Chrome and in Epiphany on Ubuntu 24.04, and record
// whether backspace, IME composition, and clipboard work in both. This
// panel runs that test inside the page so nobody has to run it by hand.
// It shows only behind `?diagnostics=1` (`./diagnostics-flag.ts`) and is
// the one place in the codebase where `console.log` is allowed.

function row(label: string, initialValue: string): HTMLDivElement {
  const container = document.createElement("div")
  container.className = "x-diagnostics-row"

  const labelCell = document.createElement("span")
  labelCell.className = "x-diagnostics-label"
  labelCell.textContent = label

  const valueCell = document.createElement("span")
  valueCell.className = "x-diagnostics-value"
  valueCell.textContent = initialValue

  container.appendChild(labelCell)
  container.appendChild(valueCell)
  return container
}

function setValue(container: HTMLElement, text: string): void {
  const valueCell = container.querySelector(".x-diagnostics-value")
  if (valueCell) valueCell.textContent = text
}

export function mountDiagnosticsPanel(root: HTMLElement): void {
  const panel = document.createElement("section")
  panel.className = "x-diagnostics"
  panel.setAttribute("aria-label", "Diagnostics")

  const heading = document.createElement("h2")
  heading.textContent = "Diagnostics"
  panel.appendChild(heading)

  panel.appendChild(row("User agent", navigator.userAgent))
  panel.appendChild(row("Secure context (window.isSecureContext)", String(window.isSecureContext)))

  // Exposes the Ubuntu WebKitGTK defect where typed characters cannot be
  // deleted: watch for `inputType: "deleteContentBackward"` never firing.
  const beforeInputRow = row("beforeinput events", "0 events so far")
  panel.appendChild(beforeInputRow)
  let beforeInputCount = 0
  document.addEventListener("beforeinput", (event) => {
    beforeInputCount += 1
    setValue(beforeInputRow, `${beforeInputCount} events so far, last inputType: ${event.inputType}`)
    console.log("[x-editor diagnostics] beforeinput", event.inputType)
  })

  // Exposes the wry defect where IME preedit text does not appear inside
  // contenteditable: watch whether compositionupdate ever fires while
  // typing with an IME.
  const compositionRow = row("Composition events", "no events yet")
  panel.appendChild(compositionRow)
  const logComposition = (label: string, data: string): void => {
    setValue(compositionRow, `${label}, data: "${data}"`)
    console.log("[x-editor diagnostics] composition", label, data)
  }
  document.addEventListener("compositionstart", (event) => logComposition("compositionstart", event.data))
  document.addEventListener("compositionupdate", (event) => logComposition("compositionupdate", event.data))
  document.addEventListener("compositionend", (event) => logComposition("compositionend", event.data))

  const clipboardRow = row("Clipboard test", "not run yet")
  const clipboardButton = document.createElement("button")
  clipboardButton.type = "button"
  clipboardButton.textContent = "Test clipboard"
  clipboardButton.addEventListener("click", () => {
    void copyText("x-editor clipboard test").then((succeeded) => {
      const tier = getLastCopyTier()
      setValue(clipboardRow, `tier: ${tier}, result: ${succeeded}`)
      console.log("[x-editor diagnostics] clipboard test", { tier, succeeded })
    })
  })
  clipboardRow.appendChild(clipboardButton)
  panel.appendChild(clipboardRow)

  root.appendChild(panel)
}
