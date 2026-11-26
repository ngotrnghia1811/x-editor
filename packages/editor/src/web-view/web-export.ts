// Unit 37A: the pure rules of Export HTML.
//
// The page of the export is one HTML file with its style inside. A picture
// of the document goes one of two ways:
// - "files" (the desktop app): the bytes go to a folder next to the file,
//   and the `src` of the picture is a relative path into that folder.
// - "inline" (a browser or an iPad, which can save one file only): the
//   bytes become a base64 `data:` address inside the page.
// A picture that x-editor cannot read keeps its path, and the notice lists it.
import colorsCss from "../markdown/colors.css?raw"
import pageCss from "./web-page.css?raw"
import { buildExportFilename } from "../file-transfer/filename"
import { escapeHtml, serializeNodes, type WebElement, type WebNode } from "./web-tree"

// The folder part of the `src` of a picture before the save dialog. The
// desktop main process swaps it for the real folder name, for example
// `post%20files`. WHY a token: the folder name comes from the file name that
// the user picks in the dialog, after the page is built.
export const EXPORT_FILES_TOKEN = "x-editor-export-files"

export const MAX_FILE_PICTURE_BYTES = 25 * 1024 * 1024
export const MAX_FILE_TOTAL_BYTES = 100 * 1024 * 1024
export const MAX_INLINE_PICTURE_BYTES = 10 * 1024 * 1024
export const MAX_INLINE_TOTAL_BYTES = 50 * 1024 * 1024
export const MAX_EXPORT_FILES = 200

export type ExportMode = "files" | "inline"

export interface ExportPicture {
  bytes: Uint8Array
  // The media type that the app or the hub gave, for example image/png.
  type: string
}

export interface ExportFile {
  name: string
  bytes: Uint8Array
}

export interface ExportPlan {
  html: string
  files: ExportFile[]
  // The pictures that the page could not include, each with its reason.
  missing: string[]
}

const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"])

