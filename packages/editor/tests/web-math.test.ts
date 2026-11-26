import { describe, expect, it } from "vitest"
import katexCss from "katex/dist/katex.min.css?raw"
import { inlineKatexFonts } from "../src/web-view/katex-css"
import { parseKatexMarkup, unescapeKatexText } from "../src/web-view/katex-markup"
import { buildExportHtml, planExport, rewritePictures, treeHasMath } from "../src/web-view/web-export"
import { MAX_FORMULA_CHARS, renderMathNode } from "../src/web-view/web-math"
import { KATEX_EXPORT_CSS, KATEX_FONTS } from "../src/web-view/web-math-assets"
import { cleanFormulaWrapperAttributes, cleanMathAttribute, MAX_FORMULA_LABEL, sanitizeMathStyle } from "../src/web-view/web-math-allow"
import { renderWebMarkdown } from "../src/web-view/web-render"
import { buildDom, sanitizeNodes, serializeNodes, type WebElement, type WebNode } from "../src/web-view/web-tree"

// Unit 37D: math in the Web view and in Export HTML.

function html(markdown: string): string {
  return serializeNodes(renderWebMarkdown(markdown).nodes)
}

function formula(tex: string, display = false): string {
  return serializeNodes([renderMathNode(tex, display)])
}

// The label of a formula holds its LaTeX source on purpose (Q-A 28.3). A check
// on the drawn markup strips the label first.
function drawn(text: string): string {
  return text.replace(/ aria-label="[^"]*"/g, "")
}

function wrapper(children: WebNode[], tag = "span"): WebElement {
  return { tag, attrs: { class: "x-web-math" }, children, katex: true }
}

function el(tag: string, attrs: Record<string, string> = {}, children: WebNode[] = []): WebElement {
  return { tag, attrs, children }
}

describe("parseKatexMarkup", () => {
  it("reads nested tags, attributes and text", () => {
    const nodes = parseKatexMarkup('<span class="a" style="top:-3em;"><span class="b">x&lt;y &amp; z</span></span>')
    expect(nodes).toEqual([
      { tag: "span", attrs: { class: "a", style: "top:-3em;" }, children: [{ tag: "span", attrs: { class: "b" }, children: ["x<y & z"] }] },
    ])
  })

  it("reads a self closing tag and a value with a line break", () => {
    const nodes = parseKatexMarkup('<svg width="1em"><path d="M0 0\nl1 1"/></svg>')
    expect(nodes).toEqual([{ tag: "svg", attrs: { width: "1em" }, children: [{ tag: "path", attrs: { d: "M0 0\nl1 1" }, children: [] }] }])
  })

  it("unescapes the five entities of KaTeX and keeps any other text", () => {
    expect(unescapeKatexText("&amp;&lt;&gt;&quot;&#x27;")).toBe("&<>\"'")
    expect(unescapeKatexText("&nbsp;")).toBe("&nbsp;")
  })

  it("throws on a tag form that KaTeX does not write", () => {
    expect(() => parseKatexMarkup("<span class=a>x</span>")).toThrow()
    expect(() => parseKatexMarkup("<!-- x -->")).toThrow()
    expect(() => parseKatexMarkup("<span>x")).toThrow()
    expect(() => parseKatexMarkup("<span>x</div>")).toThrow()
    expect(() => parseKatexMarkup("</span>")).toThrow()
  })

  it("throws on a tree that is nested too deep", () => {
    expect(() => parseKatexMarkup("<span>".repeat(400))).toThrow(/too deep/)
  })
})

