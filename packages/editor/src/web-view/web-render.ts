// Unit 37A: Markdown to the Web view tree.
//
// The text of the document passes the same steps as the export of the
// editor: front matter off, the dialect of `markdown/pipeline.ts`, then the
// transforms of toggles, columns, colored text and `<img>` tags. A pure
// function turns the result into `web-tree.ts` nodes. Raw HTML that x-editor
// does not know shows as text. It never becomes markup.
import type { Root } from "mdast"
import { remark } from "remark"
import remarkGfm from "remark-gfm"
import { remarkHighlightMark } from "remark-highlight-mark"
import remarkMath from "remark-math"
import { effectiveWidths } from "../columns/columns-logic"
import { COLUMNS_MDAST_TYPE, COLUMN_MDAST_TYPE, wrapColumns } from "../columns/columns-markdown"
import { documentIdFromHref } from "../links/document-link"
import { wrapColorSpans } from "../markdown/color-logic"
import { extractFrontmatter } from "../markdown/frontmatter"
import { mathDollarRules } from "../markdown/math-markdown"
import { convertImgTags } from "../images/image-markdown"
import { TOGGLE_MDAST_TYPE } from "../toggle/toggle-markdown"
import { renderMathNode } from "./web-math"
import { isLocalPictureSrc, sanitizeNodes, sanitizeStyle, type WebElement, type WebNode } from "./web-tree"

// Unit 37D: `remark-math` parses `$x$` and `$$` blocks, and `mathDollarRules`
// (it must come after `remark-math`) applies the Pandoc dollar rules of the
// editor, so money such as `$5 and $10` stays text in this view too.
const processor = remark().use(remarkGfm).use(remarkHighlightMark).use(remarkMath).use(mathDollarRules)

interface Md {
  type: string
  value?: string
  children?: Md[]
  [key: string]: unknown
}

export interface WebRender {
  nodes: WebNode[]
  // The distinct paths of pictures that are files, in order of first use.
  pictures: string[]
}

interface Context {
  definitions: Map<string, { url: string; title: string | null }>
  slugs: Map<string, number>
  pictures: Set<string>
}

function el(tag: string, attrs: Record<string, string> | null, children: WebNode[] = []): WebElement {
  return { tag, attrs: attrs ?? {}, children }
}

function textOf(node: Md): string {
  if (typeof node.value === "string") return node.value
  return (node.children ?? []).map(textOf).join("")
}

const MARK_MAP = /[\u0300-\u036f]/g

