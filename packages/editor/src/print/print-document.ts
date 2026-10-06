import { getHostPrintBridge, pdfAnswerNotice, readHostPdfAnswer } from "./host-print-bridge"

// Unit 28D, D4: "Export as PDF".
// - The desktop app: the main process shows a Save dialog with
//   `<title>.pdf`, and writes the `printToPDF` output of the window.
// - A browser tab and the iPad web app: the print sheet of the browser
//   (`window.print()`). On the iPad, the print sheet can save a PDF, as the
//   user chose.
// In both cases the print stylesheet (`print.css`) decides what prints: the
// title, then the rich document, with no app chrome.
//
// WHY a title element of its own: the title field is a text field, which
// prints as a box. This heading shows only on paper.

export interface PrintDocumentOptions {
  // The column of the document, which gets the print title first.
  column: HTMLElement
  // Runs before the print, for example to apply the text that waits in the
  // Markdown source.
  beforePrint: () => void
  title: () => string
  onNotice: (message: string) => void
}

export interface PrintDocument {
  // Shows the title of the open document on paper.
  setTitle(title: string): void
  run(): Promise<void>
}

export function createPrintDocument(options: PrintDocumentOptions): PrintDocument {
  const heading = document.createElement("h1")
  heading.className = "x-print-title"
  heading.setAttribute("aria-hidden", "true")
  options.column.prepend(heading)

  let running = false

  return {
    setTitle(title: string): void {
      heading.textContent = title
    },

    async run(): Promise<void> {
      if (running) return
      running = true
      try {
        options.beforePrint()
        const title = options.title()
        heading.textContent = title
        const bridge = getHostPrintBridge()
        if (!bridge) {
          window.print()
          return
        }
        const notice = pdfAnswerNotice(readHostPdfAnswer(await bridge.exportPdf(title)))
        if (notice !== null) options.onNotice(notice)
      } catch (error) {
        options.onNotice(`The PDF export failed. ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        running = false
      }
    },
  }
}