describe("renderMathNode", () => {
  it("draws an inline formula with a superscript inside a flagged span", () => {
    const node = renderMathNode("x^2", false)
    expect(node.tag).toBe("span")
    expect(node.katex).toBe(true)
    expect(node.attrs).toEqual({ class: "x-web-math", role: "math", "aria-label": "x^2" })
    const text = serializeNodes([node])
    expect(text.startsWith('<span class="x-web-math" role="math" aria-label="x^2"><span class="katex">')).toBe(true)
    expect(text).toContain("msupsub")
  })

  it("draws a block formula with a fraction and a root inside a flagged div", () => {
    const node = renderMathNode("\\frac{a}{b} + \\sqrt{c}", true)
    expect(node.tag).toBe("div")
    expect(node.attrs).toEqual({ class: "x-web-math-block", role: "math", "aria-label": "\\frac{a}{b} + \\sqrt{c}" })
    const text = serializeNodes([node])
    expect(text).toContain("katex-display")
    expect(text).toContain("mfrac")
    expect(text).toContain("sqrt")
    // The root sign is an svg with a path.
    expect(text).toContain("<svg")
    expect(text).toContain("<path")
  })

  it("keeps the line break of a path and the camel case names of an svg", () => {
    const text = formula("\\sqrt{c}")
    expect(text).toMatch(/viewBox="0 0 \d+ \d+"/)
    expect(text).toMatch(/preserveAspectRatio="[A-Za-z ]+"/)
    expect(text).toMatch(/<path d="M[^"]+"><\/path>/)
  })

  it("draws a cancel line", () => {
    expect(formula("\\cancel{x}")).toContain("<line ")
  })

  it("shows the KaTeX error text for a bad formula and does not throw", () => {
    const node = renderMathNode("\\frac{", false)
    expect(node.katex).toBeUndefined()
    expect(node.attrs).toEqual({ class: "x-web-math-error" })
    expect(serializeNodes([node])).toContain("KaTeX parse error")
    const block = renderMathNode("\\frac{", true)
    expect(block.tag).toBe("div")
    expect(block.attrs).toEqual({ class: "x-web-math-error" })
  })

  it("keeps the text of an unknown command in the error", () => {
    expect(formula("\\nosuchcommand{x}")).toContain("\\nosuchcommand")
  })

  it("shows an error for a formula that is too long", () => {
    const text = formula("x".repeat(MAX_FORMULA_CHARS + 1))
    expect(text).toContain("x-web-math-error")
    expect(text).toContain("longer than")
  })

  it("makes no link from href and url, because trust is off", () => {
    for (const tex of ["\\href{javascript:alert(1)}{click}", "\\url{https://example.com}", "\\href{https://example.com}{x}"]) {
      const text = drawn(formula(tex))
      // With trust off, KaTeX shows the command as red text, so the word stays. It is not an attribute.
      expect(text).not.toContain("<a ")
      expect(text).not.toContain("href=")
      expect(text).not.toContain("javascript:alert")
    }
  })

  it("makes no picture, no class and no id from the trusted commands", () => {
    expect(drawn(formula("\\includegraphics{a.png}"))).not.toContain("<img")
    expect(drawn(formula("\\htmlClass{evil}{x}"))).not.toContain("evil")
    expect(drawn(formula("\\htmlId{evil}{x}"))).not.toContain("evil")
    expect(drawn(formula("\\htmlStyle{position:fixed}{x}"))).not.toContain("fixed")
    expect(drawn(formula("\\htmlData{a=b}{x}"))).not.toContain("data-")
  })

  it("keeps a script tag in the formula as text", () => {
    const text = formula("\\text{<script>alert(1)</script>}")
    expect(text).not.toContain("<script")
    expect(text).toContain("&lt;")
  })

  it("limits the size of a box with maxSize", () => {
    expect(drawn(formula("\\rule{1000em}{1em}"))).not.toContain("1000em")
  })

  it("stops a macro loop with maxExpand", () => {
    const text = formula("\\def\\a{\\a\\a}\\a")
    expect(text).toContain("x-web-math-error")
  })
})

