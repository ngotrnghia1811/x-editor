import { applyFrontmatter, type FrontmatterExtras } from "../markdown/frontmatter"
import type { ThemeName } from "../themes"

// Section 2.1, steps 3 and 4: the frontmatter block appears only when the
// theme is not "default", because "default" is the implied value and a
// frontmatter block for it would add noise to every exported file.
// `applyFrontmatter` itself only omits its block for a null theme, so this
// function is the one place that turns the resolved "default" name into
// that null. `frontmatterExtras` is optional so the two-argument call
// sites already covered by `file-transfer.test.ts` keep working exactly
// as before, for a document with no other preserved keys.
export function buildExportContent(theme: ThemeName, body: string, frontmatterExtras?: FrontmatterExtras): string {
  return applyFrontmatter(theme === "default" ? null : theme, body, frontmatterExtras)
}

// Section 2.1, implementation detail: create the object URL, click the
// anchor, then revoke the object URL.
export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  // Some browsers only start a download for an anchor that is part of the
  // document at the moment `.click()` runs, so it is attached and removed
  // around the click instead of staying detached.
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // A leaked object URL holds the whole file in memory for the page
  // lifetime, so it is revoked now that the download has started.
  URL.revokeObjectURL(url)
}
