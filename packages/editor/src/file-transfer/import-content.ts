import { extractFrontmatter, type FrontmatterExtras } from "../markdown/frontmatter"
import { resolveThemeName, type ThemeName } from "../themes"

// Section 2.2 guard rail: "Refuse a file larger than 2 MB."
export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024
const MAX_IMPORT_FILE_MB = MAX_IMPORT_FILE_BYTES / (1024 * 1024)
const BYTES_PER_MB = 1024 * 1024
const MARKDOWN_EXTENSIONS = [".md", ".markdown"] as const

export interface ParsedImportFile {
  theme: ThemeName
  body: string
  // Every frontmatter key besides `theme`, plus where `theme` sat among
  // them. `file-transfer-controls.ts` carries this into the new
  // document's session, which writes it into the synced `meta` map so
  // export can put it back. See `markdown/frontmatter.ts`.
  frontmatterExtras: FrontmatterExtras
}

// Section 2.2, step 1: read the frontmatter theme through the same helper
// export uses, then resolve it through the one fallback rule in
// `themes.ts`, so an unknown or missing theme name always becomes
// "default" and never throws.
export function parseImportedMarkdown(source: string): ParsedImportFile {
  const { theme, body, extras } = extractFrontmatter(source)
  return { theme: resolveThemeName(theme), body, frontmatterExtras: extras }
}

function matchedMarkdownExtension(fileName: string): (typeof MARKDOWN_EXTENSIONS)[number] | null {
  const lower = fileName.toLowerCase()
  for (const extension of MARKDOWN_EXTENSIONS) {
    if (lower.endsWith(extension)) return extension
  }
  return null
}

// Section 2.2 guard rail: "Refuse a file whose name does not end in .md or
// .markdown. Show a clear message." Returns the message to show, or null
// when the name passes.
export function validateImportFilename(fileName: string): string | null {
  if (matchedMarkdownExtension(fileName)) return null
  return `The file "${fileName}" is not a Markdown file. Import accepts only .md and .markdown files.`
}

// Section 2.2 guard rail: "Refuse a file larger than 2 MB. Show a clear
// message naming the real size and the limit."
export function validateImportFileSize(sizeBytes: number, fileName: string): string | null {
  if (sizeBytes <= MAX_IMPORT_FILE_BYTES) return null
  const realSizeMb = (sizeBytes / BYTES_PER_MB).toFixed(2)
  return `The file "${fileName}" is ${realSizeMb} MB. The import limit is ${MAX_IMPORT_FILE_MB} MB.`
}

// Section 2.2, step 3: "Use the imported file's base name, without the
// .md extension, as the title." A File object's own `name` property never
// carries a directory path, in a file input or in a drag-and-drop
// transfer, so no path stripping runs here.
export function deriveImportTitle(fileName: string): string {
  const extension = matchedMarkdownExtension(fileName)
  if (!extension) return fileName
  return fileName.slice(0, fileName.length - extension.length)
}
