import { describe, expect, it } from "vitest"
import {
  buildExportHtml,
  EXPORT_FILES_TOKEN,
  exportCss,
  exportHtmlFileName,
  exportPictureName,
  filesFolderAddress,
  MAX_EXPORT_FILES,
  MAX_FILE_PICTURE_BYTES,
  MAX_INLINE_PICTURE_BYTES,
  missingNotice,
  pictureDataUri,
  planExport,
  rewritePictures,
  type ExportPicture,
} from "../src/web-view/web-export"
import { renderWebMarkdown } from "../src/web-view/web-render"
import type { WebNode } from "../src/web-view/web-tree"

// Unit 37A: the pure rules of Export HTML.

const PNG: ExportPicture = { bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), type: "image/png" }

function pictureSources(html: string): string[] {
  return [...html.matchAll(/<img [^>]*src="([^"]*)"/g)].map((match) => match[1] ?? "")
}

describe("the file name of an exported page", () => {
  it("is the slug of the title with .html", () => {
    expect(exportHtmlFileName("My Blog Post")).toBe("my-blog-post.html")
    expect(exportHtmlFileName("")).toBe("untitled.html")
  })
})

describe("the picture names in the files folder", () => {
  it("keeps the last path segment and decodes it", () => {
    expect(exportPictureName("blog-figures/fig%20one.png", new Set())).toBe("fig one.png")
    expect(exportPictureName("images/a.png", new Set())).toBe("a.png")
  })

  it("replaces separators and unsafe characters and drops leading dots", () => {
    expect(exportPictureName("x/..%2Fevil.png", new Set())).toBe("evil.png")
    expect(exportPictureName("x/a:b*c?.png", new Set())).toBe("a b c .png")
    expect(exportPictureName("x/.hidden.png", new Set())).toBe("hidden.png")
    expect(exportPictureName("x/%E0%A4%A", new Set())).not.toContain("/")
  })

  it("gives two pictures with the same name different names", () => {
    const used = new Set<string>()
    expect(exportPictureName("one/fig.png", used)).toBe("fig.png")
    expect(exportPictureName("two/fig.png", used)).toBe("fig 2.png")
    expect(exportPictureName("three/FIG.png", used)).toBe("FIG 3.png")
  })

  it("cuts a long name to 120 characters and keeps the extension", () => {
    const name = exportPictureName(`x/${"a".repeat(300)}.png`, new Set())
    expect(name.length).toBe(120)
    expect(name.endsWith(".png")).toBe(true)
  })

  it("has a fallback name", () => {
    expect(exportPictureName("", new Set())).toBe("picture")
    expect(exportPictureName("x/...", new Set())).toBe("picture")
  })
})

describe("the data address of a picture", () => {
  it("is base64 for an image type that a page can show", () => {
    expect(pictureDataUri(PNG)).toBe("data:image/png;base64,iVBORw0KGgo=")
  })

  it("is null for SVG and for other types", () => {
    expect(pictureDataUri({ bytes: new Uint8Array([60, 115]), type: "image/svg+xml" })).toBeNull()
    expect(pictureDataUri({ bytes: new Uint8Array([1]), type: "text/html" })).toBeNull()
  })

  it("handles a picture that is larger than one chunk", () => {
    const big = new Uint8Array(100_000).fill(65)
    const uri = pictureDataUri({ bytes: big, type: "image/gif" })
    expect(uri?.startsWith("data:image/gif;base64,")).toBe(true)
    expect(atob((uri ?? "").split(",")[1] ?? "").length).toBe(100_000)
  })
})

