import type { FolderLayout, LayoutDocument, LayoutGroup } from "./folder-plan"

// Unit 34C-1: the checks of each value that the page sends to the folder
// link. No `electron` here, so `tests/folder-link-messages.test.ts` runs them
// under plain Node. A value that fails a check gives null, and the handler
// refuses the call with no disk change.

// WHY these caps: the page of x-editor sends a layout of a few hundred
// documents and texts of a few hundred KB. A value far over the caps comes
// from a bug, and must not fill the memory of the main process.
export const MAX_LAYOUT_DOCUMENTS = 20_000
export const MAX_LAYOUT_GROUPS = 2_000
export const MAX_TITLE_LENGTH = 2_000
export const MAX_TEXT_BYTES = 16 * 1024 * 1024
export const MAX_TRASH_IDS = 20_000

// The id rule of a room (`packages/editor/src/collab/room.ts`), without the
// reserved names that start with "__".
export function isDocumentId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}

function readDocument(value: unknown): LayoutDocument | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const { id, title, groupId, createdAt } = record
  if (!isDocumentId(id) || typeof title !== "string" || title.length > MAX_TITLE_LENGTH) return null
  if (groupId !== null && !isDocumentId(groupId)) return null
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return null
  return { id, title, groupId, createdAt }
}

function readGroup(value: unknown): LayoutGroup | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const { id, name, order } = record
  if (!isDocumentId(id) || typeof name !== "string" || name.length > MAX_TITLE_LENGTH) return null
  if (typeof order !== "number" || !Number.isFinite(order)) return null
  return { id, name, order }
}

export function readLayout(value: unknown): FolderLayout | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const documents = record["documents"]
  const groups = record["groups"]
  if (!Array.isArray(documents) || !Array.isArray(groups)) return null
  if (documents.length > MAX_LAYOUT_DOCUMENTS || groups.length > MAX_LAYOUT_GROUPS) return null
  const readDocuments = documents.map(readDocument)
  const readGroups = groups.map(readGroup)
  if (readDocuments.some((item) => item === null) || readGroups.some((item) => item === null)) return null
  return { documents: readDocuments as LayoutDocument[], groups: readGroups as LayoutGroup[] }
}

export function readWriteText(value: unknown): string | null {
  if (typeof value !== "string") return null
  // WHY the length first: a string of more than MAX_TEXT_BYTES characters is
  // over the cap in any encoding, so the byte count runs only below it.
  if (value.length > MAX_TEXT_BYTES || Buffer.byteLength(value, "utf8") > MAX_TEXT_BYTES) return null
  return value
}

export function readIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_TRASH_IDS) return null
  return value.every(isDocumentId) ? [...value] : null
}

// Unit 34C-2: the token of a change, as `randomUUID` makes it.
export function isChangeToken(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
}

const MAX_REASON_LENGTH = 500

export type ChangeDoneMessage = { outcome: "done"; id?: string; text?: string } | { outcome: "later" } | { outcome: "failed"; reason: string }

// The answer of the page to one change. A text over the cap or a bad id
// refuses the whole answer.
export function readChangeDone(value: unknown): ChangeDoneMessage | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (record["outcome"] === "later") return { outcome: "later" }
  if (record["outcome"] === "failed") {
    const reason = record["reason"]
    if (typeof reason !== "string") return null
    return { outcome: "failed", reason: reason.slice(0, MAX_REASON_LENGTH) }
  }
  if (record["outcome"] !== "done") return null
  const result: { outcome: "done"; id?: string; text?: string } = { outcome: "done" }
  if (record["id"] !== undefined) {
    if (!isDocumentId(record["id"])) return null
    result.id = record["id"]
  }
  if (record["text"] !== undefined) {
    const text = readWriteText(record["text"])
    if (text === null) return null
    result.text = text
  }
  return result
}

export type RevealTarget = { kind: "document" | "group"; id: string } | { kind: "root" }

export function readRevealTarget(value: unknown): RevealTarget | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (record["kind"] === "root") return { kind: "root" }
  if ((record["kind"] === "document" || record["kind"] === "group") && isDocumentId(record["id"])) return { kind: record["kind"], id: record["id"] }
  return null
}
