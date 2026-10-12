// Unit 28C: the "Page setup" of Settings, the parts with no DOM, so
// `tests/page-setup-logic.test.ts` runs them under plain Node. The user
// chose one setup for each machine, for all documents, like the Left margin
// option. `page-setup.ts` stores it and applies it to the page.
//
// The rule of the defaults: a field at its default sets nothing on the
// page. So the page with every field at its default looks exactly as it did
// before this unit, and "Reset all" gives that look back.

export const PAGE_SETUP_STORAGE_KEY = "x-editor.page-setup"

export type PageSetupField = "pageWidth" | "sideMargin" | "fontSize" | "lineSpacing" | "paragraphSpacing" | "letterSpacing" | "markerGap"

export interface PageSetupFieldSpec {
  readonly field: PageSetupField
  readonly label: string
  readonly min: number
  readonly max: number
  readonly step: number
  // The value of today's look. Null for a field whose default comes from
  // the theme of the open document (the font size and the line spacing).
  readonly fallback: number | null
  // The value in words, for example "840 px".
  format(value: number): string
  // The hint under the field.
  readonly hint: string
}

const px = (value: number): string => `${Math.round(value)} px`

export const PAGE_SETUP_FIELDS: readonly PageSetupFieldSpec[] = [
  {
    field: "pageWidth",
    label: "Page width",
    min: 560,
    max: 1400,
    step: 20,
    fallback: 840,
    format: px,
    hint: "The widest the text column gets. A narrower window uses its own width.",
  },
  {
    field: "sideMargin",
    label: "Side margins",
    min: 0,
    max: 96,
    step: 4,
    fallback: 16,
    format: px,
    hint: "The space left and right of the page. A narrow window uses at most 8% of its width for each side.",
  },
  {
    field: "fontSize",
    label: "Font size",
    min: 12,
    max: 24,
    step: 1,
    fallback: null,
    format: px,
    hint: "The size of the body text. The headings, the title, and the Markdown source follow it. The default is the size of the theme.",
  },
  {
    field: "lineSpacing",
    label: "Line spacing",
    min: 1,
    max: 2.4,
    step: 0.05,
    fallback: null,
    format: (value) => value.toFixed(2),
    hint: "The height of a line, as a multiple of the font size. The default is the line spacing of the theme.",
  },
  {
    field: "paragraphSpacing",
    label: "Paragraph spacing",
    min: 0,
    max: 24,
    step: 1,
    fallback: 4,
    format: px,
    hint: "The space above and below each paragraph of the page.",
  },
  {
    field: "letterSpacing",
    label: "Letter spacing",
    min: -0.05,
    max: 0.2,
    step: 0.01,
    fallback: 0,
    format: (value) => `${value.toFixed(2)} em`,
    hint: "The space between the letters of the text, as a part of the font size.",
  },
  // Unit 31A: the user chose a slider for the gap of 30A (0.3em, about one
  // space) on 2026-10-08. The range goes from a thin gap to about three
  // spaces, in steps of half a tenth of the font size. WHY not below 0.2em:
  // in "Page rulers" a ruler of 1 px stands in the middle of the gap, and
  // at 0.1em it came 0.25 px from the first letter of a list item.
  {
    field: "markerGap",
    label: "Marker gap",
    min: 0.2,
    max: 1,
    step: 0.05,
    fallback: 0.3,
    format: (value) => `${value.toFixed(2)} em`,
    hint: "The space between the marker of a list item (a dot, a number, or a checkbox) or the arrow of a toggle and its text.",
  },
]

export type PageSetup = Partial<Record<PageSetupField, number>> & {
  // "Full width" of the page width: the text column takes the whole width
  // of the window.
  fullWidth?: boolean
}

export function fieldSpec(field: PageSetupField): PageSetupFieldSpec {
  const spec = PAGE_SETUP_FIELDS.find((candidate) => candidate.field === field)
  if (!spec) throw new Error(`Unknown page setup field "${field}".`)
  return spec
}

// A value in the range of the field, on its step. NaN gives null.
export function clampField(field: PageSetupField, value: number): number | null {
  if (!Number.isFinite(value)) return null
  const spec = fieldSpec(field)
  const clamped = Math.min(spec.max, Math.max(spec.min, value))
  const stepped = spec.min + Math.round((clamped - spec.min) / spec.step) * spec.step
  // Two decimals stop a float error, for example 1.2000000000000002.
  return Math.round(Math.min(spec.max, stepped) * 100) / 100
}

