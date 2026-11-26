// Unit 37A: the small HTML tree behind the Web view and Export HTML.
//
// The renderer (`web-render.ts`) turns Markdown into this tree. Two writers
// read it: `serializeNodes` makes the text of the exported page, and
// `buildDom` makes the nodes of the Web view in the app. WHY a tree and not
// an HTML string: no raw HTML of the document reaches the page. Each tag,
// attribute and address passes the allowlist below, in this one file, for
// both writers. A tag or attribute that the list does not name is dropped.
import { COLOR_NAMES } from "../markdown/color-logic"
import { cleanFormulaWrapperAttributes, cleanMathAttribute, isSvgTag, mathAttributeName, MATH_TAGS } from "./web-math-allow"

export interface WebElement {
  tag: string
  attrs?: Record<string, string>
  children?: WebNode[]
  // Unit 37D: true on the one wrapper (`span` or `div`) that `web-math.ts`
  // makes for a formula. The sub tree of that wrapper passes the KaTeX
  // allowlist of `web-math-allow.ts`, not the list of the page. The text of a
  // document can never set this flag, because the renderer sets it in code.
  katex?: true
}

export type WebNode = string | WebElement

const VOID_TAGS = new Set(["br", "hr", "img", "input"])

// A tag that is dropped with its content: the content is not text of the
// page. Any other unknown tag keeps its children.
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "frame", "frameset"])

const GLOBAL_ATTRS = ["class", "id"] as const

// The tags of the page and the attributes that each may carry, besides
// `class` and `id`.
export const ALLOWED_TAGS: Readonly<Record<string, readonly string[]>> = {
  p: [],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  ul: [],
  ol: ["start"],
  li: [],
  blockquote: [],
  pre: [],
  code: [],
  em: [],
  strong: [],
  del: [],
  mark: [],
  sup: [],
  span: ["style", "data-text-color", "data-background-color"],
  a: ["href", "title"],
  img: ["src", "alt", "title", "style"],
  figure: ["data-align"],
  figcaption: [],
  hr: [],
  br: [],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  th: ["data-align"],
  td: ["data-align"],
  details: ["data-background-color"],
  summary: [],
  div: ["style"],
  input: ["type", "disabled", "checked"],
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,120}$/
const CLASS_PATTERN = /^[A-Za-z0-9_ -]{1,200}$/
const START_PATTERN = /^\d{1,9}$/
const ALIGNS = new Set(["left", "center", "right"])
const COLOR_SET = new Set<string>(COLOR_NAMES)

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/
const SAFE_LINK_SCHEMES = new Set(["http", "https", "mailto"])
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=]*$/

// True when `value` holds a control character. A browser drops a tab or a
// new line inside an address, so `java\tscript:` must not slip through.
function hasControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

// The address of a link, or null when the page must not carry it. A
// relative address and `#anchor` pass. Only http, https and mailto pass as
// schemes.
export function sanitizeLinkUrl(value: string): string | null {
  const url = value.trim()
  if (url === "" || hasControl(url)) return null
  if (url.startsWith("//")) return null
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase()
  if (scheme === undefined) return url
  return SAFE_LINK_SCHEMES.has(scheme) ? url : null
}

// The address of a picture, or null. A relative path, http, https and a
// base64 data address of a picture type pass.
export function sanitizeImageUrl(value: string): string | null {
  const url = value.trim()
  if (url === "" || hasControl(url)) return null
  if (url.startsWith("//")) return null
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase()
  if (scheme === undefined) return url
  if (scheme === "http" || scheme === "https") return url
  if (scheme === "data") return SAFE_DATA_IMAGE.test(url) ? url : null
  return null
}

// True when `src` names a file of the sync folder or of the images folder,
// not a web address and not a data address.
export function isLocalPictureSrc(src: string): boolean {
  const url = src.trim()
  if (url === "" || url.startsWith("//") || url.startsWith("#")) return false
  return SCHEME.exec(url) === null
}

const WIDTH_STYLE = /^width:\s*(\d{1,5})px(?:;\s*max-width:\s*100%)?;?$/
const FONT_SIZE_STYLE = /^font-size:\s*(\d{1,2}(?:\.\d{1,2})?)pt;?$/
const COLUMNS_STYLE = /^grid-template-columns:\s*(minmax\(0,\s*\d{1,3}(?:\.\d{1,4})?fr\)(?:\s+minmax\(0,\s*\d{1,3}(?:\.\d{1,4})?fr\))*);?$/