// A heading id. WHY the accents go: the id pattern of the tree is ASCII, and
// a heading in Vietnamese must still get a readable address.
export function headingSlug(text: string): string {
  const plain = text
    .normalize("NFD")
    .replace(MARK_MAP, "")
    .replace(/[\u0111\u0110]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return plain === "" ? "section" : plain.slice(0, 80)
}

function uniqueSlug(context: Context, text: string): string {
  const base = headingSlug(text)
  const seen = context.slugs.get(base) ?? 0
  context.slugs.set(base, seen + 1)
  return seen === 0 ? base : `${base}-${seen + 1}`
}

const BREAK_TAG = /^<br\s*\/?>$/i
const SPAN_OPEN = /^<span(?:\s[^>]*)?>$/i
const SPAN_CLOSE = /^<\/span\s*>$/i
const FONT_SIZE_OPEN = /^<span\s+style\s*=\s*"\s*(font-size\s*:\s*[0-9.]+pt\s*;?)\s*"\s*>$/i

function htmlValue(node: Md | undefined): string | null {
  return node && node.type === "html" && typeof node.value === "string" ? node.value.trim() : null
}

// The index of the `</span>` that closes the span that opens at `start`.
function spanCloseIndex(nodes: readonly Md[], start: number): number {
  let depth = 0
  for (let index = start + 1; index < nodes.length; index += 1) {
    const html = htmlValue(nodes[index])
    if (html === null) continue
    if (SPAN_OPEN.test(html)) depth += 1
    else if (SPAN_CLOSE.test(html)) {
      if (depth === 0) return index
      depth -= 1
    }
  }
  return -1
}

function imageNode(node: Md, context: Context, url: string, title: string | null): WebElement {
  if (isLocalPictureSrc(url)) context.pictures.add(url)
  const attrs: Record<string, string> = { src: url, alt: typeof node.alt === "string" ? node.alt : "" }
  if (title) attrs.title = title
  if (typeof node.width === "number" && Number.isFinite(node.width)) attrs.style = `width: ${Math.round(node.width)}px`
  return el("img", attrs)
}

function inlineHtml(nodes: readonly Md[], index: number, context: Context): { out: WebNode[]; next: number } {
  const html = htmlValue(nodes[index]) ?? ""
  if (BREAK_TAG.test(html)) return { out: [el("br", null)], next: index }
  if (html.startsWith("<!--")) return { out: [], next: index }
  const font = FONT_SIZE_OPEN.exec(html)
  if (font) {
    const close = spanCloseIndex(nodes, index)
    const style = sanitizeStyle("span", (font[1] ?? "").replace(/\s*:\s*/, ": "))
    if (close !== -1 && style !== null) {
      return { out: [el("span", { style }, inline(nodes.slice(index + 1, close), context))], next: close }
    }
  }
  return { out: [String(nodes[index]?.value ?? "")], next: index }
}

function linkNode(node: Md, context: Context, url: string, title: string | null): WebElement {
  const children = inline(node.children ?? [], context)
  if (documentIdFromHref(url) !== null) return el("span", { class: "x-web-doc-link" }, children)
  const attrs: Record<string, string> = { href: url }
  if (title) attrs.title = title
  return el("a", attrs, children)
}

function inline(nodes: readonly Md[], context: Context): WebNode[] {
  const out: WebNode[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index] as Md
    switch (node.type) {
      case "text":
        out.push(String(node.value ?? ""))
        break
      case "emphasis":
        out.push(el("em", null, inline(node.children ?? [], context)))
        break
      case "strong":
        out.push(el("strong", null, inline(node.children ?? [], context)))
        break
      case "delete":
        out.push(el("del", null, inline(node.children ?? [], context)))
        break
      case "highlight":
        out.push(el("mark", null, inline(node.children ?? [], context)))
        break
      case "inlineCode":
        out.push(el("code", null, [String(node.value ?? "")]))
        break
      case "inlineMath":
        out.push(renderMathNode(String(node.value ?? ""), false))
        break
      case "break":
        out.push(el("br", null))
        break
      case "image":
        out.push(imageNode(node, context, String(node.url ?? ""), typeof node.title === "string" ? node.title : null))
        break
      case "imageReference": {
        const found = context.definitions.get(String(node.identifier ?? "").toLowerCase())
        out.push(found ? imageNode(node, context, found.url, found.title) : String(node.alt ?? ""))
        break
      }
      case "link":
        out.push(linkNode(node, context, String(node.url ?? ""), typeof node.title === "string" ? node.title : null))
        break
      case "linkReference": {
        const found = context.definitions.get(String(node.identifier ?? "").toLowerCase())
        if (found) out.push(linkNode(node, context, found.url, found.title))
        else out.push(...inline(node.children ?? [], context))
        break
      }
      case "footnoteReference":
        out.push(el("sup", null, [String(node.label ?? node.identifier ?? "")]))
        break
      case "xTextColor":
      case "xBackgroundColor": {
        const attr = node.type === "xTextColor" ? "data-text-color" : "data-background-color"
        out.push(el("span", { [attr]: String(node.color ?? "") }, inline(node.children ?? [], context)))
        break
      }
      // Unit 37B parses a size span into this node, so the html branch below never sees it.
      case "xFontSize": {
        const style = sanitizeStyle("span", `font-size: ${Math.round(Number(node.size) || 0)}pt`)
        const children = inline(node.children ?? [], context)
        out.push(...(style === null ? children : [el("span", { style }, children)]))
        break
      }
      case "html": {
        const result = inlineHtml(nodes, index, context)
        out.push(...result.out)
        index = result.next
        break
      }
      default:
        if (node.children) out.push(...inline(node.children, context))
        else if (typeof node.value === "string") out.push(node.value)
    }
  }
  return out
}