describe("sanitizeMathStyle and cleanMathAttribute", () => {
  it("keeps the declarations that KaTeX writes", () => {
    expect(sanitizeMathStyle("height:0.4306em;vertical-align:-0.25em;")).toBe("height:0.4306em;vertical-align:-0.25em;")
    expect(sanitizeMathStyle("top:-3em;")).toBe("top:-3em;")
    expect(sanitizeMathStyle("margin:0 0.05em;")).toBe("margin:0 0.05em;")
    expect(sanitizeMathStyle("color:#cc0000;")).toBe("color:#cc0000;")
    expect(sanitizeMathStyle("border-style:solid;border-right-width:0.04em;")).toBe("border-style:solid;border-right-width:0.04em;")
    expect(sanitizeMathStyle("position:relative;")).toBe("position:relative;")
  })

  it("drops a declaration that is not on the list", () => {
    expect(sanitizeMathStyle("background:url(http://evil/x.png)")).toBeNull()
    expect(sanitizeMathStyle("position:fixed;top:0")).toBe("top:0;")
    expect(sanitizeMathStyle("width:expression(alert(1))")).toBeNull()
    expect(sanitizeMathStyle("color:url(x)")).toBeNull()
    expect(sanitizeMathStyle("height:1em;behavior:url(x)")).toBe("height:1em;")
    expect(sanitizeMathStyle("margin:1em 2em 3em 4em 5em")).toBeNull()
    expect(sanitizeMathStyle("border-style:dashed")).toBeNull()
    expect(sanitizeMathStyle("x".repeat(3000))).toBeNull()
  })

  it("checks each attribute by its own rule", () => {
    expect(cleanMathAttribute("aria-hidden", "true")).toBe("true")
    expect(cleanMathAttribute("aria-hidden", "false")).toBeNull()
    expect(cleanMathAttribute("width", "400em")).toBe("400em")
    expect(cleanMathAttribute("width", "100%")).toBe("100%")
    expect(cleanMathAttribute("width", "javascript:1")).toBeNull()
    expect(cleanMathAttribute("viewBox", "0 0 400000 1080")).toBe("0 0 400000 1080")
    expect(cleanMathAttribute("viewBox", "0 0 1 1 1")).toBeNull()
    expect(cleanMathAttribute("preserveAspectRatio", "xMinYMin slice")).toBe("xMinYMin slice")
    expect(cleanMathAttribute("preserveAspectRatio", "none")).toBe("none")
    expect(cleanMathAttribute("preserveAspectRatio", "x<y")).toBeNull()
    expect(cleanMathAttribute("d", "M0 6l6-6h17c12.688 0 19.313.3 20 1\n 4 4z")).not.toBeNull()
    expect(cleanMathAttribute("d", "M0 0<script>")).toBeNull()
    expect(cleanMathAttribute("onclick", "x")).toBeNull()
  })
})

describe("sanitizeNodes in a formula", () => {
  it("drops every tag and attribute that KaTeX does not write", () => {
    const dirty = wrapper([
      el("span", { class: "katex", onclick: "x", "data-x": "1", title: "t" }, [
        el("a", { href: "https://example.com" }, ["link text"]),
        el("img", { src: "https://example.com/a.png" }),
        el("script", {}, ["alert(1)"]),
        el("iframe", { src: "x" }),
        el("foreignObject", {}, ["inside"]),
        el("svg", { onload: "x", xmlns: "http://www.w3.org/2000/svg", width: "1em" }, [el("path", { d: "M0 0", fill: "red" })]),
      ]),
    ])
    expect(serializeNodes([dirty])).toBe(
      '<span class="x-web-math"><span class="katex">link textinside<svg width="1em"><path d="M0 0"></path></svg></span></span>',
    )
  })

  it("drops a style value that is not safe", () => {
    const dirty = wrapper([el("span", { class: "x", style: "top:-1em;background:url(x);position:fixed" }, ["a"])])
    expect(serializeNodes([dirty])).toBe('<span class="x-web-math"><span class="x" style="top:-1em;">a</span></span>')
  })

  it("is the same after a second pass", () => {
    const once = sanitizeNodes([renderMathNode("\\sqrt{x^2} + \\frac{a}{b}", true), renderMathNode("a_b", false)])
    expect(sanitizeNodes(once)).toEqual(once)
    expect((once[0] as WebElement).katex).toBe(true)
  })

  it("gives the formula tags to no node without the flag", () => {
    const text = serializeNodes([el("span", { class: "x-web-math" }, [el("svg", { width: "1em" }, [el("path", { d: "M0 0" })]), el("span", { style: "top:-1em" }, ["a"])])])
    // The svg and its path are gone, and the page rule drops the style of a span.
    expect(text).toBe('<span class="x-web-math"><span>a</span></span>')
  })

  it("lets only a span or a div open the formula list", () => {
    const forged: WebElement = { tag: "p", attrs: {}, children: [el("svg", { width: "1em" }, [el("path", { d: "M0 0" })])], katex: true }
    expect(serializeNodes([forged])).toBe("<p></p>")
  })

  it("never reads the flag from the text of a document", () => {
    const text = html('<span class="katex" katex="true"><svg><path d="M0 0"/></svg></span>')
    expect(text).not.toContain("<svg")
    expect(text).not.toContain("<path")
    expect(text).toContain("&lt;svg")
  })
})

