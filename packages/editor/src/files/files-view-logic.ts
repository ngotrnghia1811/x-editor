import type { FileRow } from "./files-index"

// Unit 26B: the text of the Files table. Pure, so
// `tests/files-view-logic.test.ts` runs it under plain Node.

// "0 bytes", "512 bytes", "1.5 KB", "12 MB", "1.2 GB". WHY 1024: the limit
// of 100 MB is 100 × 1024 × 1024 bytes, the way the file managers count.
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size"
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = value >= 10 ? Math.round(value).toString() : (Math.round(value * 10) / 10).toString()
  return `${text} ${units[unit]}`
}

const TYPE_LABELS: Array<[RegExp, string]> = [
  [/^image\//, "Image"],
  [/^video\//, "Video"],
  [/^audio\//, "Audio"],
  [/^text\/markdown$/, "Markdown"],
  [/^text\/csv$/, "CSV table"],
  [/^text\//, "Text"],
  [/^application\/pdf$/, "PDF"],
  [/^application\/(zip|x-zip-compressed|gzip|x-tar|x-7z-compressed)$/, "Archive"],
  [/spreadsheet|excel/, "Spreadsheet"],
  [/presentation|powerpoint/, "Presentation"],
  [/wordprocessing|msword|opendocument\.text/, "Document"],
  [/^application\/json$/, "JSON"],
]

// A short type for the Type column: a word for a known MIME type, else the
// extension of the name in capitals, else "File".
export function fileTypeLabel(mimeType: string, name: string): string {
  for (const [pattern, label] of TYPE_LABELS) if (pattern.test(mimeType)) return label
  const extension = /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]
  return extension ? extension.toUpperCase() : "File"
}

// "3 Oct 2026, 14:02" in the language of the page.
export function formatUploadDate(time: number, locale?: string): string {
  if (!time) return ""
  return new Date(time).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
}

export interface RowProgress {
  sent: number
  total: number
}

// Unit 26B-fix, F11: an uploading row of another machine with no progress
// for this long shows as stalled. WHY 15 minutes: the uploading machine
// writes the time of its progress at most once a minute
// (`UPLOAD_PROGRESS_WRITE_MS` of `./upload-queue.ts`), and one chunk of
// 4 MiB takes less than 15 minutes on any link faster than 5 KB/s. The
// margin also covers a clock difference of a few minutes between machines.
export const STALLED_UPLOAD_AGE_MS = 15 * 60 * 1000

export function isStalledUpload(row: FileRow, thisMachine: string | null, now: number): boolean {
  return row.state === "uploading" && row.machine !== thisMachine && row.updatedAt > 0 && now - row.updatedAt > STALLED_UPLOAD_AGE_MS
}

// The status text of a row that is not ready, or null for a ready row.
export function rowStatusText(row: FileRow, thisMachine: string | null, progress: RowProgress | null, waiting: boolean, now: number = Date.now()): string | null {
  if (row.state === "ready") return null
  if (row.state === "failed") return `Upload failed. ${row.error ?? ""}`.trim()
  const machine = row.machine || "another machine"
  if (isStalledUpload(row, thisMachine, now)) return `Stalled on ${machine}: no progress for more than ${STALLED_UPLOAD_AGE_MS / 60_000} minutes. That machine closed the app or lost its network. Remove the row, or wait.`
  if (row.machine !== thisMachine) return `Uploading on ${machine}`
  if (waiting) return "Waiting to upload"
  if (!progress || progress.total === 0) return "Uploading"
  return `Uploading, ${progressPercent(progress)}%`
}

export function progressPercent(progress: RowProgress): number {
  if (progress.total <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((progress.sent / progress.total) * 100)))
}

export interface DroppedFileInfo {
  name: string
  size: number
}

export interface UploadPlan<T extends DroppedFileInfo> {
  accepted: T[]
  // One sentence for each refused file.
  refused: string[]
}

// Splits the dropped files into the files that can upload and a message
// for each file over the limit. WHY before the upload: the user learns at
// once, and no byte goes to Drive.
export function planUploads<T extends DroppedFileInfo>(files: readonly T[], limitBytes: number): UploadPlan<T> {
  const accepted: T[] = []
  const refused: string[] = []
  for (const file of files) {
    if (file.size > limitBytes) refused.push(`"${file.name}" is larger than the limit of ${formatFileSize(limitBytes)} for each file, so the app did not upload it.`)
    else accepted.push(file)
  }
  return { accepted, refused }
}

// The actions of one row, in the order of the buttons.
export type RowAction = "copy-link" | "insert" | "open" | "download" | "remove" | "cancel"

export function rowActions(row: FileRow, thisMachine: string | null, uploadingHere: boolean): RowAction[] {
  if (row.state === "ready" && row.driveId) return ["copy-link", "insert", "open", "download", "remove"]
  if (row.state === "uploading" && uploadingHere && row.machine === thisMachine) return ["cancel"]
  // A failed row, or a row that another machine uploads: only the row can go.
  return ["remove"]
}
