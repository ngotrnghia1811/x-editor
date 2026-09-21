import type * as Y from "yjs"
import { EMPTY_FRONTMATTER_EXTRAS, type FrontmatterExtras } from "../markdown/frontmatter"

// Sibling of `theme-sync.ts`'s `THEME_META_KEY`, inside the same `meta`
// `Y.Map` (`META_MAP_NAME` in `theme-sync.ts`). `theme` keeps its own
// dedicated key there, so the toolbar's live two-way dropdown binding in
// `theme-sync.ts` stays unchanged. Every OTHER frontmatter key an import
// found, plus the position `theme` held among them, lives under this one
// key instead, so all three machines agree on the same imported shape.
export const FRONTMATTER_META_KEY = "frontmatter"

// Guards a value that rode in over the wire, for example from an older
// build that never wrote this key, or a remote peer sending something
// unexpected. Mirrors the same never-throw contract `readThemeFromMeta`
// keeps in `theme-sync.ts`.
function isFrontmatterExtras(value: unknown): value is FrontmatterExtras {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    Array.isArray(candidate.entries) &&
    (typeof candidate.themeIndex === "number" || candidate.themeIndex === null)
  )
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
