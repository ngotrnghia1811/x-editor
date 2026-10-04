// Unit 26B: the Drive addresses of the Files table, and the Markdown of a
// file in a document. Pure, so `tests/drive-links.test.ts` runs it under
// plain Node.
//
// The Markdown of a document keeps the Drive view address
// `https://drive.google.com/file/d/<id>/view`. WHY: the address works in
// any browser that is signed in to the Google account of the user, so an
// exported Markdown file keeps working links. Only the display of an image
// in the desktop app uses another address (`../editor/drive-file-display.ts`).

const DRIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/
const VIEW_URL_PATTERN = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{1,200})\/view(?:[?#].*)?$/

// The scheme of the inline Drive images of the desktop app. It must match
// `packages/desktop/src/main/drive-files/drive-file-scheme.ts`.
export const DRIVE_FILE_SCHEME = "x-editor-file"

export function isDriveId(value: unknown): value is string {
  return typeof value === "string" && DRIVE_ID_PATTERN.test(value)
}

export function driveViewUrl(id: string): string {
  return `https://drive.google.com/file/d/${id}/view`
}

export function driveFolderUrl(id: string): string {
  return `https://drive.google.com/drive/folders/${id}`
}

// The Drive id of a view address, or null for any other address.
export function driveIdFromViewUrl(url: string): string | null {
  return VIEW_URL_PATTERN.exec(url.trim())?.[1] ?? null
}

export function driveImageDisplayUrl(id: string): string {
  return `${DRIVE_FILE_SCHEME}://drive/${id}`
}

export function isImageMimeType(mimeType: string): boolean {
  return /^image\/(png|jpe?g|gif|webp|bmp|svg\+xml|avif)$/i.test(mimeType)
}

// The text of a link or an image in Markdown. WHY the escapes: a `[`, a
// `]`, or a `\` in a file name ends the link text early.
export function escapeLinkText(text: string): string {
  return text.replace(/([\\[\]])/g, "\\$1").replace(/[\r\n]+/g, " ")
}

export interface FileReference {
  name: string
  driveId: string
  mimeType: string
}

export type FileInsertion = { kind: "image"; src: string; alt: string } | { kind: "link"; markdown: string }

// What "Insert in the open document" adds: an inline image for an image
// file, a link (the file chip) for any other file. Both hold the Drive view
// address. WHY the image goes through the image command and not through
// Markdown text: Crepe reads `![name](url)` alone in a paragraph as an
// image block, which keeps a size ratio in place of the name.
export function fileInsertion(file: FileReference): FileInsertion {
  const url = driveViewUrl(file.driveId)
  if (isImageMimeType(file.mimeType)) return { kind: "image", src: url, alt: file.name.replace(/[\r\n]+/g, " ") }
  return { kind: "link", markdown: `[${escapeLinkText(file.name)}](${url})` }
}
