// Unit 37D: the KaTeX markup text as web tree nodes.
//
// `katex.renderToString` returns an HTML string. The Web view never puts a
// string like that into the page. This small reader turns the string into
// `WebNode` values, so the tree allowlist (`web-math-allow.ts`) checks each
// tag, attribute and style value. The reader knows only what KaTeX writes:
// tags with quoted attributes, text with five entities, and self closing
// tags. It throws on anything else, and the caller shows the error text.
import type { WebElement, WebNode } from "./web-tree"

// A deep formula still stays far below this. The limit stops a loop.
const MAX_DEPTH = 300

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#x27;": "'",
}

export function unescapeKatexText(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity] ?? entity)
}

// One tag: `<span class="a" style="b">`, `</span>`, or `<path d="c"/>`.
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?:\s+[^\s"'=<>/`]+="[^"<>]*")*)\s*(\/?)>/y
const ATTRIBUTE = /\s+([^\s"'=<>/`]+)="([^"<>]*)"/g

function readAttributes(text: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const match of text.matchAll(ATTRIBUTE)) attrs[match[1] as string] = unescapeKatexText(match[2] as string)
  return attrs
}

export function parseKatexMarkup(html: string): WebNode[] {
  const root: WebNode[] = []
  const stack: WebElement[] = []
  const current = (): WebNode[] => {
    const top = stack[stack.length - 1]
    if (top === undefined) return root
    top.children ??= []
    return top.children
  }
  let index = 0
  while (index < html.length) {
    const open = html.indexOf("<", index)
    const textEnd = open < 0 ? html.length : open
    if (textEnd > index) current().push(unescapeKatexText(html.slice(index, textEnd)))
    if (open < 0) break
    TAG.lastIndex = open
    const match = TAG.exec(html)
    if (match === null) throw new Error("The formula markup has a tag that the reader does not know.")
    index = TAG.lastIndex
    const closing = match[1] === "/"
    const tag = (match[2] as string).toLowerCase()
    if (closing) {
      const top = stack.pop()
      if (top === undefined || top.tag !== tag) throw new Error("The formula markup has a closing tag with no opening tag.")
      continue
    }
    const element: WebElement = { tag, attrs: readAttributes(match[3] as string), children: [] }
    current().push(element)
    if (match[4] === "/") continue
    if (stack.length >= MAX_DEPTH) throw new Error("The formula markup is nested too deep.")
    stack.push(element)
  }
  if (stack.length > 0) throw new Error("The formula markup ends inside a tag.")
  return root
}
