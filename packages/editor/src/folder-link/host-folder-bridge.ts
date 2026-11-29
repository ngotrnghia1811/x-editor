// Unit 34C-1: the linked folder of the desktop app
// (`packages/desktop/src/main/folder-link/folder-link-electron.ts`). The shape
// must match `window.xEditorHostFolder` in
// `packages/desktop/src/preload/index.ts`. In a browser tab and in the iPad
// web app the bridge is `undefined`: no folder, no Settings > Folder, and no
// Show in Finder.

export interface FolderLayoutDocument {
  id: string
  title: string
  groupId: string | null
  createdAt: number
}

export interface FolderLayoutGroup {
  id: string
  name: string
  order: number
}

export interface FolderLayout {
  documents: FolderLayoutDocument[]
  groups: FolderLayoutGroup[]
}

export interface SkippedFile {
  path: string
  reason: string
}

export type FolderState = "linked" | "missing" | "none"

export interface FolderStatus {
  root: string | null
  state: FolderState
  error: string | null
  skipped: SkippedFile[]
  files: number
  platform: string
}

export type RevealTarget = { kind: "document" | "group"; id: string } | { kind: "root" }

export type RevealAnswer = { ok: true } | { ok: false; message: string }

export interface HostFolderBridge {
  getStatus: () => Promise<unknown>
  onStatus: (callback: (status: unknown) => void) => () => void
  setLayout: (layout: FolderLayout) => Promise<unknown>
  write: (id: string, text: string) => Promise<unknown>
  trash: (ids: string[]) => Promise<unknown>
  choose: () => Promise<unknown>
  reveal: (target: RevealTarget) => Promise<unknown>
  onFlushRequest: (callback: () => void) => () => void
  flushDone: () => Promise<unknown>
  // Unit 34C-2: the changes of the folder that flow back into x-editor.
  onChangesReady: (callback: () => void) => () => void
  takeChanges: () => Promise<unknown>
  changeDone: (token: string, outcome: ChangeOutcome) => Promise<unknown>
  // Unit 38J: the absolute path of the .md file of a document, for the status
  // line. Optional so that a test double or an older desktop build still works.
  documentPath?: (id: string) => Promise<unknown>
}

// Unit 34C-2: one change of the folder. The shape must match `FolderChange`
// in `packages/desktop/src/main/folder-link/folder-link-service.ts`.
export type FolderChange =
  | { token: string; kind: "group-new"; name: string }
  | { token: string; kind: "group-rename"; id: string; name: string }
  | { token: string; kind: "group-delete"; id: string }
  | { token: string; kind: "rename"; id: string; title: string | null; moved: boolean; groupId: string | null }
  | { token: string; kind: "edit"; id: string; text: string; base: string | null }
  | { token: string; kind: "delete"; id: string }
  | { token: string; kind: "add"; title: string; groupId: string | null; text: string }

// "later": the page cannot apply the change now. The next scan gives it
// again.
export type ChangeOutcome = { outcome: "done"; id?: string; text?: string } | { outcome: "later" } | { outcome: "failed"; reason: string }

function isString(value: unknown): value is string {
  return typeof value === "string"
}

function readChange(value: unknown): FolderChange | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const token = record["token"]
  const id = record["id"]
  if (!isString(token)) return null
  const groupId = record["groupId"] === null || isString(record["groupId"]) ? record["groupId"] : undefined
  switch (record["kind"]) {
    case "group-new":
      return isString(record["name"]) ? { token, kind: "group-new", name: record["name"] } : null
    case "group-rename":
      return isString(id) && isString(record["name"]) ? { token, kind: "group-rename", id, name: record["name"] } : null
    case "group-delete":
      return isString(id) ? { token, kind: "group-delete", id } : null
    case "rename": {
      const title = record["title"]
      if (!isString(id) || (title !== null && !isString(title)) || typeof record["moved"] !== "boolean" || groupId === undefined) return null
      return { token, kind: "rename", id, title, moved: record["moved"], groupId }
    }
    case "edit": {
      const base = record["base"]
      if (!isString(id) || !isString(record["text"]) || (base !== null && !isString(base))) return null
      return { token, kind: "edit", id, text: record["text"], base }
    }
    case "delete":
      return isString(id) ? { token, kind: "delete", id } : null
    case "add":
      if (!isString(record["title"]) || !isString(record["text"]) || groupId === undefined) return null
      return { token, kind: "add", title: record["title"], groupId, text: record["text"] }
    default:
      return null
  }
}

// The answer of take: the changes that the page can read. A change of an
// unknown shape is left out, and its token ends by itself in the main
// process.
export function readFolderChanges(value: unknown): FolderChange[] {
  if (!Array.isArray(value)) return []
  return value.map(readChange).filter((change): change is FolderChange => change !== null)
}

declare global {
  interface Window {
    xEditorHostFolder?: HostFolderBridge
  }
}

export function getHostFolderBridge(): HostFolderBridge | undefined {
  return window.xEditorHostFolder
}

const STATES: readonly string[] = ["linked", "missing", "none"]

function readSkipped(value: unknown): SkippedFile[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return []
    const record = item as Record<string, unknown>
    return typeof record["path"] === "string" && typeof record["reason"] === "string" ? [{ path: record["path"], reason: record["reason"] }] : []
  })
}

// The status of the main process, checked field by field. Null for a value
// that is not a status.
export function readFolderStatus(value: unknown): FolderStatus | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const state = record["state"]
  if (typeof state !== "string" || !STATES.includes(state)) return null
  return {
    root: typeof record["root"] === "string" ? record["root"] : null,
    state: state as FolderState,
    error: typeof record["error"] === "string" ? record["error"] : null,
    skipped: readSkipped(record["skipped"]),
    files: typeof record["files"] === "number" ? record["files"] : 0,
    platform: typeof record["platform"] === "string" ? record["platform"] : "",
  }
}

export function readRevealAnswer(value: unknown): RevealAnswer {
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    if (record["ok"] === true) return { ok: true }
    if (typeof record["message"] === "string") return { ok: false, message: record["message"] }
  }
  return { ok: false, message: "The folder did not answer." }
}

// The answer of Change...: `changed` is false when the user closed the
// picker with no folder.
export function readChooseAnswer(value: unknown): { changed: boolean; status: FolderStatus | null } {
  if (typeof value !== "object" || value === null) return { changed: false, status: null }
  const record = value as Record<string, unknown>
  return { changed: record["changed"] === true, status: readFolderStatus(record["status"]) }
}
