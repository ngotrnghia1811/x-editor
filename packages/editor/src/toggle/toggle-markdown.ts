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

export const TOGGLE_MDAST_TYPE = "xToggle"

// The part of an mdast node that this module reads and writes.
export interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  title?: string
}

const OPEN = /^<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*$/i
const OPEN_AND_CLOSE = /^<details(?:\s[^>]*)?>\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*<\/details>\s*$/i
const CLOSE = /^<\/details>\s*$/i
const OPEN_ONLY = /^<details(?:\s[^>]*)?>\s*$/i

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

// The first lines of a toggle block in the Markdown.
export function toggleOpening(title: string): string {
  return `<details>\n<summary>${escapeSummary(title)}</summary>`
}

export const TOGGLE_CLOSING = "</details>"

// The whole Markdown of one toggle block, from its title and the Markdown
// of its body (empty for an empty body).
export function toggleMarkdown(title: string, body: string): string {
  const inner = body.replace(/^\n+|\n+$/g, "")
  return inner.length > 0 ? `${toggleOpening(title)}\n\n${inner}\n\n${TOGGLE_CLOSING}` : `${toggleOpening(title)}\n\n${TOGGLE_CLOSING}`
}

// The HTML of a node: an `html` node, or a paragraph that holds one `html`
// node and nothing else. WHY the paragraph: Milkdown wraps an HTML block at
// the top level in a paragraph (`remarkHtmlTransformer` of
// `@milkdown/preset-commonmark`), and the plugins run in an order that this
// module does not control.
function htmlOf(node: MdNode): string | null {
  if (node.type === "html" && typeof node.value === "string") return node.value
  if (node.type === "paragraph" && node.children?.length === 1) {
    const only = node.children[0] as MdNode
    if (only.type === "html" && typeof only.value === "string") return only.value
  }
  return null
}

type Mark = { kind: "open"; title: string } | { kind: "whole"; title: string } | { kind: "close" } | null

function markOf(node: MdNode): Mark {
  const html = htmlOf(node)
  if (html === null) return null
  const trimmed = html.trim()
  const whole = OPEN_AND_CLOSE.exec(trimmed)
  if (whole) return { kind: "whole", title: summaryText(whole[1] ?? "") }
  const open = OPEN.exec(trimmed)
  if (open) return { kind: "open", title: summaryText(open[1] ?? "") }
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

function wrapChildren(children: readonly MdNode[]): MdNode[] {
  const result: MdNode[] = []
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index] as MdNode
    const mark = markOf(child)
    if (mark?.kind === "whole") {
      result.push({ type: TOGGLE_MDAST_TYPE, title: mark.title, children: [] })
      continue
    }
    if (mark?.kind === "open") {
      const end = closingIndex(children, index)
      if (end >= 0) {
        result.push({ type: TOGGLE_MDAST_TYPE, title: mark.title, children: wrapChildren(children.slice(index + 1, end)) })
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
  return toggleMarkdown(toggle.title ?? "", body)
}
