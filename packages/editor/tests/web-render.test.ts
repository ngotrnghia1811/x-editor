import { describe, expect, it } from "vitest"
import { headingSlug, renderWebMarkdown } from "../src/web-view/web-render"
import { serializeNodes } from "../src/web-view/web-tree"

function html(markdown: string): string {
  return serializeNodes(renderWebMarkdown(markdown).nodes)
}

describe("renderWebMarkdown blocks", () => {
  it("renders headings with ids and paragraphs", () => {
    expect(html("# Title\n\nSome *text* and **bold**.")).toBe('<h1 id="title">Title</h1><p>Some <em>text</em> and <strong>bold</strong>.</p>')
  })

  it("gives the same heading text a different id", () => {
    expect(html("## Same\n\n## Same")).toBe('<h2 id="same">Same</h2><h2 id="same-2">Same</h2>')
  })

  it("makes an ASCII id from a Vietnamese heading", () => {
    expect(headingSlug("Đường đến thành công")).toBe("duong-den-thanh-cong")
    expect(headingSlug("???")).toBe("section")
  })

  it("renders lists, nested lists and an ordered list start", () => {
    expect(html("- a\n- b\n  - c")).toBe("<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>")
    expect(html("3. x\n4. y")).toBe('<ol start="3"><li>x</li><li>y</li></ol>')
  })

  it("renders task items as disabled checkboxes", () => {
    expect(html("- [x] done\n- [ ] open")).toBe(
      '<ul><li class="x-web-task"><input type="checkbox" disabled checked>done</li><li class="x-web-task"><input type="checkbox" disabled>open</li></ul>',
    )
  })

  it("renders a table with alignment", () => {
    expect(html("| a | b |\n|:-:|--:|\n| 1 | 2 |")).toBe(
      '<table><thead><tr><th data-align="center">a</th><th data-align="right">b</th></tr></thead><tbody><tr><td data-align="center">1</td><td data-align="right">2</td></tr></tbody></table>',
    )
  })

  it("renders a code block with its language and escapes the code", () => {
    expect(html("```ts\nconst a = '<b>'\n```")).toBe("<pre><code class=\"language-ts\">const a = '&lt;b&gt;'</code></pre>")
  })

  it("renders a quote, a rule, a link and inline code", () => {
    expect(html("> quote\n\n---\n\n[a](https://example.com \"t\") `x`")).toBe(
      '<blockquote><p>quote</p></blockquote><hr><p><a href="https://example.com" title="t">a</a> <code>x</code></p>',
    )
  })

  it("renders highlight and strike", () => {
    expect(html("==hi== ~~gone~~")).toBe("<p><mark>hi</mark> <del>gone</del></p>")
  })

  it("drops front matter and comments", () => {
    expect(html("---\ntheme: nord\n---\n\n<!-- note -->\n\ntext")).toBe("<p>text</p>")
  })
})

describe("renderWebMarkdown x-editor forms", () => {
  it("renders a toggle as details with its color", () => {
    expect(html("<details>\n<summary>More</summary>\n\nBody\n\n</details>")).toBe('<details class="x-web-toggle"><summary>More</summary><p>Body</p></details>')
    expect(html('<details style="background-color: blue">\n<summary>Hi</summary>\n\nB\n\n</details>')).toContain('data-background-color="blue"')
  })

  it("renders a toggle with a heading title as details, summary and the heading (unit 38J)", () => {
    expect(html("<details>\n<summary><h2>Results</h2></summary>\n\nBody\n\n</details>")).toBe(
      '<details class="x-web-toggle"><summary><h2 id="results">Results</h2></summary><p>Body</p></details>',
    )
    expect(html("<details>\n<summary><h6>Deep &amp; low</h6></summary>\n\nB\n\n</details>")).toContain('<summary><h6 id="deep-low">Deep &amp; low</h6></summary>')
  })

  it("gives a heading title and a heading with the same text different ids (unit 38J)", () => {
    expect(html("## Same\n\n<details>\n<summary><h2>Same</h2></summary>\n\nB\n\n</details>")).toBe(
      '<h2 id="same">Same</h2><details class="x-web-toggle"><summary><h2 id="same-2">Same</h2></summary><p>B</p></details>',
    )
  })

  it("keeps a summary with other HTML as a plain title (unit 38J)", () => {
    expect(html("<details>\n<summary><h2 id=\"x\">Results</h2></summary>\n\nBody\n\n</details>")).toBe('<details class="x-web-toggle"><summary>Results</summary><p>Body</p></details>')
    expect(html("<details>\n<summary><h2><b>T</b></h2></summary>\n\nBody\n\n</details>")).toBe('<details class="x-web-toggle"><summary>T</summary><p>Body</p></details>')
  })

  it("renders columns as a grid with their widths", () => {
    const out = html("<!-- columns 60% -->\n\nLeft\n\n<!-- column -->\n\nRight\n\n<!-- /columns -->")
    expect(out).toBe(
      '<div class="x-web-columns" style="grid-template-columns: minmax(0, 60fr) minmax(0, 40fr)"><div class="x-web-column"><p>Left</p></div><div class="x-web-column"><p>Right</p></div></div>',
    )
  })

  it("renders colored text and background", () => {
    expect(html('<span style="color: red">r</span> <span style="background-color: yellow">y</span>')).toBe(
      '<p><span data-text-color="red">r</span> <span data-background-color="yellow">y</span></p>',
    )
  })

  it("renders a font size span of 8 to 72 points", () => {
    expect(html('a <span style="font-size: 14pt">big</span> b')).toBe('<p>a <span style="font-size: 14pt">big</span> b</p>')
    expect(html('<span style="font-size: 90pt">x</span>')).toBe("<p>&lt;span style=&quot;font-size: 90pt&quot;&gt;x&lt;/span&gt;</p>")
  })

  it("renders a document link as plain text with a class", () => {
    expect(html("[Other](x-editor://doc/abc123)")).toBe('<p><span class="x-web-doc-link">Other</span></p>')
  })
})