describe("the picture rewrite", () => {
  it("changes the src of each picture that has a new address and leaves the others", () => {
    const { nodes } = renderWebMarkdown("![a](images/a.png)\n\n![b](images/b.png)\n\n![c](https://example.com/c.png)")
    const out = rewritePictures(nodes, new Map([["images/a.png", "new/a.png"]]))
    const html = buildExportHtml({ title: "t", nodes: out })
    expect(pictureSources(html)).toEqual(["new/a.png", "images/b.png", "https://example.com/c.png"])
  })

  it("does not change the nodes that it got", () => {
    const { nodes } = renderWebMarkdown("![a](images/a.png)")
    const before = JSON.stringify(nodes)
    rewritePictures(nodes, new Map([["images/a.png", "x.png"]]))
    expect(JSON.stringify(nodes)).toBe(before)
  })
})

describe("the files folder address", () => {
  it("encodes the folder name for a URL", () => {
    expect(filesFolderAddress("post files/a b.png")).toBe(`${EXPORT_FILES_TOKEN}/post%20files%2Fa%20b.png`)
    expect(filesFolderAddress("fig one.png")).toBe(`${EXPORT_FILES_TOKEN}/fig%20one.png`)
  })
})

describe("the export plan", () => {
  const { nodes, pictures } = renderWebMarkdown("# Post\n\n![One](blog-figures/one.png)\n\n![Two](blog-figures/two.png \"Caption\")\n\n![Web](https://example.com/w.png)")

  it("lists only the local pictures of the page", () => {
    expect(pictures).toEqual(["blog-figures/one.png", "blog-figures/two.png"])
  })

  it("in files mode returns the files and the token paths", () => {
    const plan = planExport({
      title: "Post",
      nodes,
      pictures: new Map([
        ["blog-figures/one.png", PNG],
        ["blog-figures/two.png", PNG],
      ]),
      mode: "files",
    })
    expect(plan.files.map((file) => file.name)).toEqual(["one.png", "two.png"])
    expect(plan.missing).toEqual([])
    expect(pictureSources(plan.html)).toEqual([
      `${EXPORT_FILES_TOKEN}/one.png`,
      `${EXPORT_FILES_TOKEN}/two.png`,
      "https://example.com/w.png",
    ])
  })

  it("in inline mode puts the bytes in the page and returns no file", () => {
    const plan = planExport({
      title: "Post",
      nodes,
      pictures: new Map([
        ["blog-figures/one.png", PNG],
        ["blog-figures/two.png", PNG],
      ]),
      mode: "inline",
    })
    expect(plan.files).toEqual([])
    expect(pictureSources(plan.html)[0]).toBe("data:image/png;base64,iVBORw0KGgo=")
    expect(pictureSources(plan.html)[2]).toBe("https://example.com/w.png")
  })

  it("keeps the path of a picture that could not be read and lists it", () => {
    const plan = planExport({
      title: "Post",
      nodes,
      pictures: new Map([
        ["blog-figures/one.png", PNG],
        ["blog-figures/two.png", null],
      ]),
      mode: "files",
    })
    expect(plan.missing).toEqual(["blog-figures/two.png"])
    expect(pictureSources(plan.html)).toEqual([`${EXPORT_FILES_TOKEN}/one.png`, "blog-figures/two.png", "https://example.com/w.png"])
  })

  it("leaves out a picture over the size cap and says why", () => {
    const huge: ExportPicture = { bytes: new Uint8Array(MAX_INLINE_PICTURE_BYTES + 1), type: "image/png" }
    const inline = planExport({ title: "Post", nodes, pictures: new Map([["blog-figures/one.png", huge]]), mode: "inline" })
    expect(inline.missing).toEqual(["blog-figures/one.png (too large)"])
    const files = planExport({ title: "Post", nodes, pictures: new Map([["blog-figures/one.png", huge]]), mode: "files" })
    expect(files.missing).toEqual([])
    const tooBig: ExportPicture = { bytes: new Uint8Array(MAX_FILE_PICTURE_BYTES + 1), type: "image/png" }
    const refused = planExport({ title: "Post", nodes, pictures: new Map([["blog-figures/one.png", tooBig]]), mode: "files" })
    expect(refused.missing).toEqual(["blog-figures/one.png (too large)"])
  })

  it("leaves out a type that a page cannot show in inline mode", () => {
    const svg: ExportPicture = { bytes: new Uint8Array([60]), type: "image/svg+xml" }
    const plan = planExport({ title: "Post", nodes, pictures: new Map([["blog-figures/one.png", svg]]), mode: "inline" })
    expect(plan.missing).toEqual(["blog-figures/one.png (type not allowed)"])
  })

  it("stops at the cap of files", () => {
    const many: WebNode[] = []
    const pictures = new Map<string, ExportPicture>()
    for (let index = 0; index < MAX_EXPORT_FILES + 2; index += 1) {
      many.push({ tag: "img", attrs: { src: `images/p${index}.png` } })
      pictures.set(`images/p${index}.png`, PNG)
    }
    const plan = planExport({ title: "Many", nodes: many, pictures, mode: "files" })
    expect(plan.files.length).toBe(MAX_EXPORT_FILES)
    expect(plan.missing).toEqual(["images/p200.png (page too large)", "images/p201.png (page too large)"])
  })

  it("gives two pictures with the same file name two names", () => {
    const two = renderWebMarkdown("![a](one/fig.png)\n\n![b](two/fig.png)")
    const plan = planExport({
      title: "Same",
      nodes: two.nodes,
      pictures: new Map([
        ["one/fig.png", PNG],
        ["two/fig.png", PNG],
      ]),
      mode: "files",
    })
    expect(plan.files.map((file) => file.name)).toEqual(["fig.png", "fig 2.png"])
    expect(pictureSources(plan.html)).toEqual([`${EXPORT_FILES_TOKEN}/fig.png`, `${EXPORT_FILES_TOKEN}/fig%202.png`])
  })
})

