// Unit 28D, D4: "Export as PDF" of the desktop app
// (`packages/desktop/src/main/print-electron.ts`). The shape must match
// `window.xEditorHostPrint` in `packages/desktop/src/preload/index.ts`. In a
// browser tab and in the iPad web app the bridge is `undefined`, and the
// command opens the print sheet of the browser.

export type HostPdfAnswer =
  | { ok: true; fileName: string; bytes: number; pages: number; milliseconds: number; paper: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; message: string }

export interface HostPrintBridge {
  exportPdf: (title: string) => Promise<unknown>
  // The File menu item "Export as PDF…". Returns the unsubscribe function.
  onMenuExportPdf: (callback: () => void) => () => void
}

declare global {
  interface Window {
    xEditorHostPrint?: HostPrintBridge
  }
}

export function getHostPrintBridge(): HostPrintBridge | undefined {
  return window.xEditorHostPrint
}

// The answer of the main process, checked field by field.
export function readHostPdfAnswer(value: unknown): HostPdfAnswer {
  const record = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>
  if (record["ok"] === true && typeof record["fileName"] === "string") {
    const number = (key: string): number => (typeof record[key] === "number" ? (record[key] as number) : 0)
    return { ok: true, fileName: record["fileName"], bytes: number("bytes"), pages: number("pages"), milliseconds: number("milliseconds"), paper: typeof record["paper"] === "string" ? record["paper"] : "" }
  }
  if (record["ok"] === false && record["canceled"] === true) return { ok: false, canceled: true }
  return { ok: false, canceled: false, message: typeof record["message"] === "string" ? record["message"] : "The PDF export failed for an unknown reason." }
}

// The notice after an export.
export function pdfAnswerNotice(answer: HostPdfAnswer): string | null {
  if (answer.ok) return `Saved ${answer.fileName} (${answer.pages} ${answer.pages === 1 ? "page" : "pages"}, ${answer.paper}).`
  if (answer.canceled) return null
  return answer.message
}
