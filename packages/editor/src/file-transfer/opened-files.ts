// Unit 28D, D3: the Markdown files that the desktop app opened from Finder
// or from the file manager, on this machine. Each opened file becomes a new
// synced document through the Markdown import path. This module decides
// whether a file that opens again gets the document of its first open.
//
// The rule: the same file path, the same content as at its first open, and
// the document still in the list: open that document, and make no copy. A
// file that changed since, or whose document was deleted, becomes a new
// document.
//
// What this machine keeps, in `localStorage` (`OPENED_FILES_STORAGE_KEY`):
// the key of each path (a hash that the main process makes, not the path),
// the hash of the content at the open, and the id of the document. Nothing
// of it goes into the synced index, so another machine never sees a path of
// this machine.
//
// No DOM code, so `tests/opened-files.test.ts` runs it under plain Node.

export const OPENED_FILES_STORAGE_KEY = "x-editor.opened-files"

// The most entries that the store keeps. The oldest entry goes first.
export const MAX_OPENED_FILES = 200

export interface OpenedFileEntry {
  id: string
  contentHash: string
  openedAt: number
}

export type OpenedFilesMap = Record<string, OpenedFileEntry>

export type OpenedFileDecision = { kind: "reuse"; id: string } | { kind: "new" }

const HEX_64 = /^[0-9a-f]{64}$/

function isEntry(value: unknown): value is OpenedFileEntry {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record["id"] === "string" && typeof record["contentHash"] === "string" && typeof record["openedAt"] === "number"
}

// The saved map. A missing, broken, or strange value gives an empty map.
export function parseOpenedFiles(raw: string | null): OpenedFilesMap {
  if (raw === null) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
    const map: OpenedFilesMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (HEX_64.test(key) && isEntry(value)) map[key] = value
    }
    return map
  } catch {
    return {}
  }
}

export function decideOpenedFile(map: OpenedFilesMap, file: { pathKey: string; contentHash: string }, hasDocument: (id: string) => boolean): OpenedFileDecision {
  const entry = map[file.pathKey]
  if (entry && entry.contentHash === file.contentHash && hasDocument(entry.id)) return { kind: "reuse", id: entry.id }
  return { kind: "new" }
}

// A new map with the entry of one file, at most `MAX_OPENED_FILES` entries.
export function rememberOpenedFile(map: OpenedFilesMap, file: { pathKey: string; contentHash: string }, id: string, now: number): OpenedFilesMap {
  const next: OpenedFilesMap = { ...map, [file.pathKey]: { id, contentHash: file.contentHash, openedAt: now } }
  const keys = Object.keys(next)
  if (keys.length <= MAX_OPENED_FILES) return next
  const oldestFirst = keys.sort((a, b) => (next[a]?.openedAt ?? 0) - (next[b]?.openedAt ?? 0))
  for (const key of oldestFirst.slice(0, keys.length - MAX_OPENED_FILES)) delete next[key]
  return next
}

// The notice of each result. The user chose the text of the first one.
export function openedFileNotice(name: string, decision: OpenedFileDecision): string {
  return decision.kind === "reuse"
    ? `Opened ${name} again. It shows the document that x-editor made from this file before. Changes stay in x-editor and do not change the file.`
    : `Opened ${name} as a new document. Changes stay in x-editor and do not change the file.`
}
