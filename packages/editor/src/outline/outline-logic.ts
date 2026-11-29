import type { Node as PMNode } from "@milkdown/kit/prose/model"

export interface OutlineEntry {
  level: number
  text: string
  pos: number
}

// Extracts every heading in `doc`, in document order, with its absolute
// position and level. This walks `doc.descendants` directly instead of
// reading `@milkdown/utils`'s own built-in `outline()` macro
// (`node_modules/.pnpm/@milkdown+utils@7.22.1/.../macro/outline.d.ts`,
// `Array<{ text, level, id }>`), because that macro's `id` is a
// slugified copy of the heading's own text with no uniqueness
// guarantee: two headings that read the same word collide on the same
// id. This returns the heading's own document POSITION instead, which
// is always unique and is exactly what `outline-panel.ts` needs to move
// the cursor there.
export function extractOutline(doc: PMNode): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  doc.descendants((node, pos) => {
    // Unit 38J: a toggle title with a heading level is a heading of the
    // outline. The title holds text only, so the walk stops here as for a
    // heading. The toggle block itself stays open for the walk, so a toggle
    // inside a toggle body counts too.
    if (node.type.name === "toggle_title") {
      const level = node.attrs["level"]
      if (typeof level === "number" && level >= 1 && level <= 6) entries.push({ level, text: node.textContent, pos })
      return false
    }
    if (node.type.name !== "heading") return true
    const rawLevel = node.attrs["level"]
    const level = typeof rawLevel === "number" ? rawLevel : 1
    entries.push({ level, text: node.textContent, pos })
    // A heading's content is `inline*` (text and marks only, per
    // `@milkdown/preset-commonmark`'s own schema), so it has no nested
    // block children an outline needs to visit. Returning `false` skips
    // descending into it.
    return false
  })
  return entries
}

// The entry nearest the cursor, for the "highlight the entry nearest the
// cursor" requirement: the LAST heading at or before `cursorPos`, or -1
// when the cursor sits before every heading (or the document has none).
// `entries` must already be in document order, which `extractOutline`
// above guarantees.
export function findNearestEntryIndex(entries: readonly OutlineEntry[], cursorPos: number): number {
  let nearestIndex = -1
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (entry === undefined) continue
    if (entry.pos > cursorPos) break
    nearestIndex = index
  }
  return nearestIndex
}