// The name of the downloaded page in a browser: the slug of the title, as
// Export Markdown does, with `.html`.
export function exportHtmlFileName(title: string): string {
  return buildExportFilename(title).replace(/\.md$/, ".html")
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

const UNSAFE_NAME_CHARACTERS = /[\u0000-\u001f\u007f/\\:*?"<>|]+/g

// The file name of a picture in the folder next to the page. The folder is
// flat, so two pictures with the same name get " 2", " 3" and so on before
// the extension. `used` holds the names that are taken, in lower case.
export function exportPictureName(src: string, used: Set<string>): string {
  const last = src.split("/").filter((part) => part !== "").pop() ?? "picture"
  let name = decodeSegment(last).replace(UNSAFE_NAME_CHARACTERS, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim()
  if (name === "") name = "picture"
  if (name.length > 120) {
    const dot = name.lastIndexOf(".")
    const extension = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : ""
    name = name.slice(0, 120 - extension.length) + extension
  }
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ""
  let candidate = name
  for (let count = 2; used.has(candidate.toLowerCase()); count += 1) candidate = `${stem} ${count}${extension}`
  used.add(candidate.toLowerCase())
  return candidate
}

export function pictureDataUri(picture: ExportPicture): string | null {
  const type = picture.type.toLowerCase()
  if (!INLINE_TYPES.has(type)) return null
  let binary = ""
  const chunk = 0x8000
  for (let index = 0; index < picture.bytes.length; index += chunk) {
    binary += String.fromCharCode(...picture.bytes.subarray(index, index + chunk))
  }
  return `data:${type};base64,${btoa(binary)}`
}

// A copy of `nodes` where each picture in `addresses` has its new `src`.
export function rewritePictures(nodes: readonly WebNode[], addresses: ReadonlyMap<string, string>): WebNode[] {
  return nodes.map((node) => {
    if (typeof node === "string") return node
    const attrs = { ...(node.attrs ?? {}) }
    if (node.tag === "img" && attrs.src !== undefined) {
      const next = addresses.get(attrs.src)
      if (next !== undefined) attrs.src = next
    }
    const copy: WebElement = { tag: node.tag, attrs, children: rewritePictures(node.children ?? [], addresses) }
    // WHY: the flag opens the KaTeX allowlist for the sub tree. A copy with no
    // flag would lose every formula in `serializeNodes`.
    if (node.katex === true) copy.katex = true
    return copy
  })
}

// True when a formula wrapper is anywhere in `nodes`. The export adds the
// KaTeX style only for such a page.
export function treeHasMath(nodes: readonly WebNode[]): boolean {
  return nodes.some((node) => typeof node !== "string" && (node.katex === true || treeHasMath(node.children ?? [])))
}

export function filesFolderAddress(name: string): string {
  return `${EXPORT_FILES_TOKEN}/${encodeURIComponent(name)}`
}

export interface PlanExportInput {
  title: string
  nodes: readonly WebNode[]
  // The bytes of each local picture path of the page, or null when x-editor
  // could not read the picture.
  pictures: ReadonlyMap<string, ExportPicture | null>
  mode: ExportMode
  // The KaTeX CSS with its fonts as `data:` addresses (`web-math-assets.ts`).
  // The page carries it only when the nodes hold a formula, so a page with
  // no formula stays small. The caller loads it only for such a page.
  mathCss?: string
}

// The page, the files and the missing list of one export.
export function planExport(input: PlanExportInput): ExportPlan {
  const perPicture = input.mode === "files" ? MAX_FILE_PICTURE_BYTES : MAX_INLINE_PICTURE_BYTES
  const total = input.mode === "files" ? MAX_FILE_TOTAL_BYTES : MAX_INLINE_TOTAL_BYTES
  const addresses = new Map<string, string>()
  const files: ExportFile[] = []
  const missing: string[] = []
  const used = new Set<string>()
  let sum = 0
  for (const [src, picture] of input.pictures) {
    if (picture === null) {
      missing.push(src)
      continue
    }
    if (picture.bytes.length > perPicture) {
      missing.push(`${src} (too large)`)
      continue
    }
    if (sum + picture.bytes.length > total || (input.mode === "files" && files.length >= MAX_EXPORT_FILES)) {
      missing.push(`${src} (page too large)`)
      continue
    }
    if (input.mode === "inline") {
      const uri = pictureDataUri(picture)
      if (uri === null) {
        missing.push(`${src} (type not allowed)`)
        continue
      }
      addresses.set(src, uri)
    } else {
      const name = exportPictureName(src, used)
      files.push({ name, bytes: picture.bytes })
      addresses.set(src, filesFolderAddress(name))
    }
    sum += picture.bytes.length
  }
  const extraCss = input.mathCss !== undefined && treeHasMath(input.nodes) ? input.mathCss : undefined
  const html = buildExportHtml({ title: input.title, nodes: rewritePictures(input.nodes, addresses), extraCss })
  return { html, files, missing }
}

const MISSING_LIST_LIMIT = 5

// The short message after an export that left pictures out. Empty when the
// list is empty.
export function missingNotice(missing: readonly string[]): string {
  if (missing.length === 0) return ""
  const shown = missing.slice(0, MISSING_LIST_LIMIT).join(", ")
  const rest = missing.length > MISSING_LIST_LIMIT ? ` and ${missing.length - MISSING_LIST_LIMIT} more` : ""
  const noun = missing.length === 1 ? "picture" : "pictures"
  const paths = missing.length === 1 ? "its path" : "their paths"
  return `Export HTML: ${missing.length} ${noun} not included: ${shown}${rest}. The page keeps ${paths}.`
}

// The values of the theme variables for the page of the export: the default
// theme, light, and the same colours under a dark system setting.
const EXPORT_ROOT_CSS = `:root {
  --x-font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  --x-font-family-code: "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
  --x-font-size: 16px;
  --x-text-color: #1a1a1a;
  --x-bg-color: #ffffff;
  --x-accent-color: #1e6fd9;
  --x-border-color: #d0d0d0;
  --x-surface-color: #f6f6f6;
  --x-chrome-muted-color: #666666;
  --x-danger-color: #b3261e;
  --x-color-tint: 0.18;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --x-text-color: #e6e6e6;
    --x-bg-color: #1b1b1b;
    --x-accent-color: #6aa9ff;
    --x-border-color: #3a3a3a;
    --x-surface-color: #262626;
    --x-chrome-muted-color: #a0a0a0;
    --x-danger-color: #f2b8b5;
    --x-color-tint: 0.24;
  }
}
html { background: var(--x-bg-color); }
body { margin: 0; background: var(--x-bg-color); }
`

export function exportCss(): string {
  return `${EXPORT_ROOT_CSS}${colorsCss}\n${pageCss}`
}

export interface ExportHtmlInput {
  title: string
  nodes: readonly WebNode[]
  // Style text that follows `exportCss()` in the same `<style>` element.
  extraCss?: string
}

// One HTML page with the style inside. The nodes pass the allowlist again
// in `serializeNodes`.
export function buildExportHtml(input: ExportHtmlInput): string {
  const title = input.title.trim() === "" ? "Untitled" : input.title.trim()
  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="x-editor">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>\n${exportCss()}${input.extraCss === undefined ? "" : `${input.extraCss}\n`}</style>`,
    "</head>",
    "<body>",
    `<article class="x-web-page">${serializeNodes(input.nodes)}</article>`,
    "</body>",
    "</html>",
    "",
  ].join("\n")
}
