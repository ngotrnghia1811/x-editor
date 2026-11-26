// Font, size, and line height are not Markdown inline marks. Section 3.4
// makes them a document theme instead, applied through CSS custom
// properties and selected by a `data-x-theme` attribute on `<html>`.
//
// Round 16 grows this list from 3 to 8, per the brief "Add more themes
// instead of per-word controls." Round 22 (Unit 22C) adds six more, so the
// list has 14. Unit 38A adds `master`, a dark theme from the colors of the
// oc2 theme "master (custom)", so the list has 15. ADR Decision 5 still
// stands: every name
// here is a document-level YAML frontmatter value, for example
// `theme: warm-reading`, never a per-word font, size, or colour control.
export type ThemeName =
  | "default"
  | "serif-large"
  | "mono-compact"
  | "high-contrast-dark"
  | "warm-reading"
  | "technical-wide"
  | "compact-dense"
  | "generous-legible"
  | "solarized-light"
  | "solarized-dark"
  | "nord"
  | "gruvbox-dark"
  | "high-contrast"
  | "sepia-paper"
  | "master"

export const THEME_NAMES: readonly ThemeName[] = [
  "default",
  "serif-large",
  "mono-compact",
  "high-contrast-dark",
  "warm-reading",
  "technical-wide",
  "compact-dense",
  "generous-legible",
  "solarized-light",
  "solarized-dark",
  "nord",
  "gruvbox-dark",
  "high-contrast",
  "sepia-paper",
  "master",
]

export const THEME_LABELS: Record<ThemeName, string> = {
  default: "Default",
  "serif-large": "Serif large",
  "mono-compact": "Mono compact",
  "high-contrast-dark": "High contrast dark",
  "warm-reading": "Warm reading",
  "technical-wide": "Technical wide",
  "compact-dense": "Compact dense",
  "generous-legible": "Generous legible",
  "solarized-light": "Solarized light",
  "solarized-dark": "Solarized dark",
  nord: "Nord",
  "gruvbox-dark": "Gruvbox dark",
  "high-contrast": "High contrast",
  "sepia-paper": "Sepia paper",
  master: "Master",
}

// The CSS custom properties every theme must set. The first 7 come from
// section 3.2 of the brief and style the document. The next 6 style the
// application chrome (the toolbar, the sidebar, and the panels), so a
// dark theme also gets dark chrome. The last 3 colour the status text in
// that chrome: an error, a warning, and a success. Unit 30D adds the alpha
// of the background colours of the text. `style.css` is the
// single source of truth for the real values. This list only names the
// properties, so a test can check presence against the real CSS file
// with no second, hand-kept copy of the theme list itself (see
// `tests/theme-css-properties.test.ts`).
// Unit 30C: the first 4 are the font part of a theme, and the rest are its
// colour part. Page setup can take each part from the machine instead of
// the document (`page-setup/theme-choice-logic.ts`), so `style.css` sets
// each part in a rule of its own.
export const THEME_FONT_CSS_PROPERTIES: readonly string[] = ["--x-font-family", "--x-font-family-code", "--x-font-size", "--x-line-height"]

export const THEME_COLOR_CSS_PROPERTIES: readonly string[] = [
  "--x-text-color",
  "--x-bg-color",
  "--x-accent-color",
  "--x-surface-color",
  "--x-border-color",
  "--x-chrome-text-color",
  "--x-chrome-muted-color",
  "--x-chrome-hover-color",
  "--x-chrome-selected-color",
  "--x-danger-color",
  "--x-warning-color",
  "--x-success-color",
  // Unit 30D: the alpha of the background colours of the text
  // (`markdown/colors.css`).
  "--x-color-tint",
]

export const REQUIRED_THEME_CSS_PROPERTIES: readonly string[] = [...THEME_FONT_CSS_PROPERTIES, ...THEME_COLOR_CSS_PROPERTIES]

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
