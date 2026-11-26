import { isThemeName, THEME_LABELS, THEME_NAMES, type ThemeName } from "../themes"

// Unit 30C: the Color theme, the Text font, and the Code font of Page
// setup, the parts with no DOM, so `tests/theme-choice-logic.test.ts` runs
// them under plain Node. The user chose "Machine, document fallback": each
// list starts with "Document theme", and then the `theme:` line of the
// document decides, as before. A picked value applies to every document on
// this machine. `theme-choice.ts` stores the choice and applies it.
//
// The rule of the defaults, as in `page-setup-logic.ts`: a choice at
// "Document theme" sets nothing on the page, so the page looks exactly as
// it did before this unit.

export const THEME_CHOICE_STORAGE_KEY = "x-editor.theme-choice"

// The value of "Document theme" in each list of Settings.
export const DOCUMENT_THEME_VALUE = "document"
export const DOCUMENT_THEME_LABEL = "Document theme"

export interface FontChoice {
  readonly id: string
  readonly label: string
  // The CSS font stack. Each one is the stack of a theme of `style.css`
  // (`tests/theme-choice-logic.test.ts` checks it), so macOS, Ubuntu, and
  // the iPad each show the same close match as with that theme.
  readonly stack: string
}

// One text font for each theme: the first family of its stack names it.
export const TEXT_FONTS: readonly FontChoice[] = [
  { id: "system", label: "System sans", stack: '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif' },
  { id: "georgia", label: "Georgia", stack: 'Georgia, "Times New Roman", "Liberation Serif", "Noto Serif", Times, serif' },
  { id: "sf-mono", label: "SF Mono", stack: '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace' },
  { id: "segoe-ui", label: "Segoe UI", stack: '"Segoe UI", -apple-system, BlinkMacSystemFont, "Noto Sans", Arial, sans-serif' },
  { id: "noto-serif", label: "Noto Serif", stack: '"Noto Serif", Georgia, "Liberation Serif", serif' },
  { id: "helvetica-neue", label: "Helvetica Neue", stack: '"Helvetica Neue", -apple-system, BlinkMacSystemFont, "Ubuntu", Arial, sans-serif' },
  { id: "arial", label: "Arial", stack: 'Arial, "Liberation Sans", "Noto Sans", -apple-system, BlinkMacSystemFont, sans-serif' },
  { id: "verdana", label: "Verdana", stack: 'Verdana, "DejaVu Sans", "Noto Sans", -apple-system, BlinkMacSystemFont, sans-serif' },
  { id: "avenir-next", label: "Avenir Next", stack: '"Avenir Next", Avenir, "Noto Sans", -apple-system, sans-serif' },
  { id: "trebuchet-ms", label: "Trebuchet MS", stack: '"Trebuchet MS", "DejaVu Sans", "Noto Sans", -apple-system, sans-serif' },
  { id: "gill-sans", label: "Gill Sans", stack: '"Gill Sans", "Gill Sans MT", Cantarell, "Noto Sans", sans-serif' },
  { id: "optima", label: "Optima", stack: 'Optima, Candara, "Noto Sans", -apple-system, sans-serif' },
  { id: "tahoma", label: "Tahoma", stack: 'Tahoma, "DejaVu Sans", "Noto Sans", -apple-system, sans-serif' },
  { id: "palatino", label: "Palatino", stack: 'Palatino, "Palatino Linotype", "Book Antiqua", P052, "Noto Serif", serif' },
  { id: "lucida-grande", label: "Lucida Grande", stack: '"Lucida Grande", "Lucida Sans Unicode", "DejaVu Sans", "Noto Sans", -apple-system, sans-serif' },
]

// One code font for each first family of the code stacks of the themes.
export const CODE_FONTS: readonly FontChoice[] = [
  { id: "sf-mono", label: "SF Mono", stack: '"SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace' },
  { id: "menlo", label: "Menlo", stack: 'Menlo, "SFMono-Regular", "DejaVu Sans Mono", monospace' },
  { id: "consolas", label: "Consolas", stack: 'Consolas, "DejaVu Sans Mono", Menlo, "Liberation Mono", monospace' },
  { id: "ubuntu-mono", label: "Ubuntu Mono", stack: '"Ubuntu Mono", "DejaVu Sans Mono", "SFMono-Regular", Menlo, "Liberation Mono", monospace' },
  { id: "dejavu-sans-mono", label: "DejaVu Sans Mono", stack: '"DejaVu Sans Mono", "Liberation Mono", Consolas, Menlo, monospace' },
  { id: "liberation-mono", label: "Liberation Mono", stack: '"Liberation Mono", Menlo, "SFMono-Regular", monospace' },
]

// Null means "Document theme".
export interface ThemeChoice {
  readonly colors: ThemeName | null
  readonly textFont: string | null
  readonly codeFont: string | null
}

export const DEFAULT_THEME_CHOICE: ThemeChoice = { colors: null, textFont: null, codeFont: null }

export type ThemeChoiceField = keyof ThemeChoice

const findFont = (list: readonly FontChoice[], id: unknown): FontChoice | null => (typeof id === "string" ? (list.find((font) => font.id === id) ?? null) : null)

// The choice with every unknown value at "Document theme". WHY: a newer
// build on another machine of the user can store a name that this build
// does not ship, and storage can hold any text.
export function normalizeThemeChoice(value: { colors?: unknown; textFont?: unknown; codeFont?: unknown }): ThemeChoice {
  return {
    colors: typeof value.colors === "string" && isThemeName(value.colors) ? value.colors : null,
    textFont: findFont(TEXT_FONTS, value.textFont)?.id ?? null,
    codeFont: findFont(CODE_FONTS, value.codeFont)?.id ?? null,
  }
}

