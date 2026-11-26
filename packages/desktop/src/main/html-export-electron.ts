import path from "node:path"
import { describeError } from "@x-editor/hub"
import { app, dialog, type BrowserWindow } from "electron"
import { IPC_EXPORT_HTML } from "../shared/ipc-channels"
import { htmlFileName, htmlTargetPath, validateHtmlExportRequest, writeHtmlExport } from "./html-export"
import { handleTrusted } from "./trusted-ipc"

// Unit 37A: "Export HTML" of the desktop app. `./html-export.ts` holds the
// rules. The answer goes back to the page, which shows it.
export type HtmlExportAnswer =
  | { ok: true; fileName: string; folderName: string | null; files: number; bytes: number; milliseconds: number }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; message: string }

export function startHtmlExport(getWindow: () => BrowserWindow | null): void {
  handleTrusted(IPC_EXPORT_HTML, getWindow, "x-editor refused an HTML export request from a frame that is not the app page.", async (_event, value: unknown): Promise<HtmlExportAnswer> => {
    const window = getWindow()
    if (window === null || window.isDestroyed()) return { ok: false, canceled: false, message: "The window closed." }
    const checked = validateHtmlExportRequest(value)
    if (!checked.ok) return { ok: false, canceled: false, message: checked.message }
    // WHY `dialog.showSaveDialog` and not a destructured copy:
    // `scripts/verify-desktop.mjs` replaces the function for its run, so no
    // native dialog waits for a click.
    const choice = await dialog.showSaveDialog(window, {
      title: "Export HTML",
      defaultPath: path.join(app.getPath("documents"), htmlFileName(checked.request.title)),
      filters: [{ name: "HTML", extensions: ["html"] }],
    })
    if (choice.canceled || !choice.filePath) return { ok: false, canceled: true }
    const started = Date.now()
    try {
      const written = await writeHtmlExport(htmlTargetPath(choice.filePath), checked.request)
      return { ok: true, ...written, milliseconds: Date.now() - started }
    } catch (error) {
      console.error(`[desktop] the HTML export failed: ${describeError(error)}`)
      return { ok: false, canceled: false, message: `The HTML export failed. ${describeError(error)}` }
    }
  })
}
