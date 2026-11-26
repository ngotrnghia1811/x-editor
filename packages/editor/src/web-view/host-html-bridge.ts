// Unit 37A: "Export HTML" of the desktop app
// (`packages/desktop/src/main/html-export-electron.ts`). The shape must match
// `window.xEditorHostHtml` in `packages/desktop/src/preload/index.ts`. In a
// browser tab and in the iPad web app the bridge is `undefined`, and the
// command downloads one page with its pictures inside.

export interface HostHtmlFile {
  name: string
  bytes: ArrayBuffer
}

export interface HostHtmlRequest {
  title: string
  html: string
  files: HostHtmlFile[]
}

export type HostHtmlAnswer =
  | { ok: true; fileName: string; folderName: string | null; files: number; bytes: number; milliseconds: number }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; message: string }

export interface HostHtmlBridge {
  exportHtml: (request: HostHtmlRequest) => Promise<unknown>
}

declare global {
  interface Window {
    xEditorHostHtml?: HostHtmlBridge
  }
}

export function getHostHtmlBridge(): HostHtmlBridge | undefined {
  return typeof window === "undefined" ? undefined : window.xEditorHostHtml
}

// The answer of the main process, checked field by field.
export function readHostHtmlAnswer(value: unknown): HostHtmlAnswer {
  const record = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>
  if (record["ok"] === true && typeof record["fileName"] === "string") {
    const number = (key: string): number => (typeof record[key] === "number" ? (record[key] as number) : 0)
    const folder = typeof record["folderName"] === "string" ? record["folderName"] : null
    return { ok: true, fileName: record["fileName"], folderName: folder, files: number("files"), bytes: number("bytes"), milliseconds: number("milliseconds") }
  }
  if (record["ok"] === false && record["canceled"] === true) return { ok: false, canceled: true }
  return { ok: false, canceled: false, message: typeof record["message"] === "string" ? record["message"] : "The HTML export failed for an unknown reason." }
}

// The notice after an export. A canceled export has none.
export function htmlAnswerNotice(answer: HostHtmlAnswer): string | null {
  if (answer.ok) {
    const where = answer.folderName === null ? "" : ` with ${answer.files} ${answer.files === 1 ? "picture" : "pictures"} in ${answer.folderName}`
    return `Saved ${answer.fileName}${where}.`
  }
  if (answer.canceled) return null
  return answer.message
}
