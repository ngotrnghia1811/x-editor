import path from "node:path"

// Unit 26B: the name of a downloaded file in the Downloads folder.
// Deliberately independent of `electron`.

const FALLBACK_NAME = "download"
const MAX_NAME_LENGTH = 200

// A file name that is safe in one folder: no path separator, no control
// character, no name that is only dots. WHY: the name comes from Drive,
// and another machine chose it.
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[/\\\u0000-\u001f\u007f]/g, "_").replace(/^[.\s]+/, "").trim()
  const short = cleaned.length > MAX_NAME_LENGTH ? cleaned.slice(0, MAX_NAME_LENGTH) : cleaned
  return short.length === 0 ? FALLBACK_NAME : short
}

// The first free name: "report.pdf", then "report (1).pdf", "report
// (2).pdf", and so on. `exists` tells whether a path is taken.
export async function uniqueDownloadPath(folder: string, name: string, exists: (filePath: string) => Promise<boolean>): Promise<string> {
  const safe = safeFileName(name)
  const extension = path.extname(safe)
  const stem = extension.length > 0 && extension.length < safe.length ? safe.slice(0, -extension.length) : safe
  const suffix = extension.length < safe.length ? extension : ""
  for (let index = 0; index < 10_000; index += 1) {
    const candidate = path.join(folder, index === 0 ? `${stem}${suffix}` : `${stem} (${index})${suffix}`)
    if (!(await exists(candidate))) return candidate
  }
  throw new Error(`No free file name for ${safe} in ${folder}.`)
}