describe("renderWebMarkdown pictures", () => {
  it("renders a picture with a title as a figure with a caption", () => {
    const out = html('![alt text](blog-figures/a.png "The caption")')
    expect(out).toBe('<figure class="x-web-figure"><img src="blog-figures/a.png" alt="alt text"><figcaption>The caption</figcaption></figure>')
  })

  it("renders width, alignment and caption of an img tag", () => {
    const out = html('<img src="blog-figures/a.png" alt="A" width="320" title="Cap" align="right">')
    expect(out).toBe('<figure class="x-web-figure" data-align="right"><img src="blog-figures/a.png" alt="A" style="width: 320px"><figcaption>Cap</figcaption></figure>')
  })

  it("keeps the link around a picture", () => {
    expect(html("[![x](a.png)](https://example.com)")).toBe('<figure class="x-web-figure"><a href="https://example.com"><img src="a.png" alt="x"></a></figure>')
  })

  it("keeps a picture inside a sentence inline", () => {
    expect(html("see ![x](a.png) here")).toBe('<p>see <img src="a.png" alt="x"> here</p>')
  })

  it("lists local pictures once and skips web pictures", () => {
    const result = renderWebMarkdown("![a](blog-figures/a.png)\n\n![a again](blog-figures/a.png)\n\n![b](https://example.com/b.png)\n\n![c](<blog-figures/c (ink).png>)")
    expect(result.pictures).toEqual(["blog-figures/a.png", "blog-figures/c (ink).png"])
  })

  it("resolves a reference style picture and link", () => {
    expect(html("![x][p] [l][q]\n\n[p]: a.png\n[q]: https://example.com")).toBe('<p><img src="a.png" alt="x"> <a href="https://example.com">l</a></p>')
  })
})

describe("renderWebMarkdown safety", () => {
  it("shows a script tag as text and never as a tag", () => {
    const out = html("hello\n\n<script>alert(1)</script>\n\nafter")
    expect(out).not.toContain("<script")
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
  })

  it("shows an iframe and an inline on* tag as text", () => {
    const out = html('<iframe src="https://x.test"></iframe>\n\nA <img src=x onerror="alert(1)"> B <b onclick="x">c</b>')
    expect(out).not.toContain("<iframe")
    expect(out).not.toContain("<img")
    expect(out).not.toContain("<b ")
    expect(out).toContain("&lt;iframe")
    expect(out).toContain("&lt;img src=x onerror=")
  })

  it("drops a javascript link and keeps its text", () => {
    const out = html("[bad](javascript:alert(1)) and [ok](https://example.com)")
    expect(out).toBe('<p>bad and <a href="https://example.com">ok</a></p>')
  })

  it("drops a javascript picture", () => {
    expect(html("![x](javascript:alert(1))")).toBe("")
  })

  it("refuses a color name outside the 9 names", () => {
    const out = html('<span style="color: red; background: url(x)">r</span>')
    expect(out).not.toContain("<span")
    expect(out).toContain("&lt;span")
  })
})
