// Unit 28C: the Markdown form of the toggle block. No DOM and no editor
// here, so `tests/toggle-markdown.test.ts` runs it under plain Node.
//
// The form is the HTML element `<details>` of GitHub, so the file reads well
// in other Markdown tools:
//
//   <details>
//   <summary>Title</summary>
//
//   body Markdown
//
//   </details>
//
// CommonMark reads "<details>" and "</details>" as HTML blocks that end at
// a blank line. The body between them is normal Markdown. The parse keeps
// the two HTML blocks and the body, and `wrapToggles` below turns them into
// one `xToggle` node of the syntax tree (mdast), which the node schema of
// the toggle block reads (`toggle-schema.ts`).
//
// Unit 32A: a toggle with a background colour (user choice "Details tag
// plus text span") opens with the same CSS property as a colour span:
//
//   <details style="background-color: yellow">
//   <summary>Title</summary>
//
// Typora and Obsidian draw one box around the title and the body. The name
// is one of the 9 names of `markdown/color-logic.ts`, in the one form that
// `parseColorOpenTag` reads for a span. A `<details>` with any other
// attribute or style loads as a toggle with no colour, as before.

import { COLOR_CSS_PROPERTY, isColorName, type ColorName } from "../markdown/color-logic"

export const TOGGLE_MDAST_TYPE = "xToggle"

// The part of an mdast node that this module reads and writes.
export interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  title?: string
  // Unit 32A: one of the 9 names, or absent.
  color?: string
}

const OPEN = /^<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*$/i
const OPEN_AND_CLOSE = /^<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*<\/details>\s*$/i
const CLOSE = /^<\/details>\s*$/i
const OPEN_ONLY = /^<details(?:\s[^>]*)?>\s*$/i

// The one form of the colour that x-editor reads on `<details>`: the
// written form, with any spaces around the parts and a semicolon at the end
// as the span allows. The name must be in lower case.
const DETAILS_TAG = /^<details(?:\s[^>]*)?>/i
const DETAILS_COLOR_TAG = /^<details\s+style\s*=\s*"\s*background-color\s*:\s*([a-z]+)\s*;?\s*"\s*>$/

// The colour of the `<details>` start tag in `html`, or null.
export function detailsColor(html: string): ColorName | null {
  const tag = DETAILS_TAG.exec(html.trim())?.[0]
  if (!tag) return null
  const name = DETAILS_COLOR_TAG.exec(tag)?.[1] ?? ""
  return isColorName(name) ? name : null
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

// The plain text of the HTML inside `<summary>`: no tags, the entities
// read, and the white space of one line.
export function summaryText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCodePoint(Number.parseInt(name.slice(2), 16) || 0x20)
      if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10) || 0x20)
      return ENTITIES[name.toLowerCase()] ?? whole
    })
    .replace(/\s+/g, " ")
    .trim()
}

