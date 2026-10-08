// Unit 28C: the indent guides, the parts with no DOM, so
// `tests/indent-guides-logic.test.ts` runs them under plain Node. The user
// asked: "just make it configurable (default: every tab (4 spaces)), Nested
// lists". Three options of this machine, in the Page setup section of
// Settings:
// - "Indent guides": On or Off. On by default.
// - "Guide step": the number of spaces of one indent step, 4 by default.
// - "Guides in nested lists": On or Off. On by default.
//
// How the step applies:
// - In the rich editor, indentation is the structure of the document: a
//   nested list sits one level inside its parent item, with no spaces. One
//   guide goes down from the marker of each parent item, along its nested
//   list, at every level. The step does not change those guides, so the
//   guides never move the text.
// - In the Markdown source and in a code block (CodeMirror), indentation is
//   spaces and tabs at the start of a line. One guide goes at every step of
//   N spaces of that indentation (`guideColumns`).
//
// Unit 30A adds six options (the user chose them on 2026-10-08):
// - "Guide mode": "Under parent markers" (the guides above, the default),
//   "Grid inside indents" (each level of a list, a toggle body, and a quote
//   is one guide step wide, in spaces of the text font, and a guide goes on
//   each step, so the guides make straight columns), or "Page rulers"
//   (fixed lines at every step from the left edge of the text, down the
//   whole page).
// - "Color": the text colour of the theme, or a colour that the user picks.
// - "Opacity": 0 to 100 percent of that colour over the page, 24 by default.
// - "Max number of lines": 1 to 10 from the left, or all (the default).
// - "Line thickness": 1, 2, or 3 px. "Line style": solid, dashed, or dotted.
// The defaults set nothing new on the page, so the page looks as before.

export const INDENT_GUIDES_STORAGE_KEY = "x-editor.indent-guides"

export type GuideMode = "markers" | "grid" | "rulers"
export type GuideLineStyle = "solid" | "dashed" | "dotted"

export interface IndentGuides {
  readonly on: boolean
  readonly step: number
  readonly lists: boolean
  readonly mode: GuideMode
  // A colour "#rrggbb", or null for the text colour of the theme.
  readonly color: string | null
  readonly opacity: number
  // The most lines from the left, or null for all.
  readonly max: number | null
  readonly width: number
  readonly style: GuideLineStyle
}

export const DEFAULT_INDENT_GUIDES: IndentGuides = {
  on: true,
  step: 4,
  lists: true,
  mode: "markers",
  color: null,
  opacity: 24,
  max: null,
  width: 1,
  style: "solid",
}

// The steps that the list of Settings offers.
export const GUIDE_STEPS: readonly number[] = [2, 3, 4, 8]

export const GUIDE_MODES: ReadonlyArray<{ readonly value: GuideMode; readonly label: string }> = [
  { value: "markers", label: "Under parent markers" },
  { value: "grid", label: "Grid inside indents" },
  { value: "rulers", label: "Page rulers" },
]

export const GUIDE_STYLES: ReadonlyArray<{ readonly value: GuideLineStyle; readonly label: string }> = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
]

export const GUIDE_WIDTHS: readonly number[] = [1, 2, 3]
export const GUIDE_MAX_LINES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
export const GUIDE_OPACITY = { min: 0, max: 100, step: 2 } as const

// The width of a tab, in columns, for the guides of the source.
export const TAB_COLUMNS = 4

const COLOR = /^#[0-9a-f]{6}$/i

export function sameIndentGuides(a: IndentGuides, b: IndentGuides): boolean {
  return (
    a.on === b.on &&
    a.step === b.step &&
    a.lists === b.lists &&
    a.mode === b.mode &&
    a.color === b.color &&
    a.opacity === b.opacity &&
    a.max === b.max &&
    a.width === b.width &&
    a.style === b.style
  )
}

export function isDefaultIndentGuides(value: IndentGuides): boolean {
  return sameIndentGuides(value, DEFAULT_INDENT_GUIDES)
}

// An opacity in the range, on the step of the slider.
export function clampGuideOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_INDENT_GUIDES.opacity
  const clamped = Math.min(GUIDE_OPACITY.max, Math.max(GUIDE_OPACITY.min, value))
  return Math.round(clamped / GUIDE_OPACITY.step) * GUIDE_OPACITY.step
}

