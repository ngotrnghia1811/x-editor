// Unit 35A (Q-A 14.5, 14.6): a link to a dropped file. The address is the
// absolute path of the file on the machine of the drop, with each part
// percent encoded, so `[report.pdf](/Users/me/My%20Docs/report.pdf)` is
// valid Markdown and reads back as the same path. No DOM here, so
// `tests/file-link.test.ts` runs the rules under plain Node.

export const FILE_LINK_NOT_ON_MACHINE = "This file is not on this machine."
export const FILE_LINK_DESKTOP_ONLY = "A link to a file opens in the x-editor desktop app only."

// An absolute POSIX path with no NUL, no dot-dot part, and no empty part.
// `packages/desktop/src/main/images/file-link-rules.ts` keeps the guard
// copy of this rule, because the main process never trusts the page.
export function isAbsolutePathText(value: string): boolean {
  if (!value.startsWith("/") || value.includes("\u0000") || value.length > 4096) return false
  const parts = value.split("/").slice(1)
  if (parts.length === 0 || parts.every((part) => part === "")) return false
  return !parts.some((part, index) => part === ".." || part === "." || (part === "" && index !== parts.length - 1))
}

// The address of a link to a file, or null for a path that is not absolute.
export function fileLinkHref(absolutePath: string): string | null {
  if (!isAbsolutePathText(absolutePath)) return null
  return absolutePath
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/\(/g, "%28").replace(/\)/g, "%29"))
    .join("/")
}

// The path of a link address, or null when the address is no file link.
// A file link starts with one "/" (not "//", which is a network address).
export function filePathFromHref(href: unknown): string | null {
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(href)
  } catch {
    return null
  }
  return isAbsolutePathText(decoded) ? decoded : null
}

// The tooltip of a link to a file: the full path, then the hint (Q-A 14.6,
// "hover shows the path"). The link has no title of its own, so the tooltip
// is not stored in the Markdown.
export function fileLinkTitle(absolutePath: string, hint: string): string {
  return `${absolutePath}\n${hint}`
}

// True for a tooltip that `fileLinkTitle` made, so a copy of a link never
// stores it as the title of the link.
export function isFileLinkTitle(title: string, hints: readonly string[]): boolean {
  const lineEnd = title.indexOf("\n")
  if (lineEnd <= 0 || !title.startsWith("/")) return false
  return hints.includes(title.slice(lineEnd + 1))
}

// The file name of a path, for the link text.
export function fileNameOfPath(absolutePath: string): string {
  return absolutePath.slice(absolutePath.lastIndexOf("/") + 1)
}