// The one picture of a paragraph that holds nothing else, with the link
// around it when there is one. Such a paragraph is a figure.
function lonePicture(node: Md): { image: Md; link: Md | null } | null {
  const children = (node.children ?? []).filter((child) => !(child.type === "text" && String(child.value ?? "").trim() === ""))
  if (children.length !== 1) return null
  const only = children[0] as Md
  if (only.type === "image") return { image: only, link: null }
  if (only.type === "link") {
    const inner = (only.children ?? []).filter((child) => !(child.type === "text" && String(child.value ?? "").trim() === ""))
    if (inner.length === 1 && (inner[0] as Md).type === "image") return { image: inner[0] as Md, link: only }
  }
  return null
}

function figureNode(image: Md, link: Md | null, context: Context): WebElement {
  const title = typeof image.title === "string" && image.title !== "" ? image.title : null
  const picture = imageNode(image, context, String(image.url ?? ""), null)
  const inside: WebNode[] = []
  if (link && documentIdFromHref(String(link.url ?? "")) === null) {
    const attrs: Record<string, string> = { href: String(link.url ?? "") }
    inside.push(el("a", attrs, [picture]))
  } else {
    inside.push(picture)
  }
  if (title) inside.push(el("figcaption", null, [title]))
  const attrs: Record<string, string> = { class: "x-web-figure" }
  if (typeof image.align === "string") attrs["data-align"] = image.align
  return el("figure", attrs, inside)
}

function blocks(nodes: readonly Md[], context: Context): WebNode[] {
  const out: WebNode[] = []
  for (const node of nodes) out.push(...block(node, context))
  return out
}

function listItem(node: Md, context: Context, tight: boolean): WebElement {
  const children: WebNode[] = []
  if (typeof node.checked === "boolean") {
    const attrs: Record<string, string> = { type: "checkbox", disabled: "" }
    if (node.checked) attrs.checked = ""
    children.push(el("input", attrs))
  }
  for (const child of node.children ?? []) {
    if (tight && child.type === "paragraph") children.push(...inline(child.children ?? [], context))
    else children.push(...block(child, context))
  }
  return el("li", typeof node.checked === "boolean" ? { class: "x-web-task" } : null, children)
}

function tableNode(node: Md, context: Context): WebElement {
  const aligns = Array.isArray(node.align) ? (node.align as (string | null)[]) : []
  const rows = (node.children ?? []).map((row, rowIndex) => {
    const cells = (row.children ?? []).map((cell, columnIndex) => {
      const align = aligns[columnIndex]
      const attrs = align === "left" || align === "center" || align === "right" ? { "data-align": align } : null
      return el(rowIndex === 0 ? "th" : "td", attrs, inline(cell.children ?? [], context))
    })
    return el("tr", null, cells)
  })
  const head = rows.slice(0, 1)
  const body = rows.slice(1)
  const parts: WebNode[] = [el("thead", null, head)]
  if (body.length > 0) parts.push(el("tbody", null, body))
  return el("table", null, parts)
}

function columnsNode(node: Md, context: Context): WebElement {
  const columns = (node.children ?? []).filter((child) => child.type === COLUMN_MDAST_TYPE)
  const widths = effectiveWidths(columns.map((column) => (typeof column.width === "number" ? column.width : null)))
  const template = widths.map((width) => `minmax(0, ${Number(width.toFixed(4))}fr)`).join(" ")
  const parts = columns.map((column) => el("div", { class: "x-web-column" }, blocks(column.children ?? [], context)))
  return el("div", { class: "x-web-columns", style: `grid-template-columns: ${template}` }, parts)
}

