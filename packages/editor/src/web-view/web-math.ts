// Unit 37D: a formula of the document as a Web view node.
//
// The same KaTeX that Crepe bundles draws the formula, in the text form of
// `renderToString`. `katex-markup.ts` reads that text into nodes, and the
// tree allowlist checks them. A bad formula shows the KaTeX error text and
// never stops the page.
import { ParseError, renderToString } from "katex"
import { parseKatexMarkup } from "./katex-markup"
import type { WebElement } from "./web-tree"

// A formula of a note is far shorter. The limits keep one hostile formula
// from filling the page.
export const MAX_FORMULA_CHARS = 20_000
export const MAX_FORMULA_MARKUP_CHARS = 1_000_000

// WHY these options: `trust: false` keeps `\href`, `\url`, `\includegraphics`,
// and `\html*` as error colored text, so a formula makes no link, no picture,
// and no class. `maxSize` and `maxExpand` stop a huge box and a macro loop.
// `strict: "ignore"` keeps the console quiet. `output: "html"` leaves out the
// MathML copy, because the tree allowlist knows no MathML tag.
export const KATEX_OPTIONS = {
  throwOnError: true,
  trust: false,
  strict: "ignore",
  output: "html",
  maxSize: 50,
  maxExpand: 1000,
} as const

function errorNode(message: string, display: boolean): WebElement {
  return { tag: display ? "div" : "span", attrs: { class: "x-web-math-error" }, children: [message] }
}

// The error text for a formula that KaTeX refused.
export function mathErrorMessage(error: unknown): string {
  if (error instanceof ParseError) return error.message
  if (error instanceof Error && error.message !== "") return error.message
  return "KaTeX could not draw this formula."
}

// The node for the formula `tex`. `display` is true for a block formula
// (`$$` on its own lines) and false for one inside a line. The wrapper has
// the `katex` flag, so its sub tree passes the allowlist of `web-math-allow.ts`.
export function renderMathNode(tex: string, display: boolean): WebElement {
  if (tex.length > MAX_FORMULA_CHARS) return errorNode(`This formula is longer than ${MAX_FORMULA_CHARS} characters.`, display)
  try {
    const html = renderToString(tex, { ...KATEX_OPTIONS, displayMode: display })
    if (html.length > MAX_FORMULA_MARKUP_CHARS) return errorNode("This formula is too large to show.", display)
    // WHY `role="math"` and the source as the label: the drawn formula is
    // `aria-hidden` letters in many spans, so a screen reader would read
    // nothing. The LaTeX source is the text version (Q-A 27.3).
    return {
      tag: display ? "div" : "span",
      attrs: { class: display ? "x-web-math-block" : "x-web-math", role: "math", "aria-label": tex },
      children: parseKatexMarkup(html),
      katex: true,
    }
  } catch (error) {
    return errorNode(mathErrorMessage(error), display)
  }
}
