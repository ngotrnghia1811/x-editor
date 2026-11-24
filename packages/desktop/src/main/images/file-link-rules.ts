import path from "node:path"

// Unit 35A (Q-A 14.5, 11.7): the pure rules of a link to a dropped file and
// of "open it in the default app". No `fs` and no `electron` here, so
// `tests/file-link-rules.test.ts` checks every rule under plain Node. The
// Electron file stats the path and gives the facts to these functions.

// The texts that the page shows.
export const FILE_NOT_ON_MACHINE_MESSAGE = "This file is not on this machine."
export const FILE_NOT_A_FILE_MESSAGE = "This path is a folder, not a file."
export const FILE_PROGRAM_MESSAGE = "x-editor does not open programs or scripts. Open the file in Finder or the file manager."
export const FILE_BAD_LINK_MESSAGE = "This link is not a file path that x-editor can open."

// WHY a deny list of extensions: the default app of these files RUNS them
// (an app bundle, a shell script, an installer, a Windows program). A
// Markdown link must never start a program, even when the file came from a
// link in a shared document.
const PROGRAM_EXTENSIONS = new Set([
  "app", "command", "tool", "sh", "bash", "zsh", "csh", "tcsh", "ksh", "fish",
  "workflow", "action", "scpt", "scptd", "applescript", "terminal",
  "pkg", "mpkg", "dmg", "jar", "run", "appimage", "desktop", "deb", "rpm",
  "exe", "bat", "cmd", "com", "msi", "scr", "ps1", "vbs", "vbe", "lnk", "pif",
])

// A file with an executable permission bit is a program too, unless its
// extension is one of these plain document and media types. WHY the list:
// a USB stick or a shared disk marks every file as executable.
const DOCUMENT_EXTENSIONS = new Set([
  "pdf", "txt", "md", "markdown", "rtf", "csv", "tsv", "json", "xml", "html", "htm",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "odt", "ods", "odp", "epub",
  "png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "tiff", "bmp",
  "mp3", "m4a", "wav", "aac", "flac", "mp4", "mov", "m4v", "mkv", "avi", "webm",
  "zip",
])

export function extensionOf(filePath: string): string {
  const base = path.basename(filePath)
  const dot = base.lastIndexOf(".")
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase()
}

// True for an absolute POSIX path with no NUL, no dot-dot part, and no
// empty part. The page keeps a copy of this rule in
// `packages/editor/src/images/file-link.ts`, to build and read the link
// address. This copy is the one that guards the open, because the main
// process never trusts the page.
export function isAbsolutePathText(value: string): boolean {
  if (!value.startsWith("/") || value.includes("\u0000") || value.length > 4096) return false
  const parts = value.split("/").slice(1)
  if (parts.length === 0 || parts.every((part) => part === "")) return false
  return !parts.some((part, index) => part === ".." || part === "." || (part === "" && index !== parts.length - 1))
}

// The refusal text for a path, from its text alone. Null means: go on and
// look at the disk.
export function openRefusalFromText(filePath: unknown): string | null {
  if (typeof filePath !== "string" || !isAbsolutePathText(filePath)) return FILE_BAD_LINK_MESSAGE
  return PROGRAM_EXTENSIONS.has(extensionOf(filePath)) ? FILE_PROGRAM_MESSAGE : null
}

export interface FileFacts {
  isFile: boolean
  isDirectory: boolean
  // The permission bits of `fs.stat`.
  mode: number
}

// The refusal text for a path that exists. Null means: open it.
export function openRefusalFromDisk(realPath: string, facts: FileFacts): string | null {
  if (facts.isDirectory || !facts.isFile) return FILE_NOT_A_FILE_MESSAGE
  // The real path can differ from the link: a link named "a.pdf" can point
  // at a program.
  const extension = extensionOf(realPath)
  if (PROGRAM_EXTENSIONS.has(extension)) return FILE_PROGRAM_MESSAGE
  if ((facts.mode & 0o111) !== 0 && !DOCUMENT_EXTENSIONS.has(extension)) return FILE_PROGRAM_MESSAGE
  return null
}
