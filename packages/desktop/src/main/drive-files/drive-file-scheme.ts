import { isDriveId } from "./drive-rest"

// Unit 26B: the custom scheme that shows a Drive image inside a document.
// Deliberately independent of `electron`.
//
// The Markdown keeps the Drive view address
// (`https://drive.google.com/file/d/<id>/view`), so an export gives a link
// that works anywhere. Only the display changes: the editor gives the
// image element the address `x-editor-file://drive/<id>`
// (`packages/editor/src/editor/drive-file-display.ts`), and the main
// process answers it with the bytes from the disk cache or from Drive.
// WHY the main process: the token stays there, and the
// Content-Security-Policy of the window allows no Drive address (it lists
// `https:` for other pictures since unit 37D, but a Drive image needs the token).

export const DRIVE_FILE_SCHEME = "x-editor-file"
const HOST = "drive"

export function driveFileSchemeUrl(id: string): string {
  return `${DRIVE_FILE_SCHEME}://${HOST}/${id}`
}

// The Drive id of a scheme address, or null for any other address.
export function driveIdFromSchemeUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${DRIVE_FILE_SCHEME}:` || parsed.hostname !== HOST) return null
  const id = parsed.pathname.replace(/^\/+/, "")
  return isDriveId(id) ? id : null
}

// Unit 26B-fix, F9: the headers of each answer of the scheme. WHY the
// policy: Drive keeps any file, and an SVG can hold a script. An image
// element never runs that script, but a page that opens the address as a
// document can. `default-src 'none'; sandbox` stops every script and
// every load of such a document, and `nosniff` keeps the browser on the
// type that the answer names.
export const SCHEME_CONTENT_SECURITY_POLICY = "default-src 'none'; sandbox"

export function schemeResponseHeaders(mimeType: string): Record<string, string> {
  return {
    "content-type": mimeType,
    "cache-control": "no-store",
    "content-security-policy": SCHEME_CONTENT_SECURITY_POLICY,
    "x-content-type-options": "nosniff",
  }
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

// A small grey picture with one short line of text, in place of an image
// that did not load. WHY a picture and not an error status: Crepe shows a
// broken image with no reason, and this text names the reason.
export function placeholderSvg(text: string): string {
  const width = Math.max(240, Math.min(640, text.length * 7 + 32))
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="48" viewBox="0 0 ${width} 48">`,
    `<rect x="0.5" y="0.5" width="${width - 1}" height="47" rx="6" fill="#f2f2f2" stroke="#8a8a8a"/>`,
    `<text x="16" y="29" font-family="-apple-system, Segoe UI, Helvetica, Arial, sans-serif" font-size="13" fill="#333333">${escapeXml(text)}</text>`,
    "</svg>",
  ].join("")
}