describe("the missing picture notice", () => {
  it("is empty for no picture", () => {
    expect(missingNotice([])).toBe("")
  })

  it("names one picture", () => {
    expect(missingNotice(["a.png"])).toBe("Export HTML: 1 picture not included: a.png. The page keeps its path.")
  })

  it("names at most five pictures and counts the rest", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"]
    expect(missingNotice(names)).toBe("Export HTML: 7 pictures not included: a, b, c, d, e and 2 more. The page keeps their paths.")
  })
})

describe("the page of the export", () => {
  it("is one self-contained page with the style inside", () => {
    const { nodes } = renderWebMarkdown("# Title\n\nText")
    const html = buildExportHtml({ title: "A post", nodes })
    expect(html.startsWith("<!doctype html>")).toBe(true)
    expect(html).toContain("<title>A post</title>")
    expect(html).toContain("<style>")
    expect(html).toContain(".x-web-page")
    expect(html).toContain("--x-color-text-gray")
    expect(html).toContain("prefers-color-scheme: dark")
    expect(html).toContain('<article class="x-web-page">')
    expect(html).not.toMatch(/<link[ >]/)
    expect(html).not.toMatch(/<script/i)
  })

  it("escapes the title and falls back for an empty title", () => {
    expect(buildExportHtml({ title: "<script>alert(1)</script> & co", nodes: [] })).toContain("<title>&lt;script&gt;alert(1)&lt;/script&gt; &amp; co</title>")
    expect(buildExportHtml({ title: "  ", nodes: [] })).toContain("<title>Untitled</title>")
  })

  it("passes the nodes through the allowlist again", () => {
    const evil: WebNode[] = [{ tag: "script", children: ["alert(1)"] }, { tag: "p", attrs: { onclick: "x()" }, children: ["ok"] }]
    const html = buildExportHtml({ title: "t", nodes: evil })
    expect(html).not.toContain("alert(1)")
    expect(html).not.toContain("onclick")
    expect(html).toContain("<p>ok</p>")
  })

  it("holds the style text once", () => {
    const html = buildExportHtml({ title: "t", nodes: [] })
    expect(html.split(exportCss()).length).toBe(2)
  })
})
