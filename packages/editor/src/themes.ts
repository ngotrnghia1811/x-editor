// Font, size, and line height are not Markdown inline marks. Section 3.4
// makes them a document theme instead, applied through CSS custom
// properties and selected by a `data-x-theme` attribute on `<html>`.
export type ThemeName = "default" | "serif-large" | "mono-compact"

export const THEME_NAMES: readonly ThemeName[] = ["default", "serif-large", "mono-compact"]

export const THEME_LABELS: Record<ThemeName, string> = {
  default: "Default",
  "serif-large": "Serif large",
  "mono-compact": "Mono compact",
}

export function isThemeName(value: string): value is ThemeName {
  return (THEME_NAMES as readonly string[]).includes(value)
}

// WHY: `main.ts` used to inline `theme && isThemeName(theme) ? theme : "default"`.
// The synced `meta` Y.Map (`collab/theme-sync.ts`) needs the identical fallback
// rule, because a remote peer running a newer build can write a theme name this
// build does not ship. One function keeps both call sites, and any later one,
// on the same rule: an unknown or missing name resolves to "default" and never
// throws.
export function resolveThemeName(value: string | null | undefined): ThemeName {
  return value !== null && value !== undefined && isThemeName(value) ? value : "default"
}

export function applyThemeToDocument(theme: ThemeName): void {
  document.documentElement.dataset.xTheme = theme
}

type ThemeListener = (theme: ThemeName) => void

// Holds the theme for the open document. The toolbar's theme dropdown reads
// and writes this. Section 3.4 requires the value to round-trip through the
// file's YAML frontmatter, so `main.ts` seeds this from the frontmatter of
// the starting document and reads it back when it builds the frontmatter
// block for `getMarkdown()`.
export class ThemeState {
  #theme: ThemeName
  #listeners = new Set<ThemeListener>()

  constructor(initial: ThemeName) {
    this.#theme = initial
  }

  get(): ThemeName {
    return this.#theme
  }

  set(theme: ThemeName): void {
    this.#theme = theme
    this.#listeners.forEach((listener) => listener(theme))
  }

  subscribe(listener: ThemeListener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
}
