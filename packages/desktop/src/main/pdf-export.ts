// Unit 28D, D4: the rules of "Export as PDF" in the desktop app. The page
// asks with the title of the open document, the main process shows a Save
// dialog with `<title>.pdf`, and writes the `printToPDF` output of the
// window. The print stylesheet of the page
// (`packages/editor/src/print/print.css`) decides what prints.
//
// No Electron import, so `tests/pdf-export.test.ts` runs under plain Node.

export type PaperSize = "A4" | "Letter"

// The regions that use Letter paper. Every other region uses A4.
// Source: the regions where the Unicode CLDR paper size is "US-Letter".
const LETTER_REGIONS = new Set(["US", "CA", "MX", "PR", "PH", "CL", "CO", "CR", "GT", "PA", "SV", "VE", "NI", "DO", "BZ"])

// The paper of a locale such as "en-US", "en_CA", or "de-DE". A locale with
// no region ("en") uses A4.
export function paperSizeForLocale(locale: string | null | undefined): PaperSize {
  const parts = String(locale ?? "").split(/[-_]/)
  for (const part of parts.slice(1)) {
    if (/^[A-Za-z]{2}$/.test(part)) return LETTER_REGIONS.has(part.toUpperCase()) ? "Letter" : "A4"
  }
  return "A4"
}

// 2 cm in inches, the unit of the `margins` of `printToPDF`.
export const PDF_MARGIN_INCHES = 2 / 2.54

const MAX_NAME_LENGTH = 120

// The file name of the Save dialog: the title, with each character that a
// file name cannot hold on macOS, Linux, or Windows replaced by a space.
// WHY the main process checks the title again: the title comes from the
// page, and the main process trusts no value of the page.
export function pdfFileName(title: unknown): string {
  const raw = typeof title === "string" ? title : ""
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ")
    // A word of dots only, for example the ".." of a path.
    .replace(/(^|\s)\.+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, MAX_NAME_LENGTH)
    .trim()
  return `${cleaned.length > 0 ? cleaned : "Untitled"}.pdf`
}

// The number of pages of a PDF that Chromium wrote: the count of the page
// objects. WHY a count of `/Type /Page`: Chromium (Skia) writes one object
// for each page, and the page tree object has the type `/Pages`.
export function countPdfPages(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString("latin1")
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length
}
