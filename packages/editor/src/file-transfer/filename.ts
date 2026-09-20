const NON_ALPHANUMERIC_RUN = /[^a-z0-9]+/g
const LEADING_OR_TRAILING_HYPHENS = /^-+|-+$/g

// Section 2.1 of the brief: lowercase the title, collapse any run of
// non-alphanumeric characters to one hyphen, then trim a leading or
// trailing hyphen. A title that yields no characters at all, for example
// one made only of symbols, falls back to "untitled" instead of an empty
// or all-hyphen file name. The brief asks for no de-duplication beyond
// this: the browser's own Downloads folder handles a name collision.
export function buildExportFilename(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(NON_ALPHANUMERIC_RUN, "-")
    .replace(LEADING_OR_TRAILING_HYPHENS, "")

  const base = slug.length > 0 ? slug : "untitled"
  return `${base}.md`
}