// Blocked or broken storage only means the defaults.
export function parseStoredThemeChoice(raw: string | null): ThemeChoice {
  if (raw === null) return DEFAULT_THEME_CHOICE
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_THEME_CHOICE
    return normalizeThemeChoice(value as Record<string, unknown>)
  } catch {
    return DEFAULT_THEME_CHOICE
  }
}

export function isDefaultThemeChoice(choice: ThemeChoice): boolean {
  const normal = normalizeThemeChoice(choice)
  return normal.colors === null && normal.textFont === null && normal.codeFont === null
}

// The stored text with only the picked fields, or null for the defaults
// (the key goes away).
export function serializeThemeChoice(choice: ThemeChoice): string | null {
  const normal = normalizeThemeChoice(choice)
  const stored: Record<string, string> = {}
  if (normal.colors !== null) stored["colors"] = normal.colors
  if (normal.textFont !== null) stored["textFont"] = normal.textFont
  if (normal.codeFont !== null) stored["codeFont"] = normal.codeFont
  return Object.keys(stored).length === 0 ? null : JSON.stringify(stored)
}

export function sameThemeChoice(first: ThemeChoice, second: ThemeChoice): boolean {
  return first.colors === second.colors && first.textFont === second.textFont && first.codeFont === second.codeFont
}

// The theme whose colours show: the Color theme of the machine wins, and
// "Document theme" gives the theme of the document.
export function effectiveColors(documentTheme: ThemeName, choice: ThemeChoice): ThemeName {
  return normalizeThemeChoice(choice).colors ?? documentTheme
}

export const textFontStack = (id: string | null): string | null => findFont(TEXT_FONTS, id)?.stack ?? null
export const codeFontStack = (id: string | null): string | null => findFont(CODE_FONTS, id)?.stack ?? null

// What the page gets: two CSS custom properties and one attribute on
// `<html>`. `style.css` reads `data-x-colors` (the colour rule of each
// theme).
export interface ThemeChoiceStyle {
  readonly properties: Readonly<Record<string, string>>
  readonly classes: readonly string[]
  readonly colors: ThemeName | null
}

// The class of `<html>` while the machine picks a Code font. Unit 30C gave
// the lines of a code block the picked Code font through this class. Unit
// 31A: `code-block/code-block.css` gives them `--x-font-family-code` at all
// times, the font of the theme or the picked Code font, so no rule reads
// the class now. It stays as a mark of the pick for the checks (see the
// ADR, Decision 5 and Decision 17).
export const CODE_FONT_CLASS = "x-theme-code-font"

// Every property that `themeChoiceStyle` can set, so the page can take away
// the ones of an older choice.
export const THEME_CHOICE_PROPERTIES = ["--x-font-family", "--x-font-family-code"] as const

export function themeChoiceStyle(choice: ThemeChoice): ThemeChoiceStyle {
  const normal = normalizeThemeChoice(choice)
  const properties: Record<string, string> = {}
  const text = textFontStack(normal.textFont)
  const code = codeFontStack(normal.codeFont)
  if (text !== null) properties["--x-font-family"] = text
  if (code !== null) properties["--x-font-family-code"] = code
  return { properties, classes: code !== null ? [CODE_FONT_CLASS] : [], colors: normal.colors }
}

// The choices of each list of Settings, "Document theme" first.
export interface ChoiceOption {
  readonly value: string
  readonly label: string
  // The font stack of a font option, for its sample.
  readonly stack?: string
}

export const COLOR_OPTIONS: readonly ChoiceOption[] = [
  { value: DOCUMENT_THEME_VALUE, label: DOCUMENT_THEME_LABEL },
  ...THEME_NAMES.map((name) => ({ value: name, label: THEME_LABELS[name] })),
]

const fontOptions = (list: readonly FontChoice[]): readonly ChoiceOption[] => [
  { value: DOCUMENT_THEME_VALUE, label: DOCUMENT_THEME_LABEL },
  ...list.map((font) => ({ value: font.id, label: font.label, stack: font.stack })),
]

export const TEXT_FONT_OPTIONS = fontOptions(TEXT_FONTS)
export const CODE_FONT_OPTIONS = fontOptions(CODE_FONTS)

// The value of a list for a field of the choice, and back.
export const optionValue = (value: string | null): string => value ?? DOCUMENT_THEME_VALUE
export const choiceValue = (value: string): string | null => (value === DOCUMENT_THEME_VALUE ? null : value)

// The note that takes the place of the theme list of the toolbar while
// Page setup sets the colours, or null when the document theme sets them.
export function machineColorsNote(choice: ThemeChoice): { label: string; title: string } | null {
  const colors = normalizeThemeChoice(choice).colors
  const title = machineColorsHint(choice)
  return colors === null || title === null ? null : { label: `Page setup: ${THEME_LABELS[colors]}`, title }
}

// The hint of the theme list of the toolbar, of the theme picker, and of
// the Theme section of Settings while Page setup sets the colours, or null
// when the document theme sets them.
export function machineColorsHint(choice: ThemeChoice): string | null {
  const colors = normalizeThemeChoice(choice).colors
  return colors === null ? null : `Page setup sets the colors on this machine: ${THEME_LABELS[colors]}. The document theme still sets the colors on other machines.`
}
