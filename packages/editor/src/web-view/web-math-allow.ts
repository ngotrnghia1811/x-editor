// Unit 37D: the allowlist for the markup of a formula.
//
// KaTeX draws a formula with many `span` elements that carry an inline style,
// plus an `svg` with `path` and `line` for roots, arrows and braces. The
// normal allowlist of `web-tree.ts` refuses all of that, so the sub tree of a
// formula has its own, stricter list here. Only the wrapper that
// `web-math.ts` makes can open this list (the `katex` flag of `WebElement`).
// Text of the document never sets that flag.

// The tags of a formula and the attributes that each may carry, besides
// `class`. The names use the case that the markup needs (`viewBox`).
export const MATH_TAGS: Readonly<Record<string, readonly string[]>> = {
  span: ["style", "aria-hidden"],
  svg: ["width", "height", "viewBox", "preserveAspectRatio", "style"],
  path: ["d"],
  line: ["x1", "y1", "x2", "y2", "stroke-width"],
}

// A length such as `0.4306em`, `-3em`, `100%`, or `400000`.
const DIMENSION = /^-?(?:\d{1,7}(?:\.\d{1,8})?|\.\d{1,8})(?:em|ex|px|pt|%)?$/
const NUMBER = "-?\\d{1,9}(?:\\.\\d{1,8})?"
const VIEW_BOX = new RegExp(`^${NUMBER} ${NUMBER} \\d{1,9}(?:\\.\\d{1,8})? \\d{1,9}(?:\\.\\d{1,8})?$`)
const ASPECT_RATIO = /^[A-Za-z]{2,10}(?: (?:meet|slice))?$/
// The commands of a path. A path of KaTeX has line breaks inside.
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]{1,20000}$/
const COLOR = /^(?:#[0-9A-Fa-f]{3,8}|[A-Za-z]{3,20})$/
const MAX_STYLE_LENGTH = 2000

const DIMENSION_PROPERTIES = new Set([
  "height",
  "width",
  "min-width",
  "top",
  "bottom",
  "left",
  "right",
  "vertical-align",
  "margin-left",
  "margin-right",
  "margin-top",
  "margin-bottom",
  "padding-left",
  "padding-right",
  "border-width",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
])
const COLOR_PROPERTIES = new Set(["color", "background-color", "border-color"])
const BORDER_STYLE_PROPERTIES = new Set(["border-style", "border-top-style", "border-right-style", "border-bottom-style", "border-left-style"])

function isDimension(value: string): boolean {
  return DIMENSION.test(value)
}

function isMargin(value: string): boolean {
  const parts = value.split(" ")
  return parts.length >= 1 && parts.length <= 4 && parts.every(isDimension)
}

function allowedDeclaration(property: string, value: string): boolean {
  if (DIMENSION_PROPERTIES.has(property)) return isDimension(value)
  if (property === "margin") return isMargin(value)
  if (COLOR_PROPERTIES.has(property)) return COLOR.test(value)
  if (BORDER_STYLE_PROPERTIES.has(property)) return value === "solid"
  if (property === "position") return value === "relative"
  return false
}

// The style text that a formula may carry, or null. Each declaration passes
// on its own. A declaration that is not on the list is dropped, so a value
// such as `url(...)` or `expression(...)` never reaches the page.
export function sanitizeMathStyle(value: string): string | null {
  if (value.length > MAX_STYLE_LENGTH) return null
  const kept: string[] = []
  for (const part of value.split(";")) {
    const colon = part.indexOf(":")
    if (colon < 0) continue
    const property = part.slice(0, colon).trim().toLowerCase()
    const text = part.slice(colon + 1).trim().replace(/\s+/g, " ")
    if (allowedDeclaration(property, text)) kept.push(`${property}:${text}`)
  }
  return kept.length === 0 ? null : `${kept.join(";")};`
}

// The canonical name of attribute `lower` on `tag`, or null when the list
// does not name it. `class` is not in the list. The caller checks it.
export function mathAttributeName(tag: string, lower: string): string | null {
  const names = MATH_TAGS[tag]
  if (names === undefined) return null
  return names.find((name) => name.toLowerCase() === lower) ?? null
}

// The value of one attribute of a formula, or null when it is refused.
export function cleanMathAttribute(name: string, value: string): string | null {
  switch (name) {
    case "style":
      return sanitizeMathStyle(value)
    case "aria-hidden":
      return value === "true" ? value : null
    case "width":
    case "height":
    case "x1":
    case "y1":
    case "x2":
    case "y2":
    case "stroke-width":
      return isDimension(value) ? value : null
    case "viewBox":
      return VIEW_BOX.test(value) ? value : null
    case "preserveAspectRatio":
      return ASPECT_RATIO.test(value) ? value : null
    case "d":
      return PATH_DATA.test(value) ? value : null
    default:
      return null
  }
}

// The longest label of a formula. It equals the longest formula source that
// `web-math.ts` draws.
export const MAX_FORMULA_LABEL = 20_000

// The two attributes of a formula wrapper that give a screen reader the text
// of the formula (unit 37D, Q-A 28.3). The role is only `math`. The label is
// the LaTeX source. The serializer and `setAttribute` escape it, so any text
// is safe. Only the wrapper that carries the `katex` flag calls this.
export function cleanFormulaWrapperAttributes(attrs: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const clean: Record<string, string> = {}
  if (!attrs) return clean
  for (const [name, value] of Object.entries(attrs)) {
    const lower = name.toLowerCase()
    const text = String(value)
    if (lower === "role" && text === "math") clean.role = text
    if (lower === "aria-label" && text.length > 0 && text.length <= MAX_FORMULA_LABEL) clean["aria-label"] = text
  }
  return clean
}

// True for the tags that live in the SVG namespace. `buildDom` makes them
// with `createElementNS`.
export function isSvgTag(tag: string): boolean {
  return tag === "svg" || tag === "path" || tag === "line"
}
