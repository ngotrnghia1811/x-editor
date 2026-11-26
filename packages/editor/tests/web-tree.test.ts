import { describe, expect, it } from "vitest"
import {
  buildDom,
  isLocalPictureSrc,
  sanitizeImageUrl,
  sanitizeLinkUrl,
  sanitizeNodes,
  sanitizeStyle,
  serializeNodes,
  type WebNode,
} from "../src/web-view/web-tree"

function el(tag: string, attrs: Record<string, string> = {}, children: WebNode[] = []): WebNode {
  return { tag, attrs, children }
}

describe("sanitizeLinkUrl", () => {
  it("keeps web, mail, relative and anchor addresses", () => {
    expect(sanitizeLinkUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1")
    expect(sanitizeLinkUrl("http://example.com")).toBe("http://example.com")
    expect(sanitizeLinkUrl("mailto:me@example.com")).toBe("mailto:me@example.com")
    expect(sanitizeLinkUrl("#intro")).toBe("#intro")
    expect(sanitizeLinkUrl("other/page.html")).toBe("other/page.html")
  })

  it("refuses script, data, file and protocol relative addresses", () => {
    expect(sanitizeLinkUrl("javascript:alert(1)")).toBeNull()
    expect(sanitizeLinkUrl("JaVaScRiPt:alert(1)")).toBeNull()
    expect(sanitizeLinkUrl("  javascript:alert(1)")).toBeNull()
    expect(sanitizeLinkUrl("java\tscript:alert(1)")).toBeNull()
    expect(sanitizeLinkUrl("vbscript:x")).toBeNull()
    expect(sanitizeLinkUrl("data:text/html,<script>1</script>")).toBeNull()
    expect(sanitizeLinkUrl("file:///etc/passwd")).toBeNull()
    expect(sanitizeLinkUrl("//evil.example/x")).toBeNull()
    expect(sanitizeLinkUrl("")).toBeNull()
  })
})

describe("sanitizeImageUrl", () => {
  it("keeps paths, web addresses and base64 picture data", () => {
    expect(sanitizeImageUrl("blog-figures/a.png")).toBe("blog-figures/a.png")
    expect(sanitizeImageUrl("https://example.com/a.png")).toBe("https://example.com/a.png")
    expect(sanitizeImageUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA")
  })

  it("refuses script, svg data, html data and file addresses", () => {
    expect(sanitizeImageUrl("javascript:alert(1)")).toBeNull()
    expect(sanitizeImageUrl("data:image/svg+xml;base64,AAAA")).toBeNull()
    expect(sanitizeImageUrl("data:text/html;base64,AAAA")).toBeNull()
    expect(sanitizeImageUrl("file:///a.png")).toBeNull()
    expect(sanitizeImageUrl("x-editor-image://local/a.png")).toBeNull()
  })
})

describe("isLocalPictureSrc", () => {
  it("is true for a path and false for an address", () => {
    expect(isLocalPictureSrc("blog-figures/a.png")).toBe(true)
    expect(isLocalPictureSrc("images/a.png")).toBe(true)
    expect(isLocalPictureSrc("https://example.com/a.png")).toBe(false)
    expect(isLocalPictureSrc("data:image/png;base64,AAAA")).toBe(false)
    expect(isLocalPictureSrc("//example.com/a.png")).toBe(false)
  })
})

describe("sanitizeStyle", () => {
  it("allows a width, a font size and column widths", () => {
    expect(sanitizeStyle("img", "width: 320px")).toBe("width: 320px")
    expect(sanitizeStyle("span", "font-size: 14pt")).toBe("font-size: 14pt")
    expect(sanitizeStyle("div", "grid-template-columns: minmax(0, 60fr) minmax(0, 40fr)")).toBe("grid-template-columns: minmax(0, 60fr) minmax(0, 40fr)")
  })

  it("refuses everything else", () => {
    expect(sanitizeStyle("img", "width: 320px; background: url(javascript:1)")).toBeNull()
    expect(sanitizeStyle("span", "font-size: 5pt")).toBeNull()
    expect(sanitizeStyle("span", "font-size: 80pt")).toBeNull()
    expect(sanitizeStyle("span", "color: red")).toBeNull()
    expect(sanitizeStyle("div", "grid-template-columns: url(x)")).toBeNull()
    expect(sanitizeStyle("p", "width: 10px")).toBeNull()
  })
})

describe("sanitizeNodes", () => {
  it("drops a script with its text", () => {
    const out = sanitizeNodes([el("p", {}, ["a", el("script", {}, ["alert(1)"]), "b"])])
    expect(serializeNodes(out)).toBe("<p>ab</p>")
  })

  it("replaces an unknown tag by its children", () => {
    expect(serializeNodes([el("blink", {}, ["x"])])).toBe("x")
  })

  it("drops iframe, object and style with their content", () => {
    expect(serializeNodes([el("iframe", { src: "https://x.test" }, ["f"]), el("style", {}, ["p{}"]), el("object", {}, ["o"])])).toBe("")
  })

  it("drops on* attributes and unknown attributes", () => {
    const html = serializeNodes([el("p", { onclick: "alert(1)", onmouseover: "x", id: "ok", srcdoc: "x" }, ["t"])])
    expect(html).toBe('<p id="ok">t</p>')
  })

  it("drops a javascript link and keeps its text", () => {
    expect(serializeNodes([el("a", { href: "javascript:alert(1)" }, ["click"])])).toBe("click")
  })

  it("drops a picture with a refused address", () => {
    expect(serializeNodes([el("img", { src: "javascript:alert(1)", alt: "x" })])).toBe("")
  })

  it("keeps a safe link and a safe picture", () => {
    expect(serializeNodes([el("a", { href: "https://example.com", title: "t" }, ["go"])])).toBe('<a href="https://example.com" title="t">go</a>')
    expect(serializeNodes([el("img", { src: "a.png", alt: "x", style: "width: 100px" })])).toBe('<img src="a.png" alt="x" style="width: 100px">')
  })

  it("refuses a class with markup characters and an id with spaces", () => {
    expect(serializeNodes([el("p", { class: 'a" onload="x', id: "a b" }, ["t"])])).toBe("<p>t</p>")
  })

  it("refuses an input that is not a checkbox", () => {
    expect(serializeNodes([el("input", { type: "text" })])).toBe("")
    expect(serializeNodes([el("input", { type: "checkbox", disabled: "", checked: "" })])).toBe("<input type=\"checkbox\" disabled checked>")
  })

  it("escapes text and attribute values", () => {
    expect(serializeNodes([el("p", {}, ['<b>"x"</b> & y'])])).toBe("<p>&lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; y</p>")
    expect(serializeNodes([el("img", { src: "a.png", alt: '"><script>' })])).toBe('<img src="a.png" alt="&quot;&gt;&lt;script&gt;">')
  })
})

// A tiny stand-in for the DOM: the project has no DOM library for unit tests,
// and the real DOM is checked by `scripts/verify-web-view-browser.mjs`.
class FakeNode {
  readonly children: FakeNode[] = []
  readonly attributes: Record<string, string> = {}
  constructor(
    readonly name: string,
    readonly text: string = "",
  ) {}
  appendChild(child: FakeNode): FakeNode {
    this.children.push(child)
    return child
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value
  }
  find(name: string): FakeNode | null {
    if (this.name === name) return this
    for (const child of this.children) {
      const found = child.find(name)
      if (found) return found
    }
    return null
  }
  show(): string {
    if (this.name === "#text") return this.text
    const attrs = Object.entries(this.attributes).map(([key, value]) => ` ${key}="${value}"`).join("")
    const inner = this.children.map((child) => child.show()).join("")
    return this.name === "#fragment" ? inner : `<${this.name}${attrs}>${inner}</${this.name}>`
  }
}

const fakeDocument = {
  createElement: (tag: string) => new FakeNode(tag),
  createTextNode: (text: string) => new FakeNode("#text", text),
  createDocumentFragment: () => new FakeNode("#fragment"),
} as unknown as Document

function shown(node: Node): string {
  return (node as unknown as FakeNode).show()
}

describe("buildDom", () => {
  it("drops script, on* attributes and unsafe addresses", () => {
    const nodes = [el("p", { onclick: "x" }, ["a", el("script", {}, ["window.__ran = 1"]), el("a", { href: "javascript:alert(1)" }, ["b"])])]
    expect(shown(buildDom(nodes, fakeDocument))).toBe("<p>ab</p>")
  })

  it("keeps text as text and sets attributes by name", () => {
    const nodes = [el("p", { id: "x" }, ["<b>not markup</b>"])]
    const fragment = buildDom(nodes, fakeDocument)
    expect(shown(fragment)).toBe('<p id="x"><b>not markup</b></p>')
    expect((fragment as unknown as FakeNode).find("b")).toBeNull()
  })

  it("sets the picture address with the callback and calls the hook", () => {
    const seen: string[] = []
    const fragment = buildDom([el("img", { src: "blog-figures/a.png", alt: "x" })], fakeDocument, {
      pictureSrc: (src) => `shown/${src}`,
      onPicture: (image, src) => {
        seen.push(`${src}|${(image as unknown as FakeNode).attributes.src}`)
      },
    })
    expect((fragment as unknown as FakeNode).find("img")?.attributes.src).toBe("shown/blog-figures/a.png")
    expect(seen).toEqual(["blog-figures/a.png|shown/blog-figures/a.png"])
  })

  it("never gives a picture the raw path of the document before the hook sets its address", () => {
    const seen: (string | undefined)[] = []
    buildDom([el("img", { src: "blog-figures/a.png", alt: "x" })], fakeDocument, {
      onPicture: (image) => {
        seen.push((image as unknown as FakeNode).attributes.src)
      },
    })
    expect(seen).toEqual([undefined])
  })

  it("keeps the own address of a picture when no hook and no callback are given", () => {
    const fragment = buildDom([el("img", { src: "https://example.com/a.png", alt: "x" })], fakeDocument)
    expect((fragment as unknown as FakeNode).find("img")?.attributes.src).toBe("https://example.com/a.png")
  })
})
