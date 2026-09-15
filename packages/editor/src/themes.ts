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