// The title as the HTML text of `<summary>`.
export function escapeSummary(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// The `<details>` start tag of a toggle block.
export function detailsOpenTag(color?: string | null): string {
  return color && isColorName(color) ? `<details style="${COLOR_CSS_PROPERTY.background}: ${color}">` : "<details>"
}

// The first lines of a toggle block in the Markdown.
export function toggleOpening(title: string, color?: string | null): string {
  return `${detailsOpenTag(color)}\n<summary>${escapeSummary(title)}</summary>`
}

export const TOGGLE_CLOSING = "</details>"

// The whole Markdown of one toggle block, from its title and the Markdown
// of its body (empty for an empty body).
export function toggleMarkdown(title: string, body: string, color?: string | null): string {
  const inner = body.replace(/^\n+|\n+$/g, "")
  const opening = toggleOpening(title, color)
  return inner.length > 0 ? `${opening}\n\n${inner}\n\n${TOGGLE_CLOSING}` : `${opening}\n\n${TOGGLE_CLOSING}`
}

// The HTML of a node: an `html` node, or a paragraph that holds one `html`
// node and nothing else. WHY the paragraph: Milkdown wraps an HTML block at
// the top level in a paragraph (`remarkHtmlTransformer` of
// `@milkdown/preset-commonmark`), and the plugins run in an order that this
// module does not control.
export function htmlOf(node: MdNode): string | null {
  if (node.type === "html" && typeof node.value === "string") return node.value
  if (node.type === "paragraph" && node.children?.length === 1) {
    const only = node.children[0] as MdNode
    if (only.type === "html" && typeof only.value === "string") return only.value
  }
  return null
}

type Mark = { kind: "open"; title: string; color: ColorName | null } | { kind: "whole"; title: string; color: ColorName | null } | { kind: "close" } | null

function markOf(node: MdNode): Mark {
  const html = htmlOf(node)
  if (html === null) return null
  const trimmed = html.trim()
  const whole = OPEN_AND_CLOSE.exec(trimmed)
  if (whole) return { kind: "whole", title: summaryText(whole[1] ?? ""), color: detailsColor(trimmed) }
  const open = OPEN.exec(trimmed)
  if (open) return { kind: "open", title: summaryText(open[1] ?? ""), color: detailsColor(trimmed) }
  if (CLOSE.test(trimmed)) return { kind: "close" }
  return null
}

// The index of the `</details>` that closes the `<details>` at `start`, or
// -1. A nested toggle counts.
function closingIndex(children: readonly MdNode[], start: number): number {
  let depth = 0
  for (let index = start + 1; index < children.length; index += 1) {
    const mark = markOf(children[index] as MdNode)
    if (mark?.kind === "open") depth += 1
    else if (mark?.kind === "close") {
      if (depth === 0) return index
      depth -= 1
    }
  }
  return -1
}

function toggleNode(title: string, color: ColorName | null, children: MdNode[]): MdNode {
  return color ? { type: TOGGLE_MDAST_TYPE, title, color, children } : { type: TOGGLE_MDAST_TYPE, title, children }
}

function wrapChildren(children: readonly MdNode[]): MdNode[] {
  const result: MdNode[] = []
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index] as MdNode
    const mark = markOf(child)
    if (mark?.kind === "whole") {
      result.push(toggleNode(mark.title, mark.color, []))
      continue
    }
    if (mark?.kind === "open") {
      const end = closingIndex(children, index)
      if (end >= 0) {
        result.push(toggleNode(mark.title, mark.color, wrapChildren(children.slice(index + 1, end))))
        index = end
        continue
      }
    }
    if (child.children && child.type !== TOGGLE_MDAST_TYPE) child.children = wrapChildren(child.children)
    result.push(child)
  }
  return result
}

// The remark transform: every `<details><summary>…</summary>` with its
// `</details>` in the same parent becomes one `xToggle` node. A
// `<details>` with no `</details>`, or with no `<summary>` on its first
// lines, stays HTML.
export function wrapToggles(tree: MdNode): MdNode {
  if (tree.children) tree.children = wrapChildren(tree.children)
  return tree
}

// True for the first line of a `<details>` with no `<summary>`, for a note.
export function isBareDetails(html: string): boolean {
  return OPEN_ONLY.test(html.trim())
}

// The part of the state of `mdast-util-to-markdown` that the handler uses.
export interface FlowState {
  containerFlow(parent: unknown, info: unknown): string
}

// The handler of `xToggle` for remark-stringify (`mdast-util-to-markdown`,
// `Handle`). The types stay loose, so this module needs no type package.
export function toggleHandler(node: unknown, _parent: unknown, state: unknown, info: unknown): string {
  const toggle = node as MdNode
  const children = toggle.children ?? []
  const body = children.length > 0 ? (state as FlowState).containerFlow(toggle, info) : ""
  return toggleMarkdown(toggle.title ?? "", body, toggle.color)
}