// The setup with only the fields that differ from their default. A value
// equal to a fixed default goes away, so the stored text stays short and
// the page sets nothing for it.
export function normalizePageSetup(setup: PageSetup): PageSetup {
  const next: PageSetup = {}
  for (const spec of PAGE_SETUP_FIELDS) {
    const raw = setup[spec.field]
    if (raw === undefined) continue
    const value = clampField(spec.field, raw)
    if (value === null || value === spec.fallback) continue
    next[spec.field] = value
  }
  if (setup.fullWidth === true) next.fullWidth = true
  return next
}

// Blocked or broken storage only means the defaults.
export function parseStoredPageSetup(raw: string | null): PageSetup {
  if (raw === null) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {}
    const record = value as Record<string, unknown>
    const setup: PageSetup = {}
    for (const spec of PAGE_SETUP_FIELDS) {
      const entry = record[spec.field]
      if (typeof entry === "number") setup[spec.field] = entry
    }
    if (record["fullWidth"] === true) setup.fullWidth = true
    return normalizePageSetup(setup)
  } catch {
    return {}
  }
}

// The stored text, or null for the defaults (the key goes away).
export function serializePageSetup(setup: PageSetup): string | null {
  const normal = normalizePageSetup(setup)
  return Object.keys(normal).length === 0 ? null : JSON.stringify(normal)
}

export function isDefaultPageSetup(setup: PageSetup): boolean {
  return Object.keys(normalizePageSetup(setup)).length === 0
}

// What the page gets: CSS custom properties on `<html>`, and a class on
// `<html>` for each field that is set (`page-setup.css` reads them).
export interface PageSetupStyle {
  readonly properties: Readonly<Record<string, string>>
  readonly classes: readonly string[]
}

// Every property and class that `pageSetupStyle` can set, so the page can
// take away the ones of an older setup.
export const PAGE_SETUP_PROPERTIES = ["--x-page-width", "--x-side-margin", "--x-font-size", "--x-line-height", "--x-paragraph-spacing", "--x-letter-spacing", "--x-page-marker-gap"] as const
export const PAGE_SETUP_CLASSES = ["x-page-width", "x-page-side-margin", "x-page-paragraph-spacing", "x-page-letter-spacing", "x-page-marker-gap"] as const

export function pageSetupStyle(setup: PageSetup): PageSetupStyle {
  const normal = normalizePageSetup(setup)
  const properties: Record<string, string> = {}
  const classes: string[] = []
  if (normal.fullWidth) {
    properties["--x-page-width"] = "none"
    classes.push("x-page-width")
  } else if (normal.pageWidth !== undefined) {
    properties["--x-page-width"] = `${normal.pageWidth}px`
    classes.push("x-page-width")
  }
  if (normal.sideMargin !== undefined) {
    properties["--x-side-margin"] = `${normal.sideMargin}px`
    classes.push("x-page-side-margin")
  }
  // WHY the theme properties themselves: the headings, the title, the line
  // numbers, and the Markdown source read them, so they all follow.
  if (normal.fontSize !== undefined) properties["--x-font-size"] = `${normal.fontSize}px`
  if (normal.lineSpacing !== undefined) properties["--x-line-height"] = String(normal.lineSpacing)
  if (normal.paragraphSpacing !== undefined) {
    properties["--x-paragraph-spacing"] = `${normal.paragraphSpacing}px`
    classes.push("x-page-paragraph-spacing")
  }
  if (normal.letterSpacing !== undefined) {
    properties["--x-letter-spacing"] = `${normal.letterSpacing}em`
    classes.push("x-page-letter-spacing")
  }
  // WHY a property of its own: the list rules of `style.css` set
  // `--x-marker-gap` on `.milkdown`, nearer to the text than `<html>`.
  // The class rule of `page-setup.css` copies this value there.
  if (normal.markerGap !== undefined) {
    properties["--x-page-marker-gap"] = `${normal.markerGap}em`
    classes.push("x-page-marker-gap")
  }
  return { properties, classes }
}
