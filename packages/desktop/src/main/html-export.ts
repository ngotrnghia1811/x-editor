// Unit 37A: the rules of "Export HTML" in the desktop app. The page sends
// the title, one self-contained HTML text, and the bytes of each picture of
// the post. The main process shows a Save dialog, writes `<name>.html`, and
// puts the pictures in the folder `<name> files` next to it. The page keeps
// the text of the post in the .md file. This export only writes new files.
//
// No Electron import, so `tests/html-export.test.ts` runs under plain Node.
import { randomBytes } from "node:crypto"
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { isImageFileName } from "@x-editor/hub"

// The folder part of each picture `src` in the page text. The page
// (`packages/editor/src/web-view/web-export.ts`, `EXPORT_FILES_TOKEN`) writes
// `src="x-editor-export-files/<name>"`, because it does not know the name of
// the folder before the Save dialog. `tests/html-export.test.ts` holds the
// same text as the editor test, so a change on one side fails a test.
export const EXPORT_FILES_TOKEN = "x-editor-export-files"

export const MAX_HTML_BYTES = 8 * 1024 * 1024
export const MAX_PICTURE_BYTES = 25 * 1024 * 1024
export const MAX_PICTURE_TOTAL_BYTES = 100 * 1024 * 1024
export const MAX_PICTURE_FILES = 200
const MAX_NAME_LENGTH = 120
const MAX_FREE_NAME_TRIES = 1000

// The file name of the Save dialog: the title, with each character that a
// file name cannot hold on macOS, Linux, or Windows replaced by a space.
// WHY the main process cleans the title again: the title comes from the
// page, and the main process trusts no value of the page.
export function htmlFileName(title: unknown): string {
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
  return `${cleaned.length > 0 ? cleaned : "Untitled"}.html`
}

// The path that the Save dialog gave, with `.html` when it has no `.html` or
// `.htm` ending.
export function htmlTargetPath(chosen: string): string {
  return /\.html?$/i.test(chosen) ? chosen : `${chosen}.html`
}

// The folder for the pictures of `<name>.html`: `<name> files`, next to the
// page. WHY a folder with a space: Safari and Chrome use this form when they
// save a page, so a user who sees the folder knows what it is.
export function filesFolderName(htmlPath: string): string {
  const base = path.basename(htmlPath).replace(/\.html?$/i, "")
  return `${base === "" ? "Untitled" : base} files`
}

export interface HtmlExportFile {
  name: string
  bytes: Buffer
}

export interface HtmlExportRequest {
  title: string
  html: string
  files: HtmlExportFile[]
}

export type HtmlExportCheck = { ok: true; request: HtmlExportRequest } | { ok: false; message: string }

// A picture file name inside the folder: no separator, no leading dot, at
// most 120 characters, and the extension of a picture that x-editor keeps.
export function isSafePictureName(name: unknown): name is string {
  if (typeof name !== "string" || name.length === 0 || name.length > MAX_NAME_LENGTH) return false
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f/\\:*?"<>|]/.test(name)) return false
  if (name.startsWith(".") || name !== name.trim()) return false
  return isImageFileName(name)
}

function toBuffer(value: unknown): Buffer | null {
  if (value instanceof ArrayBuffer) return Buffer.from(value)
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  return null
}

// The request of the page, checked field by field. The caps keep a wrong
// page from filling the disk.
export function validateHtmlExportRequest(value: unknown): HtmlExportCheck {
  const record = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>
  const html = record["html"]
  if (typeof html !== "string" || html === "") return { ok: false, message: "The HTML export got no page." }
  if (Buffer.byteLength(html, "utf-8") > MAX_HTML_BYTES) return { ok: false, message: "The page is larger than 8 MiB, so x-editor did not export it." }
  const list = record["files"]
  if (!Array.isArray(list)) return { ok: false, message: "The HTML export got no list of pictures." }
  if (list.length > MAX_PICTURE_FILES) return { ok: false, message: `The page has more than ${MAX_PICTURE_FILES} pictures, so x-editor did not export it.` }
  const files: HtmlExportFile[] = []
  const names = new Set<string>()
  let total = 0
  for (const entry of list) {
    const item = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>
    const name = item["name"]
    const bytes = toBuffer(item["bytes"])
    if (!isSafePictureName(name) || bytes === null) return { ok: false, message: "The HTML export got a picture with a name or bytes that x-editor does not accept." }
    if (names.has(name.toLowerCase())) return { ok: false, message: `The HTML export got two pictures named ${name}.` }
    if (bytes.length > MAX_PICTURE_BYTES) return { ok: false, message: `The picture ${name} is larger than 25 MB, so x-editor did not export the page.` }
    total += bytes.length
    if (total > MAX_PICTURE_TOTAL_BYTES) return { ok: false, message: "The pictures of the page are larger than 100 MB, so x-editor did not export it." }
    names.add(name.toLowerCase())
    files.push({ name, bytes })
  }
  const title = typeof record["title"] === "string" ? record["title"] : ""
  return { ok: true, request: { title, html, files } }
}