// The options with every field checked: a field with a value that the
// options do not offer takes its default.
export function normalizeIndentGuides(value: Partial<Record<keyof IndentGuides, unknown>>): IndentGuides {
  const pick = <T>(entry: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(entry as T) ? (entry as T) : fallback)
  const fallback = DEFAULT_INDENT_GUIDES
  return {
    on: typeof value.on === "boolean" ? value.on : fallback.on,
    step: pick(value.step, GUIDE_STEPS, fallback.step),
    lists: typeof value.lists === "boolean" ? value.lists : fallback.lists,
    mode: pick(
      value.mode,
      GUIDE_MODES.map((entry) => entry.value),
      fallback.mode,
    ),
    color: typeof value.color === "string" && COLOR.test(value.color) ? value.color.toLowerCase() : null,
    opacity: typeof value.opacity === "number" ? clampGuideOpacity(value.opacity) : fallback.opacity,
    max: pick(value.max, GUIDE_MAX_LINES, null),
    width: pick(value.width, GUIDE_WIDTHS, fallback.width),
    style: pick(
      value.style,
      GUIDE_STYLES.map((entry) => entry.value),
      fallback.style,
    ),
  }
}

// Blocked or broken storage only means the defaults. A stored text of
// Unit 28C has only `on`, `step`, and `lists`, and the new options take
// their defaults.
export function parseStoredIndentGuides(raw: string | null): IndentGuides {
  if (raw === null) return DEFAULT_INDENT_GUIDES
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_INDENT_GUIDES
    return normalizeIndentGuides(value as Record<string, unknown>)
  } catch {
    return DEFAULT_INDENT_GUIDES
  }
}

// The stored text, or null for the defaults (the key goes away). The three
// options of Unit 28C are always in the text, and a new option only when
// it differs from its default, so the text of a machine that changes none
// of the new options stays the same as before.
export function serializeIndentGuides(value: IndentGuides): string | null {
  if (isDefaultIndentGuides(value)) return null
  const stored: Record<string, unknown> = { on: value.on, step: value.step, lists: value.lists }
  for (const key of ["mode", "color", "opacity", "max", "width", "style"] as const) {
    if (value[key] !== DEFAULT_INDENT_GUIDES[key]) stored[key] = value[key]
  }
  return JSON.stringify(stored)
}

// The offsets in `line` of the characters that start a guide: one at each
// step of `step` columns of the indentation at the start of the line, from
// column 0, before the first character that is not white space. A tab
// moves to the next multiple of `TAB_COLUMNS`. A guide column inside a tab
// gets no guide. A line of white space only gets no guide, so an empty
// line in a list shows none. Unit 30A: `max` keeps only that many guides
// from the left.
export function guideColumns(line: string, step: number, tabColumns: number = TAB_COLUMNS, max: number | null = null): number[] {
  if (step < 1) return []
  const offsets: number[] = []
  let column = 0
  let index = 0
  while (index < line.length) {
    const char = line[index]
    if (char !== " " && char !== "\t") break
    if (column % step === 0) offsets.push(index)
    column = char === "\t" ? (Math.floor(column / tabColumns) + 1) * tabColumns : column + 1
    index += 1
  }
  if (index >= line.length) return []
  return max === null ? offsets : offsets.slice(0, max)
}

// The width of one guide step in the rich editor ("Grid inside indents"
// and "Page rulers"): `step` spaces of the text font, in px, to 0.01 px.
export function guideUnit(step: number, spaceWidth: number): number {
  return Math.round(step * spaceWidth * 100) / 100
}

// What the page gets: CSS custom properties and classes on `<html>`
// (`indent-guides.css` reads them). A field at its default sets nothing.
export interface IndentGuidesStyle {
  readonly properties: Readonly<Record<string, string>>
  readonly classes: readonly string[]
}

// Every property and class that `indentGuidesStyle` can set, so the page
// can take away the ones of an older value.
export const INDENT_GUIDES_PROPERTIES = ["--x-indent-guide-base", "--x-indent-guide-opacity", "--x-indent-guide-width", "--x-indent-guide-style", "--x-guide-unit"] as const
export const INDENT_GUIDES_CLASSES = ["x-indent-guides", "x-indent-guides-lists", "x-guides-grid", "x-guides-rulers", "x-guides-dashed", "x-guides-dotted"] as const

// True when the rich editor needs the width of a guide step in px, which
// only the page can measure.
export function needsGuideUnit(value: IndentGuides): boolean {
  return value.on && value.mode !== "markers"
}

// `unit` is the measured width of one guide step in px, or null before the
// first measure.
export function indentGuidesStyle(value: IndentGuides, unit: number | null): IndentGuidesStyle {
  const properties: Record<string, string> = {}
  const classes: string[] = []
  if (value.on) classes.push("x-indent-guides")
  if (value.on && value.lists && value.mode !== "rulers") classes.push("x-indent-guides-lists")
  if (value.on && value.mode === "grid") classes.push("x-guides-grid")
  if (value.on && value.mode === "rulers") classes.push("x-guides-rulers")
  if (value.on && value.style !== "solid") classes.push(`x-guides-${value.style}`)
  if (value.color !== null) properties["--x-indent-guide-base"] = value.color
  if (value.opacity !== DEFAULT_INDENT_GUIDES.opacity) properties["--x-indent-guide-opacity"] = `${value.opacity}%`
  if (value.width !== DEFAULT_INDENT_GUIDES.width) properties["--x-indent-guide-width"] = `${value.width}px`
  if (value.style !== DEFAULT_INDENT_GUIDES.style) properties["--x-indent-guide-style"] = value.style
  if (needsGuideUnit(value) && unit !== null) properties["--x-guide-unit"] = `${unit}px`
  return { properties, classes }
}