export const MIN_FONT_SIZE_PT = 8
export const MAX_FONT_SIZE_PT = 72

// The style value that the page allows, or null. The page allows a width in
// pixels on a picture, a size in points on a span and the column widths of
// a row of columns. Nothing else.
export function sanitizeStyle(tag: string, value: string): string | null {
  const text = value.trim().replace(/\s+/g, " ")
  if (tag === "img") {
    const match = WIDTH_STYLE.exec(text)
    if (!match) return null
    const width = Number(match[1])
    return width >= 1 && width <= 10000 ? `width: ${width}px` : null
  }
  if (tag === "span") {
    const match = FONT_SIZE_STYLE.exec(text)
    if (!match) return null
    const size = Number(match[1])
    return size >= MIN_FONT_SIZE_PT && size <= MAX_FONT_SIZE_PT ? `font-size: ${size}pt` : null
  }
  if (tag === "div") {
    const match = COLUMNS_STYLE.exec(text)
    return match ? `grid-template-columns: ${match[1]}` : null
  }
  return null
}

// The value of one attribute that the page allows, or null.
function cleanAttribute(tag: string, name: string, value: string): string | null {
  if (name === "class") return CLASS_PATTERN.test(value) ? value : null
  if (name === "id") return ID_PATTERN.test(value) ? value : null
  if (name === "href") return sanitizeLinkUrl(value)
  if (name === "src") return sanitizeImageUrl(value)
  if (name === "style") return sanitizeStyle(tag, value)
  if (name === "start") return START_PATTERN.test(value) ? value : null
  if (name === "data-align") return ALIGNS.has(value) ? value : null
  if (name === "data-text-color" || name === "data-background-color") return COLOR_SET.has(value) ? value : null
  if (name === "type") return tag === "input" && value === "checkbox" ? value : null
  if (name === "disabled" || name === "checked") return ""
  if (name === "alt" || name === "title") return value
  return null
}

function cleanAttributes(tag: string, attrs: Record<string, string> | undefined): Record<string, string> {
  const clean: Record<string, string> = {}
  if (!attrs) return clean
  const allowed = ALLOWED_TAGS[tag] ?? []
  for (const [name, value] of Object.entries(attrs)) {
    const lower = name.toLowerCase()
    if (!(GLOBAL_ATTRS as readonly string[]).includes(lower) && !allowed.includes(lower)) continue
    const result = cleanAttribute(tag, lower, String(value))
    if (result !== null) clean[lower] = result
  }
  return clean
}

function holdsPicture(node: WebNode): boolean {
  if (typeof node === "string") return false
  if (node.tag === "img") return true
  return (node.children ?? []).some(holdsPicture)
}

// The attributes of a tag inside a formula. `class` follows the page rule.
// Every other name must be on the list of `web-math-allow.ts`.
function cleanMathAttributes(tag: string, attrs: Record<string, string> | undefined): Record<string, string> {
  const clean: Record<string, string> = {}
  if (!attrs) return clean
  for (const [name, value] of Object.entries(attrs)) {
    const lower = name.toLowerCase()
    if (lower === "class") {
      if (CLASS_PATTERN.test(String(value))) clean.class = String(value)
      continue
    }
    const canonical = mathAttributeName(tag, lower)
    if (canonical === null) continue
    const result = cleanMathAttribute(canonical, String(value))
    if (result !== null) clean[canonical] = result
  }
  return clean
}

// The sub tree of a formula. Only the tags of `MATH_TAGS` stay. A tag that is
// not on the list is replaced by its children, as on the page.
function sanitizeMathNodes(nodes: readonly WebNode[]): WebNode[] {
  const out: WebNode[] = []
  for (const node of nodes) {
    if (typeof node === "string") {
      out.push(node)
      continue
    }
    const tag = String(node.tag).toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) continue
    if (!Object.prototype.hasOwnProperty.call(MATH_TAGS, tag)) {
      out.push(...sanitizeMathNodes(node.children ?? []))
      continue
    }
    out.push({ tag, attrs: cleanMathAttributes(tag, node.attrs), children: sanitizeMathNodes(node.children ?? []) })
  }
  return out
}