// The page text with each picture address `x-editor-export-files/<name>`
// replaced by `<folder>/<final name>`. Only a whole `src="..."` value
// matches. The text of the post cannot hold `src="` with a bare quote,
// because the page escapes each quote of the text.
export function rewriteFileAddresses(html: string, folder: string, finalNames: ReadonlyMap<string, string>): string {
  let out = html
  for (const [requested, final] of finalNames) {
    const from = `src="${EXPORT_FILES_TOKEN}/${encodeURIComponent(requested)}"`
    const to = `src="${encodeURIComponent(folder)}/${encodeURIComponent(final)}"`
    out = out.split(from).join(to)
  }
  return out
}

async function exists(file: string): Promise<"none" | "file" | "other"> {
  try {
    const facts = await lstat(file)
    return facts.isFile() ? "file" : "other"
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "none"
    throw error
  }
}

// A file that appears at its name all at once: the bytes go to a temp file
// in the same folder, and a rename puts it in place.
async function writeThenRename(target: string, bytes: Buffer | string): Promise<void> {
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${randomBytes(6).toString("hex")}.tmp`)
  try {
    await writeFile(temp, bytes)
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

// The name of a picture in the folder. A file with the same name and the
// same bytes stays. A different file at the name is never replaced: the
// picture gets " 2", " 3" and so on before the extension.
async function placePicture(folderPath: string, file: HtmlExportFile): Promise<string> {
  const dot = file.name.lastIndexOf(".")
  const stem = dot > 0 ? file.name.slice(0, dot) : file.name
  const extension = dot > 0 ? file.name.slice(dot) : ""
  for (let count = 1; count <= MAX_FREE_NAME_TRIES; count += 1) {
    const candidate = count === 1 ? file.name : `${stem} ${count}${extension}`
    const target = path.join(folderPath, candidate)
    const found = await exists(target)
    if (found === "none") {
      await writeThenRename(target, file.bytes)
      return candidate
    }
    if (found === "file" && (await readFile(target)).equals(file.bytes)) return candidate
  }
  throw new Error(`The folder ${path.basename(folderPath)} has no free name for ${file.name}.`)
}

export interface HtmlExportResult {
  fileName: string
  folderName: string | null
  files: number
  bytes: number
}

// Writes the pictures first and the page last, so a page never points to a
// picture that is not there. The Save dialog has already asked the user
// about an existing page, so the page replaces it.
export async function writeHtmlExport(htmlPath: string, request: HtmlExportRequest): Promise<HtmlExportResult> {
  const directory = path.dirname(htmlPath)
  let html = request.html
  let folderName: string | null = null
  let bytes = Buffer.byteLength(html, "utf-8")
  if (request.files.length > 0) {
    folderName = filesFolderName(htmlPath)
    const folderPath = path.join(directory, folderName)
    const found = await exists(folderPath).catch(() => "none" as const)
    if (found === "file") throw new Error(`${folderName} is a file, so x-editor cannot put the pictures there.`)
    await mkdir(folderPath, { recursive: true })
    const finalNames = new Map<string, string>()
    for (const file of request.files) {
      finalNames.set(file.name, await placePicture(folderPath, file))
      bytes += file.bytes.length
    }
    html = rewriteFileAddresses(html, folderName, finalNames)
  }
  await writeThenRename(htmlPath, html)
  return { fileName: path.basename(htmlPath), folderName, files: request.files.length, bytes }
}
