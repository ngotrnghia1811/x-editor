import { isChangeToken, readWriteText } from "../folder-link/folder-link-messages"
import type { OpenedOutcome } from "./opened-service"
import { isRecordId } from "./opened-store"

// Unit 35B: the checks of each value that the page sends to the Opened
// service. No `electron` here, so `tests/opened-messages.test.ts` runs them
// under plain Node. A value that fails a check gives null, and the handler
// refuses the call with no disk change. The caps are the caps of the folder
// link (`MAX_TEXT_BYTES`).

export { isChangeToken, isRecordId, readWriteText }

const MAX_REASON_LENGTH = 500

export interface OpenedWriteArgs {
  id: string
  text: string
}

export function readWriteArgs(id: unknown, text: unknown): OpenedWriteArgs | null {
  const readText = readWriteText(text)
  return isRecordId(id) && readText !== null ? { id, text: readText } : null
}

export interface OpenedConvertArgs {
  openedId: string
  documentId: string
  text: string
}

export function readConvertArgs(openedId: unknown, documentId: unknown, text: unknown): OpenedConvertArgs | null {
  const readText = readWriteText(text)
  if (!isRecordId(openedId) || !isRecordId(documentId) || openedId === documentId || readText === null) return null
  return { openedId, documentId, text: readText }
}

// The answer of the page to one change. A text over the cap or a missing
// `before` refuses the whole answer: the service needs `before` to know
// whether the document held an edit that the file did not hold.
export function readOutcome(value: unknown): OpenedOutcome | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  if (record["outcome"] === "later") return { outcome: "later" }
  if (record["outcome"] === "failed") {
    const reason = record["reason"]
    return typeof reason === "string" ? { outcome: "failed", reason: reason.slice(0, MAX_REASON_LENGTH) } : null
  }
  if (record["outcome"] !== "done") return null
  const text = readWriteText(record["text"])
  const before = readWriteText(record["before"])
  return text !== null && before !== null ? { outcome: "done", text, before } : null
}