// A copy of `nodes` that holds only allowed tags, attributes and addresses.
// A tag that is not allowed is replaced by its children. The content of a
// script, a style or a frame is dropped. The sub tree of a formula wrapper
// passes the KaTeX list instead (unit 37D).
export function sanitizeNodes(nodes: readonly WebNode[]): WebNode[] {
  const out: WebNode[] = []
  for (const node of nodes) {
    if (typeof node === "string") {
      out.push(node)
      continue
    }
    const tag = String(node.tag).toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) continue
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_TAGS, tag)) {
      out.push(...sanitizeNodes(node.children ?? []))
      continue
    }
    const isFormula = node.katex === true && (tag === "span" || tag === "div")
    const attrs = cleanAttributes(tag, node.attrs)
    // Only a formula wrapper keeps `role="math"` and its `aria-label` (Q-A 27.3).
    if (isFormula) Object.assign(attrs, cleanFormulaWrapperAttributes(node.attrs))
    // A picture with no safe address is not a picture of the page.
    if (tag === "img" && attrs.src === undefined) continue
    // A link with no safe address keeps its text.
    if (tag === "a" && attrs.href === undefined) {
      out.push(...sanitizeNodes(node.children ?? []))
      continue
    }
    if (tag === "input" && attrs.type !== "checkbox") continue
    const element: WebElement = { tag, attrs }
    // Only a span or a div can wrap a formula.
    if (isFormula) {
      element.children = sanitizeMathNodes(node.children ?? [])
      element.katex = true
    } else if (!VOID_TAGS.has(tag)) {
      element.children = sanitizeNodes(node.children ?? [])
    }
    // A figure whose picture was refused has nothing to show.
    if (tag === "figure" && !holdsPicture(element)) continue
    out.push(element)
  }
  return out
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function serializeElement(element: WebElement): string {
  const attrs = Object.entries(element.attrs ?? {})
    .map(([name, value]) => (value === "" ? ` ${name}` : ` ${name}="${escapeHtml(value)}"`))
    .join("")
  if (VOID_TAGS.has(element.tag)) return `<${element.tag}${attrs}>`
  return `<${element.tag}${attrs}>${(element.children ?? []).map(serializeNode).join("")}</${element.tag}>`
}

function serializeNode(node: WebNode): string {
  return typeof node === "string" ? escapeHtml(node) : serializeElement(node)
}

// The HTML text of `nodes`. It sanitizes first, so the text holds nothing
// that the allowlist refuses.
export function serializeNodes(nodes: readonly WebNode[]): string {
  return sanitizeNodes(nodes).map(serializeNode).join("")
}

export interface BuildDomOptions {
  // Gives the address that the page shows for a picture of the document.
  // When it is absent, the picture keeps its own address.
  pictureSrc?: (src: string) => string
  // Called for each picture element after its other attributes are set. When
  // it is given and `pictureSrc` is absent, the element has no `src` yet and
  // the hook sets it. WHY: an `img` that gets the raw path of the document
  // first (for example `blog-figures/a.png`) makes WebKit ask the page server
  // for that path before the hook sets the real address, and the answer is a 404.
  onPicture?: (image: HTMLImageElement, src: string) => void
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg"

function buildElement(element: WebElement, doc: Document, options: BuildDomOptions): Element {
  // WHY the namespace: an `svg` made with `createElement` is an unknown HTML
  // element, and the browser draws nothing for it. Only a formula has these tags.
  const made = isSvgTag(element.tag) ? doc.createElementNS(SVG_NAMESPACE, element.tag) : doc.createElement(element.tag)
  for (const [name, value] of Object.entries(element.attrs ?? {})) {
    if (element.tag === "img" && name === "src") {
      if (options.pictureSrc) made.setAttribute("src", options.pictureSrc(value))
      else if (!options.onPicture) made.setAttribute("src", value)
      continue
    }
    made.setAttribute(name, value)
  }
  for (const child of element.children ?? []) made.appendChild(buildNode(child, doc, options))
  if (element.tag === "img" && options.onPicture) options.onPicture(made as HTMLImageElement, element.attrs?.src ?? "")
  return made
}

function buildNode(node: WebNode, doc: Document, options: BuildDomOptions): Node {
  return typeof node === "string" ? doc.createTextNode(node) : buildElement(node, doc, options)
}

// The DOM nodes of `nodes`. It sanitizes first and sets each attribute with
// `setAttribute`, so no text of the document is read as markup.
export function buildDom(nodes: readonly WebNode[], doc: Document, options: BuildDomOptions = {}): DocumentFragment {
  const fragment = doc.createDocumentFragment()
  for (const node of sanitizeNodes(nodes)) fragment.appendChild(buildNode(node, doc, options))
  return fragment
}
