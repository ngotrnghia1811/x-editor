import { writeFile } from "node:fs/promises"
import path from "node:path"
import { describeError } from "@x-editor/hub"
import { app, dialog, type BrowserWindow } from "electron"
import { IPC_PRINT_EXPORT_PDF } from "../shared/ipc-channels"
import { countPdfPages, paperSizeForLocale, PDF_MARGIN_INCHES, pdfFileName } from "./pdf-export"
import { handleTrusted } from "./trusted-ipc"

// Unit 28D, D4: "Export as PDF" of the desktop app. `./pdf-export.ts` holds
// the rules. The answer goes back to the page, which shows it.
export type PdfExportAnswer =
  | { ok: true; fileName: string; bytes: number; pages: number; milliseconds: number; paper: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; message: string }

export function startPdfExport(getWindow: () => BrowserWindow | null): void {
  handleTrusted(IPC_PRINT_EXPORT_PDF, getWindow, "x-editor refused a PDF export request from a frame that is not the app page.", async (event, title: unknown): Promise<PdfExportAnswer> => {
    const window = getWindow()
    if (window === null || window.isDestroyed()) return { ok: false, canceled: false, message: "The window closed." }
    const fileName = pdfFileName(title)
    // WHY `dialog.showSaveDialog` and not a destructured copy:
    // `scripts/verify-desktop.mjs` replaces the function for its run, so no
    // native dialog waits for a click.
    const choice = await dialog.showSaveDialog(window, {
      title: "Export as PDF",
      defaultPath: path.join(app.getPath("documents"), fileName),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    })
    if (choice.canceled || !choice.filePath) return { ok: false, canceled: true }
    const target = choice.filePath.toLowerCase().endsWith(".pdf") ? choice.filePath : `${choice.filePath}.pdf`
    // The paper of the region of the system: Letter in the United States,
    // Canada, and a few more regions, A4 elsewhere.
    const paper = paperSizeForLocale(app.getSystemLocale() || app.getLocale())
    const started = Date.now()
    try {
      const data = await event.sender.printToPDF({
        pageSize: paper,
        printBackground: true,
        margins: { top: PDF_MARGIN_INCHES, bottom: PDF_MARGIN_INCHES, left: PDF_MARGIN_INCHES, right: PDF_MARGIN_INCHES },
        preferCSSPageSize: false,
        generateDocumentOutline: true,
      })
      await writeFile(target, data)
      return { ok: true, fileName: path.basename(target), bytes: data.byteLength, pages: countPdfPages(data), milliseconds: Date.now() - started, paper }
    } catch (error) {
      console.error(`[desktop] the PDF export failed: ${describeError(error)}`)
      return { ok: false, canceled: false, message: `The PDF export failed. ${describeError(error)}` }
    }
  })
}