// Unit 37D, Q-A 28.3: a screen reader reads the LaTeX source of a formula.
describe("the accessible label of a formula", () => {
  it("gives an inline and a block formula role math and the source as label", () => {
    expect(formula("x^2 + y^2 = z^2")).toContain('<span class="x-web-math" role="math" aria-label="x^2 + y^2 = z^2">')
    const block = formula("\\frac{a}{b} + \\sqrt{c}", true)
    expect(block).toContain('<div class="x-web-math-block" role="math" aria-label="\\frac{a}{b} + \\sqrt{c}">')
  })

  it("keeps the line breaks of a block formula in the label", () => {
    const nodes = renderWebMarkdown("$$\na = b\nc = d\n$$").nodes
    expect((nodes[0] as WebElement).attrs?.["aria-label"]).toBe("a = b\nc = d")
  })

  it("escapes quotes, ampersands and angle brackets in the exported text", () => {
    const text = formula('a < b \\text{"q"} \\& c > d')
    expect(text).toContain('aria-label="a &lt; b \\text{&quot;q&quot;} \\&amp; c &gt; d"')
    expect(text).not.toMatch(/aria-label="[^"]*[<>][^"]*"/)
  })

  it("sets the label with setAttribute, so no text is read as markup", () => {
    class Fake {
      readonly attributes: Record<string, string> = {}
      readonly children: Fake[] = []
      appendChild(child: Fake): Fake {
        this.children.push(child)
        return child
      }
      setAttribute(name: string, value: string): void {
        this.attributes[name] = value
      }
    }
    const doc = {
      createElement: () => new Fake(),
      createElementNS: () => new Fake(),
      createTextNode: () => new Fake(),
      createDocumentFragment: () => new Fake(),
    } as unknown as Document
    const fragment = buildDom([renderMathNode('"><img src=x onerror=1>', false)], doc) as unknown as Fake
    expect(fragment.children[0]?.attributes.role).toBe("math")
    expect(fragment.children[0]?.attributes["aria-label"]).toBe('"><img src=x onerror=1>')
  })

  it("gives a bad formula no role and no label, because its error text is visible", () => {
    for (const display of [false, true]) {
      const node = renderMathNode("\\frac{", display)
      expect(node.attrs).toEqual({ class: "x-web-math-error" })
      expect(serializeNodes([node])).not.toContain("role=")
      expect(serializeNodes([node])).not.toContain("aria-label")
    }
  })

  it("keeps the label after a second sanitize pass", () => {
    const once = sanitizeNodes([renderMathNode("a_b", false)])
    expect(sanitizeNodes(once)).toEqual(once)
    expect((once[0] as WebElement).attrs?.["aria-label"]).toBe("a_b")
  })

  it("drops role and label on a node without the flag", () => {
    const text = serializeNodes([el("span", { class: "x", role: "math", "aria-label": "evil" }, ["a"]), el("div", { role: "math", "aria-label": "evil" }, ["b"])])
    expect(text).toBe('<span class="x">a</span><div>b</div>')
  })

  it("keeps only role math on a flagged wrapper, and drops other roles and names", () => {
    const text = serializeNodes([
      { tag: "span", attrs: { class: "x-web-math", role: "button", "aria-label": "ok", "aria-live": "polite", onclick: "x" }, children: ["a"], katex: true },
    ])
    expect(text).toBe('<span class="x-web-math" aria-label="ok">a</span>')
  })

  it("drops role and label inside the formula sub tree", () => {
    const text = serializeNodes([wrapper([el("span", { class: "katex", role: "math", "aria-label": "evil" }, ["a"])])])
    expect(text).toBe('<span class="x-web-math"><span class="katex">a</span></span>')
  })

  it("drops an empty label and a label above the limit", () => {
    expect(cleanFormulaWrapperAttributes({ role: "math", "aria-label": "" })).toEqual({ role: "math" })
    expect(cleanFormulaWrapperAttributes({ "aria-label": "x".repeat(MAX_FORMULA_LABEL + 1) })).toEqual({})
    expect(cleanFormulaWrapperAttributes({ "aria-label": "x".repeat(MAX_FORMULA_LABEL) })["aria-label"]).toHaveLength(MAX_FORMULA_LABEL)
    expect(cleanFormulaWrapperAttributes(undefined)).toEqual({})
  })

  it("never reads a role or label from the text of a document", () => {
    const text = html('<span class="x-web-math" role="math" aria-label="evil">a</span>')
    expect(text).not.toContain('role="math"')
    expect(text).not.toContain("evil\"")
  })

  it("puts the label on each formula of a page", () => {
    const text = html("Inline $a$ and\n\n$$\nb\n$$\n")
    expect(text.match(/role="math"/g)).toHaveLength(2)
    expect(text).toContain('aria-label="a"')
    expect(text).toContain('aria-label="b"')
  })

  it("keeps the label in an exported page", () => {
    const rendered = renderWebMarkdown("The area is $\\pi r^2$.")
    const plan = planExport({ title: "T", nodes: rendered.nodes, pictures: new Map(), mode: "inline", mathCss: "/*math*/" })
    expect(plan.html).toContain('role="math" aria-label="\\pi r^2"')
  })
})

