import type * as Y from "yjs"
import { resolveThemeName, type ThemeName, type ThemeState } from "../themes"

// ADR Decision 5 keeps the theme out of the ProseMirror document, because a
// frontmatter block is not a node Milkdown's schema understands. Section 1.2
// of the brief puts it in a `Y.Map` instead, inside the same `Y.Doc` the
// editor already binds, so it rides the existing WebSocket and IndexedDB
// paths with no new transport.
export const META_MAP_NAME = "meta"
export const THEME_META_KEY = "theme"

export function getMetaMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap(META_MAP_NAME)
}

export function readThemeFromMeta(meta: Y.Map<unknown>): ThemeName {
  const raw = meta.get(THEME_META_KEY)
  return resolveThemeName(typeof raw === "string" ? raw : undefined)
}

// A guarded write. Skipping a no-op `set` call is what keeps this bridge
// from ping-ponging with `bindThemeMeta`'s own map observer below: a write
// that does not change the stored value must not turn back into a `Y.Map`
// change event.
export function writeThemeToMeta(meta: Y.Map<unknown>, theme: ThemeName): void {
  if (meta.get(THEME_META_KEY) === theme) return
  meta.set(THEME_META_KEY, theme)
}

// Two-way bridge between the toolbar's `ThemeState` and the synced `meta`
// map. A local dropdown change writes into the map. A remote change,
// arriving through the hub or through IndexedDB, updates the local
// `ThemeState`, which in turn repaints the CSS custom properties through
// the subscriber `main.ts` already attaches to `ThemeState`.
//
// Both directions guard on equality before they act, so a value that
// already matches never re-triggers the other direction. Without that
// guard, a local change would write to the map, the map's own `observe`
// callback would fire for that same write, call `themeState.set` again,
// and that `set` would run every `ThemeState` subscriber a second time,
// including the one that writes back to the map, forever.
export function bindThemeMeta(themeState: ThemeState, meta: Y.Map<unknown>): () => void {
  function applyMetaToState(): void {
    const next = readThemeFromMeta(meta)
    if (next !== themeState.get()) themeState.set(next)
  }

  function applyStateToMeta(theme: ThemeName): void {
    writeThemeToMeta(meta, theme)
  }

  const unsubscribeState = themeState.subscribe(applyStateToMeta)
  meta.observe(applyMetaToState)

  // Picks up a value the map already held the moment this function ran, for
  // example one that IndexedDB restored just before `main.ts` constructed
  // `ThemeState` from it. `main.ts` reads the same value at construction
  // time already, so this call is normally a no-op. It stays cheap
  // insurance against a value changing between that read and this bind.
  applyMetaToState()

  return () => {
    unsubscribeState()
    meta.unobserve(applyMetaToState)
  }
}