// The selector of an element that draws a guide of the rich editor: a
// nested list (`::before`) or a toggle block (`::after`).
const GUIDE_OWNER = ":is(.content-dom > ul, .content-dom > ol, .x-toggle)"

// The length of a dash and of one dash and its gap, in px, for a line
// style. A solid line is one long dash with no gap.
export function dashPattern(style: GuideLineStyle, width: number): { dash: number; period: number } {
  if (style === "dashed") return { dash: 4 * width, period: 7 * width }
  if (style === "dotted") return { dash: width, period: 2 * width }
  return { dash: 16, period: 16 }
}

// The background of the page rulers: one vertical line at each step from
// the left, `count` lines or all. `stepLength` is a CSS length. Each line
// is a tile of one step wide and one dash period high, with the dash in
// its top left corner (a quarter of a `conic-gradient`). `shift`, a CSS
// length or null, moves every line that far to the left.
export type RulerBackground = Record<"background-image" | "background-size" | "background-position" | "background-repeat", string>

export function rulerBackground(count: number | null, stepLength: string, width: number, style: GuideLineStyle, shift: string | null = null): RulerBackground {
  const { dash, period } = dashPattern(style, width)
  const tile = `conic-gradient(from 270deg at ${width}px ${dash}px, var(--x-indent-guide-color) 90deg, transparent 0)`
  const at = (index: number): string => {
    if (shift === null) return index === 0 ? "0 0" : `calc(${stepLength} * ${index}) 0`
    return index === 0 ? `calc(-1 * ${shift}) 0` : `calc(${stepLength} * ${index} - ${shift}) 0`
  }
  if (count === null) {
    return { "background-image": tile, "background-size": `${stepLength} ${period}px`, "background-position": at(0), "background-repeat": "repeat" }
  }
  const layers = Array.from({ length: count }, (_, index) => index)
  return {
    "background-image": layers.map(() => tile).join(", "),
    "background-size": `${stepLength} ${period}px`,
    "background-position": layers.map(at).join(", "),
    "background-repeat": layers.map(() => "repeat-y").join(", "),
  }
}

function rule(selector: string, declarations: Record<string, string>): string {
  return `${selector} {\n${Object.entries(declarations)
    .map(([name, entry]) => `  ${name}: ${entry};`)
    .join("\n")}\n}`
}

// The style sheet of the options that plain CSS cannot hold: the page
// rulers and the "Max number of lines" of the rich editor guides. An empty
// text at the defaults, so the page gets no sheet. The rules are for the
// screen only, because a print shows no guides.
export function guideStyleSheet(value: IndentGuides): string {
  if (!value.on) return ""
  const rules: string[] = []
  if (value.mode === "rulers") {
    // WHY `1ch` in CodeMirror: its font is the code font, where a space is
    // as wide as a digit. Unit 30B: no ruler touches the first letter of a
    // line that starts on a step (the line at the text edge touched each
    // paragraph). In CodeMirror each ruler sits in the middle of the space
    // before its step. In the rich editor each ruler sits in the middle of
    // the gap between a list marker and its text (`--x-marker-gap`), so it
    // touches neither. The lines of the rich editor are the background of
    // a box that starts at the first ruler, so the box moves left, because
    // a background that starts left of its box would not show.
    rules.push(rule("html.x-guides-rulers .cm-line", { ...rulerBackground(value.max, `${value.step}ch`, value.width, value.style, "0.5ch"), "background-origin": "content-box" }))
    rules.push(
      rule("html.x-guides-rulers #editor-root .milkdown .ProseMirror::before", {
        ...rulerBackground(value.max, "var(--x-guide-unit, 1.5em)", value.width, value.style),
        left: `calc(var(--x-text-inset, 5.5rem) - ${value.width / 2}px - var(--x-marker-gap, 0.3em) / 2)`,
      }),
    )
  } else if (value.max !== null) {
    // A guide with `max` or more guide owners around it is line `max + 1`
    // or more from the left. WHY `!important`: the rules that draw a guide
    // have long selectors, and this rule must win over each of them.
    const prefix = `#editor-root .ProseMirror ${Array.from({ length: value.max }, () => GUIDE_OWNER).join(" ")}`
    rules.push(`${prefix} :is(.content-dom > ul, .content-dom > ol)::before,\n${prefix} .x-toggle::after {\n  display: none !important;\n}`)
  }
  return rules.length === 0 ? "" : `@media screen {\n${rules.join("\n\n")}\n}`
}
