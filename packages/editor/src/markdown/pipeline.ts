import type { Root } from "mdast"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { remarkHighlightMark } from "remark-highlight-mark"
import { applyFrontmatter, extractFrontmatter, type FrontmatterExtras } from "./frontmatter"
import { stripTrailingParagraphBreak } from "./normalize-trailing-break"

// The standalone round-trip pipeline behind the idempotency test in section
// 4.4. It shares the same plugin set Milkdown wires into its own internal
// remark instance for the `==highlight==` mark, so both layers agree on one
// Markdown dialect. This processor is configured once and reused, because
// `.use()` after the first parse or stringify call would have no effect.
const processor = remark().use(remarkGfm).use(remarkHighlightMark).use(stripTrailingParagraphBreak)

export interface ParsedDocument {
  theme: string | null
  tree: Root
  // Optional so a caller that builds one of these by hand, for example a
  // test that only needs a bare tree, still type checks with no
  // frontmatter shape to carry. `serializeMarkdown` treats a missing
  // value the same as an empty one.
  extras?: FrontmatterExtras
}

export function parseMarkdown(source: string): ParsedDocument {
  const { theme, body, extras } = extractFrontmatter(source)
  const tree = processor.parse(body)
  return { theme, tree, extras }
}

// Normalisation runs here, not in `parseMarkdown`, because the trailing
// break defect in section 4.3 comes from the live ProseMirror editor, not
// from parsing existing Markdown text. Running the fix at serialise time
// covers a tree from any source, not only trees this pipeline parsed itself.
export function serializeMarkdown(document: ParsedDocument): string {
  const normalized = processor.runSync(document.tree) as Root
  const body = String(processor.stringify(normalized))
  return applyFrontmatter(document.theme, body, document.extras)
}
