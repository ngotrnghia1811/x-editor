// Unit 35B: the Opened section of the desktop app
// (`packages/desktop/src/main/opened-link/opened-electron.ts`). The shape must
// match `window.xEditorHostOpened` in `packages/desktop/src/preload/index.ts`.
// The page never gets the path of a file. It gets an id, a kind, a name, and a
// message. In a browser tab and in the iPad web app the bridge is
// `undefined`: no Opened section.

// "opened": a row of the Opened section. "linked": a synced document that
// keeps a two-way link to a file on this Mac.
export type OpenedKind = "opened" | "linked"

export interface OpenedListEntry {
  id: string
  kind: OpenedKind
  name: string
  // The reason that x-editor does not write the file, or null.
  message: string | null
}

export type OpenedEntryMessage = { ok: true; id: string; kind: OpenedKind; name: string; created: boolean } | { ok: false; name: string; message: string }

export type FetchResult = { ok: true; text: string } | { ok: false; message: string }

export type WriteResult = "written" | "same" | "skipped" | "waiting" | "gone" | "no-link" | "failed"

export type RevealAnswer = { ok: true } | { ok: false; message: string }

// One outside change of a file: the text of the file now and the base text of
// the three-way merge.
export interface OpenedChange {
  token: string
  kind: "edit"
  id: string
  entryKind: OpenedKind
  text: string
  base: string | null
}

// `text`: the document after the merge. `before`: the document before the
// merge. "later": the page cannot apply the change now.
export type OpenedOutcome = { outcome: "done"; text: string; before: string } | { outcome: "later" } | { outcome: "failed"; reason: string }

export interface HostOpenedBridge {
  list: () => Promise<unknown>
  onListChanged: (callback: () => void) => () => void
  fetch: (id: string) => Promise<unknown>
  noteExport: (id: string, text: string) => Promise<unknown>
  write: (id: string, text: string) => Promise<unknown>
  remove: (id: string) => Promise<unknown>
  convert: (openedId: string, documentId: string, text: string) => Promise<unknown>
  reveal: (id: string) => Promise<unknown>
  onChangesReady: (callback: () => void) => () => void
  takeChanges: () => Promise<unknown>
  changeDone: (token: string, outcome: OpenedOutcome) => Promise<unknown>
  onFlushRequest: (callback: () => void) => () => void
  flushDone: () => Promise<unknown>
  // Unit 34D: the folder of the backups of the original files (a folder of
  // x-editor in the user data), and Show in Finder for it.
  backupFolder: () => Promise<unknown>
  revealBackupFolder: () => Promise<unknown>
  // Unit 38J: the real path of an Opened file or of a linked file, for the
  // status line and its copy action. Optional so that a test double still works.
  path?: (id: string) => Promise<unknown>
}

declare global {
  interface Window {
    xEditorHostOpened?: HostOpenedBridge
  }
}

export function getHostOpenedBridge(): HostOpenedBridge | undefined {
  return window.xEditorHostOpened
}

function isString(value: unknown): value is string {
  return typeof value === "string"
}

function isKind(value: unknown): value is OpenedKind {
  return value === "opened" || value === "linked"
}

// WHY a check of each field: the page trusts no value that crosses the
// bridge, the same as the main process.
export function readOpenedList(value: unknown): OpenedListEntry[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown): OpenedListEntry[] => {
    if (typeof item !== "object" || item === null) return []
    const record = item as Record<string, unknown>
    const { id, kind, name, message } = record
    if (!isString(id) || !isKind(kind) || !isString(name)) return []
    if (message !== null && !isString(message)) return []
    return [{ id, kind, name, message }]
  })
}

export function readOpenedEntryMessage(value: unknown): OpenedEntryMessage | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (record["ok"] === false) {
    return isString(record["name"]) && isString(record["message"]) ? { ok: false, name: record["name"], message: record["message"] } : null
  }
  const { id, kind, name, created } = record
  if (record["ok"] !== true || !isString(id) || !isKind(kind) || !isString(name) || typeof created !== "boolean") return null
  return { ok: true, id, kind, name, created }
}

export function readFetchResult(value: unknown): FetchResult {
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    if (record["ok"] === true && isString(record["text"])) return { ok: true, text: record["text"] }
    if (record["ok"] === false && isString(record["message"])) return { ok: false, message: record["message"] }
  }
  return { ok: false, message: "x-editor cannot read the file." }
}

const WRITE_RESULTS: readonly string[] = ["written", "same", "skipped", "waiting", "gone", "no-link", "failed"]

export function readWriteResult(value: unknown): WriteResult {
  return isString(value) && WRITE_RESULTS.includes(value) ? (value as WriteResult) : "failed"
}

export function readRevealAnswer(value: unknown): RevealAnswer {
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    if (record["ok"] === true) return { ok: true }
    if (record["ok"] === false && isString(record["message"])) return { ok: false, message: record["message"] }
  }
  return { ok: false, message: "x-editor cannot show the file." }
}

// The answer of `backupFolder`: the path of the folder, or null.
export function readBackupFolder(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null
  const folder = (value as Record<string, unknown>)["path"]
  return isString(folder) && folder.length > 0 ? folder : null
}

function readChange(value: unknown): OpenedChange | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const { token, id, entryKind, text, base } = record
  if (record["kind"] !== "edit" || !isString(token) || !isString(id) || !isKind(entryKind) || !isString(text)) return null
  if (base !== null && !isString(base)) return null
  return { token, kind: "edit", id, entryKind, text, base }
}

// The answer of take: the changes that the page can read. A change of an
// unknown shape is left out, and its token ends by itself in the main
// process.
export function readOpenedChanges(value: unknown): OpenedChange[] {
  if (!Array.isArray(value)) return []
  return value.map(readChange).filter((change): change is OpenedChange => change !== null)
}