describe("buildDom with a formula", () => {
  class FakeElement {
    readonly children: FakeElement[] = []
    readonly attributes: Record<string, string> = {}
    constructor(
      readonly name: string,
      readonly namespace: string | null = null,
      readonly text: string = "",
    ) {}
    appendChild(child: FakeElement): FakeElement {
      this.children.push(child)
      return child
    }
    setAttribute(name: string, value: string): void {
      this.attributes[name] = value
    }
  }
  const doc = {
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (namespace: string, tag: string) => new FakeElement(tag, namespace),
    createTextNode: (text: string) => new FakeElement("#text", null, text),
    createDocumentFragment: () => new FakeElement("#fragment"),
  } as unknown as Document

  it("makes svg, path and line in the SVG namespace and the rest as HTML", () => {
    const fragment = buildDom([renderMathNode("\\sqrt{c} + \\cancel{x}", false)], doc) as unknown as FakeElement
    const found: FakeElement[] = []
    const walk = (node: FakeElement): void => {
      found.push(node)
      node.children.forEach(walk)
    }
    walk(fragment)
    const svgNames = new Set(["svg", "path", "line"])
    const svgs = found.filter((node) => svgNames.has(node.name))
    expect(svgs.length).toBeGreaterThan(1)
    for (const node of svgs) expect(node.namespace).toBe("http://www.w3.org/2000/svg")
    for (const node of found.filter((item) => item.name === "span")) expect(node.namespace).toBeNull()
    expect(svgs.find((node) => node.name === "svg")?.attributes.viewBox).toMatch(/^0 0 /)
  })
})