function block(node: Md, context: Context): WebNode[] {
  switch (node.type) {
    case "paragraph": {
      const lone = lonePicture(node)
      if (lone) return [figureNode(lone.image, lone.link, context)]
      const children = inline(node.children ?? [], context)
      return children.length === 0 ? [] : [el("p", null, children)]
    }
    case "heading": {
      const depth = Math.min(6, Math.max(1, Number(node.depth ?? 1)))
      return [el(`h${depth}`, { id: uniqueSlug(context, textOf(node)) }, inline(node.children ?? [], context))]
    }
    case "thematicBreak":
      return [el("hr", null)]
    case "blockquote":
      return [el("blockquote", null, blocks(node.children ?? [], context))]
    case "list": {
      const ordered = node.ordered === true
      const attrs: Record<string, string> | null = ordered && typeof node.start === "number" && node.start !== 1 ? { start: String(node.start) } : null
      const items = (node.children ?? []).map((item) => listItem(item, context, node.spread !== true && item.spread !== true))
      return [el(ordered ? "ol" : "ul", attrs, items)]
    }
    case "code": {
      const lang = typeof node.lang === "string" ? node.lang.split(/\s+/)[0] ?? "" : ""
      const cleaned = lang.replace(/[^A-Za-z0-9_-]+/g, "-")
      return [el("pre", null, [el("code", cleaned === "" ? null : { class: `language-${cleaned}` }, [String(node.value ?? "")])])]
    }
    case "math":
      return [renderMathNode(String(node.value ?? ""), true)]
    case "table":
      return [tableNode(node, context)]
    case "html": {
      const html = String(node.value ?? "").trim()
      if (html === "" || html.startsWith("<!--") || BREAK_TAG.test(html)) return []
      return [el("p", { class: "x-web-raw" }, [html])]
    }
    case "definition":
      return []
    case "footnoteDefinition":
      return [el("div", { class: "x-web-footnote" }, [el("sup", null, [String(node.label ?? node.identifier ?? "")]), ...blocks(node.children ?? [], context)])]
    case TOGGLE_MDAST_TYPE: {
      const attrs: Record<string, string> = { class: "x-web-toggle" }
      if (typeof node.color === "string" && node.color !== "") attrs["data-background-color"] = node.color
      // Unit 38J: a title with a heading level is a heading inside the summary.
      const level = typeof node.level === "number" && Number.isInteger(node.level) && node.level >= 1 && node.level <= 6 ? node.level : 0
      const title = String(node.title ?? "")
      const summary = level > 0 ? el("summary", null, [el(`h${level}`, { id: uniqueSlug(context, title) }, [title])]) : el("summary", null, [title])
      return [el("details", attrs, [summary, ...blocks(node.children ?? [], context)])]
    }
    case COLUMNS_MDAST_TYPE:
      return [columnsNode(node, context)]
    default:
      if (node.children) return blocks(node.children, context)
      return typeof node.value === "string" && node.value !== "" ? [el("p", null, [node.value])] : []
  }
}

function collectDefinitions(node: Md, context: Context): void {
  if (node.type === "definition" && typeof node.identifier === "string" && typeof node.url === "string") {
    context.definitions.set(node.identifier.toLowerCase(), { url: node.url, title: typeof node.title === "string" ? node.title : null })
  }
  for (const child of node.children ?? []) collectDefinitions(child, context)
}

// The Web view tree of one document. The text may start with front matter.
export function renderWebMarkdown(markdown: string): WebRender {
  const { body } = extractFrontmatter(markdown)
  const root = processor.parse(body) as Root
  const tree = convertImgTags(wrapColorSpans(wrapColumns(root as unknown as Md))) as unknown as Md
  const context: Context = { definitions: new Map(), slugs: new Map(), pictures: new Set() }
  collectDefinitions(tree, context)
  const nodes = sanitizeNodes(blocks(tree.children ?? [], context))
  return { nodes, pictures: [...context.pictures] }
}
