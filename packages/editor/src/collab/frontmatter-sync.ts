import type * as Y from "yjs"
import { EMPTY_FRONTMATTER_EXTRAS, type FrontmatterEntry, type FrontmatterExtras } from "../markdown/frontmatter"

// Sibling of `theme-sync.ts`'s `THEME_META_KEY`, inside the same `meta`
// `Y.Map` (`META_MAP_NAME` in `theme-sync.ts`). `theme` keeps its own
// dedicated key there, so the toolbar's live two-way dropdown binding in
// `theme-sync.ts` stays unchanged. Every OTHER frontmatter key an import
// found, plus the position `theme` held among them, lives under this one
// key instead, so all three machines agree on the same imported shape.
export const FRONTMATTER_META_KEY = "frontmatter"

// WHY a line feed is refused inside any field: `applyFrontmatter` writes
// each entry as exactly one line of the exported frontmatter block. A
// field with a line feed adds lines that the entry list does not model,
// for example a second `---` that closes the block early. A lone carriage
// return stays allowed, because `extractFrontmatter` splits on line feeds
// only and can keep one from an imported file.
function isSingleLine(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\n")
}

// Round 18 audit minor fix: the old guard checked only that `entries` was
// an array, so one malformed entry reached `applyFrontmatter` on export.
// Every entry must now match one of the two shapes
// `markdown/frontmatter.ts` produces.
function isFrontmatterEntry(value: unknown): value is FrontmatterEntry {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Record<string, unknown>
  if (candidate.type === "pair") {
    return isSingleLine(candidate.key) && candidate.key.trim().length > 0 && isSingleLine(candidate.value)
  }
  if (candidate.type === "raw") {
    return isSingleLine(candidate.text)
  }
  return false
}

// Guards a value that rode in over the wire, for example from an older
// build that never wrote this key, or a remote peer sending something
// unexpected. Mirrors the same never-throw contract `readThemeFromMeta`
// keeps in `theme-sync.ts`. One malformed entry rejects the whole value,
// because `themeIndex` counts positions in the full list, so a filtered
// list puts `theme` back in the wrong place.
function isFrontmatterExtras(value: unknown): value is FrontmatterExtras {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Record<string, unknown>
  const themeIndexValid =
    candidate.themeIndex === null ||
    (typeof candidate.themeIndex === "number" && Number.isInteger(candidate.themeIndex) && candidate.themeIndex >= 0)
  return Array.isArray(candidate.entries) && candidate.entries.every(isFrontmatterEntry) && themeIndexValid
}

export function readFrontmatterExtrasFromMeta(meta: Y.Map<unknown>): FrontmatterExtras {
  const raw = meta.get(FRONTMATTER_META_KEY)
  return isFrontmatterExtras(raw) ? raw : EMPTY_FRONTMATTER_EXTRAS
}

export function writeFrontmatterExtrasToMeta(meta: Y.Map<unknown>, extras: FrontmatterExtras): void {
  // An empty shape is a no-op. It keeps a fresh room, or one imported
  // from a file with no extra keys, from ever writing a value at all, so
  // `readFrontmatterExtrasFromMeta` falls back to the same shared empty
  // constant through one plain `get` miss instead of a stored empty one.
  if (extras.entries.length === 0 && extras.themeIndex === null) return
  meta.set(FRONTMATTER_META_KEY, extras)
}