describe("renderWebMarkdown with math", () => {
  it("draws an inline formula in a line", () => {
    const text = html("A line with $x^2 + y^2$ inside.")
    expect(text.startsWith('<p>A line with <span class="x-web-math" role="math" aria-label="x^2 + y^2"><span class="katex">')).toBe(true)
    expect(text).toContain("msupsub")
    expect(text.endsWith(" inside.</p>")).toBe(true)
    expect(text).not.toContain("$")
  })

  it("draws a block formula between $$ lines", () => {
    const text = html("Before\n\n$$\n\\frac{a}{b}\n$$\n\nAfter")
    expect(text).toContain('<div class="x-web-math-block" role="math" aria-label="\\frac{a}{b}"><span class="katex-display">')
    expect(text).toContain("mfrac")
    expect(text.startsWith("<p>Before</p>")).toBe(true)
    expect(text.endsWith("<p>After</p>")).toBe(true)
  })

  it("keeps money and a dollar variable as text, as the editor does", () => {
    expect(html("It costs $5 and $10 today.")).toBe("<p>It costs $5 and $10 today.</p>")
    expect(html("Use $HOME or $PATH here.")).toBe("<p>Use $HOME or $PATH here.</p>")
  })

  it("keeps a latex code fence as code", () => {
    expect(html("```latex\nx^2\n```")).toBe('<pre><code class="language-latex">x^2</code></pre>')
  })

  it("keeps math inside inline code as text", () => {
    expect(html("Type `$x^2$` here.")).toBe("<p>Type <code>$x^2$</code> here.</p>")
  })

  it("shows the KaTeX error for a bad formula and goes on", () => {
    const text = html("Bad $\\frac{$ here and $a^2$ fine.")
    expect(text).toContain("x-web-math-error")
    expect(text).toContain("KaTeX parse error")
    expect(text).toContain("msupsub")
    expect(text.endsWith(" fine.</p>")).toBe(true)
  })

  it("draws a formula in a table cell, a list item and a column", () => {
    expect(html("| a |\n| - |\n| $x^2$ |")).toContain("msupsub")
    expect(html("- item $x^2$")).toContain("msupsub")
    const columns = html("<!-- columns 60% -->\n\nLeft $x^2$\n\n<!-- column -->\n\nRight\n\n<!-- /columns -->")
    expect(columns).toContain('<div class="x-web-column"><p>Left <span class="x-web-math" role="math" aria-label="x^2">')
    expect(columns).toContain("msupsub")
  })

  it("lists no picture for a formula", () => {
    expect(renderWebMarkdown("$x^2$ and $$\n\\includegraphics{a.png}\n$$").pictures).toEqual([])
  })

  it("makes no link and runs nothing for an href formula", () => {
    const text = html("A $\\href{javascript:window.__pwned=4}{click}$ formula.")
    expect(text).not.toContain("<a ")
    expect(text).not.toContain("href=")
    // The label keeps the source as inert text, so only the drawn markup is checked.
    expect(drawn(text)).not.toContain("javascript:")
    expect(text).toContain('aria-label="\\href{javascript:window.__pwned=4}{click}"')
  })
})

describe("the style of an exported page with math", () => {
  const PNG = { bytes: new Uint8Array([137, 80, 78, 71]), type: "image/png" }

  it("holds 20 faces as data addresses and no font file name", () => {
    expect(Object.keys(KATEX_FONTS)).toHaveLength(20)
    for (const uri of Object.values(KATEX_FONTS)) expect(uri.startsWith("data:font/woff2;base64,")).toBe(true)
    expect(KATEX_EXPORT_CSS.match(/url\(data:font\/woff2;base64,/g)).toHaveLength(20)
    expect(KATEX_EXPORT_CSS).not.toContain("url(fonts/")
    expect(KATEX_EXPORT_CSS).not.toContain(".woff)")
    expect(KATEX_EXPORT_CSS).not.toContain(".ttf)")
    expect(KATEX_EXPORT_CSS).toContain(".katex")
  })

  it("swaps only the faces that it knows", () => {
    const css = '@font-face{font-family:KaTeX_X;src:url(fonts/KaTeX_X-Regular.woff2) format("woff2"),url(fonts/KaTeX_X-Regular.woff) format("woff"),url(fonts/KaTeX_X-Regular.ttf) format("truetype")}'
    expect(inlineKatexFonts(css, { "KaTeX_X-Regular": "data:font/woff2;base64,AAAA" })).toBe(
      '@font-face{font-family:KaTeX_X;src:url(data:font/woff2;base64,AAAA) format("woff2")}',
    )
    expect(inlineKatexFonts(css, {})).toBe(css)
  })

  it("swaps every face of the real katex.min.css", () => {
    expect(katexCss.match(/@font-face/g)).toHaveLength(20)
    expect(inlineKatexFonts(katexCss, KATEX_FONTS)).toBe(KATEX_EXPORT_CSS)
  })

  it("finds a formula in a tree", () => {
    expect(treeHasMath(renderWebMarkdown("plain text").nodes)).toBe(false)
    expect(treeHasMath(renderWebMarkdown("a $x$ b").nodes)).toBe(true)
    expect(treeHasMath(renderWebMarkdown("> quote\n>\n> $$\n> y\n> $$").nodes)).toBe(true)
    expect(treeHasMath(renderWebMarkdown("a $\\frac{$ b").nodes)).toBe(false)
  })

  it("keeps the flag when pictures are rewritten", () => {
    const nodes = renderWebMarkdown("![p](a.png)\n\n$x^2$").nodes
    const rewritten = rewritePictures(nodes, new Map([["a.png", "data:image/png;base64,AA"]]))
    expect(treeHasMath(rewritten)).toBe(true)
    expect(serializeNodes(rewritten)).toContain("msupsub")
  })

  it("adds the KaTeX style to a page with a formula, and only then", () => {
    const withMath = planExport({ title: "T", nodes: renderWebMarkdown("a $x^2$ b").nodes, pictures: new Map(), mode: "inline", mathCss: KATEX_EXPORT_CSS })
    expect(withMath.html).toContain(KATEX_EXPORT_CSS)
    expect(withMath.html.match(/url\(data:font\/woff2;base64,/g)).toHaveLength(20)
    expect(withMath.html).toContain('<span class="katex">')
    expect(withMath.html).not.toContain("<script")
    expect(withMath.html).not.toContain("url(fonts/")
    const without = planExport({ title: "T", nodes: renderWebMarkdown("a b").nodes, pictures: new Map(), mode: "inline", mathCss: KATEX_EXPORT_CSS })
    // The page style names .katex-display for the block box, so look for the KaTeX font faces.
    expect(without.html).not.toContain("KaTeX_Main")
    expect(without.html).not.toContain("font/woff2")
    const unloaded = planExport({ title: "T", nodes: renderWebMarkdown("a $x^2$ b").nodes, pictures: new Map(), mode: "inline" })
    expect(unloaded.html).not.toContain("font/woff2")
  })

  it("keeps a formula and a picture together in one export", () => {
    const nodes = renderWebMarkdown("![p](a.png)\n\n$x^2$").nodes
    const plan = planExport({ title: "T", nodes, pictures: new Map([["a.png", PNG]]), mode: "files", mathCss: KATEX_EXPORT_CSS })
    expect(plan.files).toHaveLength(1)
    expect(plan.html).toContain("x-editor-export-files/")
    expect(plan.html).toContain("msupsub")
  })

  it("puts the extra style inside the one style element", () => {
    const page = buildExportHtml({ title: "T", nodes: [], extraCss: ".katex{color:red}" })
    expect(page.match(/<style>\n/g)).toHaveLength(1)
    expect(page.match(/<\/style>/g)).toHaveLength(1)
    expect(page).toContain(".katex{color:red}\n</style>")
  })
})
