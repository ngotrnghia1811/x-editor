import { inkKeyOf, isPictureKey } from "@x-editor/hub"
import { describe, expect, it } from "vitest"
import { pictureKeysOfMarkdown, pictureKeysOfSrc, pictureKeysWithInk, unescapeMarkdownText } from "../src/main/images/markdown-pictures"

// Unit 35E (Q-A 28.4, 29.2): the picture keys of a Markdown text.

// The vectors of the key rule. The same list sits in
// packages/editor/tests/picture-path.test.ts and
// packages/hub/tests/pictures.test.ts. A change of one rule must change all.
const KEY_VECTORS: Array<[string, boolean]> = [
  ["fig.png", true],
  ["blog-figures/fig.png", true],
  ["blog-figures/fig (ink).png", true],
  ["blog-figures/src/a.JPG", true],
  ["Café/é.webp", true],
  ["", false],
  ["/abs/fig.png", false],
  ["../fig.png", false],
  ["a/../fig.png", false],
  ["a/./fig.png", false],
  ["a//fig.png", false],
  ["a\\fig.png", false],
  [".hidden/fig.png", false],
  ["a/.fig.png", false],
  ["a/fig.txt", false],
  ["a/fig", false],
  ["a/ fig.png", false],
  ["a/fig.png ", false],
  ["a/b\u0000.png", false],
  ["a/b\nc.png", false],
  [`${"a".repeat(201)}.png`, false],
  [`${"a/".repeat(8)}fig.png`, false],
]

// Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of a key. The same list sits
// in packages/hub/tests/pictures.test.ts and
// packages/editor/tests/picture-path.test.ts. A change of one rule must
// change all three lists.
const INK_VECTORS: Array<[string, string | null]> = [
  ["fig.png", "fig (ink).png"],
  ["blog-figures/fig.png", "blog-figures/fig (ink).png"],
  ["BLOGPOST/blog-figures/OComp-1.png", "BLOGPOST/blog-figures/OComp-1 (ink).png"],
  ["blog-figures/my fig (v2).png", "blog-figures/my fig (v2) (ink).png"],
  ["blog-figures/fig(ink).png", "blog-figures/fig(ink) (ink).png"],
  ["Café/é.png", "Café/é (ink).png"],
  ["blog-figures/src/Fig.PNG", "blog-figures/src/Fig (ink).png"],
  [`${"a".repeat(190)}.png`, `${"a".repeat(190)} (ink).png`],
  [`${"a".repeat(191)}.png`, null],
  // A copy shows as itself: no second copy.
  ["blog-figures/fig (ink).png", null],
  ["blog-figures/fig (ink).PNG", null],
  ["blog-figures/fig (ink) (ink).png", null],
  // Only a png has a copy.
  ["blog-figures/fig.jpg", null],
  ["blog-figures/fig.jpeg", null],
  ["blog-figures/fig.webp", null],
  ["blog-figures/fig.gif", null],
  ["blog-figures/fig.svg", null],
  ["blog-figures/fig.png.jpg", null],
  ["blog-figures/fig.pngx", null],
  ["blog-figures/fig", null],
  // A key that is no safe key, and the hidden temp file of x-pdf.
  ["", null],
  ["../fig.png", null],
  ["/abs/fig.png", null],
  ["a\\fig.png", null],
  [".hidden/fig.png", null],
  ["a/.fig.png", null],
  ["blog-figures/.x-pdf-abcdef123456.tmp", null],
  [".x-pdf-abcdef123456.tmp", null],
]

describe("the key rule that the desktop shares with the hub", () => {
  it.each(KEY_VECTORS)("isPictureKey(%j) is %s", (key, expected) => {
    expect(isPictureKey(key)).toBe(expected)
  })

  it.each(INK_VECTORS)("inkKeyOf(%j) is %j", (key, expected) => {
    expect(inkKeyOf(key)).toBe(expected)
  })
})

describe("pictureKeysWithInk", () => {
  it("puts the ink copy key after each png key", () => {
    expect(pictureKeysWithInk(["BLOGPOST/blog-figures/a.png", "blog-figures/a.png"])).toEqual([
      "BLOGPOST/blog-figures/a.png",
      "BLOGPOST/blog-figures/a (ink).png",
      "blog-figures/a.png",
      "blog-figures/a (ink).png",
    ])
  })

  it("gives the same answer as inkKeyOf for each row of the shared table", () => {
    for (const [key, ink] of INK_VECTORS) {
      expect(pictureKeysWithInk([key])).toEqual(ink === null ? [key] : [key, ink])
    }
  })

  it("adds no copy for a jpg, for an ink path, or for a hidden temp name", () => {
    expect(pictureKeysWithInk(["a/b.jpg", "a/c (ink).png"])).toEqual(["a/b.jpg", "a/c (ink).png"])
    expect(pictureKeysWithInk(["a/.x-pdf-abcdef123456.tmp"])).toEqual(["a/.x-pdf-abcdef123456.tmp"])
  })

  it("gives each key once", () => {
    expect(pictureKeysWithInk(["a.png", "a (ink).png", "a.png"])).toEqual(["a.png", "a (ink).png"])
  })

  it("names the copy in the folder of the picture after the 35D fallback", () => {
    // A document in a group: near and top keys, each with its own copy.
    expect(pictureKeysWithInk(pictureKeysOfSrc("blog-figures/fig.png", "BLOGPOST"))).toEqual([
      "BLOGPOST/blog-figures/fig.png",
      "BLOGPOST/blog-figures/fig (ink).png",
      "blog-figures/fig.png",
      "blog-figures/fig (ink).png",
    ])
  })

  it("keeps a refused path refused, so it gets no copy", () => {
    expect(pictureKeysWithInk(pictureKeysOfSrc("../../fig.png", "Work"))).toEqual([])
    expect(pictureKeysWithInk(pictureKeysOfSrc("/etc/fig.png", ""))).toEqual([])
    expect(pictureKeysWithInk(pictureKeysOfSrc(".git/fig.png", "Work"))).toEqual([])
  })

  it("gives a path that already ends with (ink) as itself", () => {
    expect(pictureKeysWithInk(pictureKeysOfSrc("blog-figures/fig%20(ink).png", "Work"))).toEqual([
      "Work/blog-figures/fig (ink).png",
      "blog-figures/fig (ink).png",
    ])
  })

  it("does not change the keys that pictureKeysOfMarkdown gives for the text", () => {
    expect(pictureKeysOfMarkdown("![a](blog-figures/a.png)", "")).toEqual(["blog-figures/a.png"])
  })
})

// The key part of `resolvePictureSrc` and `resolvePictureCandidates` of the
// editor. The vectors come from packages/editor/tests/picture-path.test.ts.
describe("pictureKeysOfSrc", () => {
  it("resolves a path against the folder of the .md file at the top", () => {
    expect(pictureKeysOfSrc("blog-figures/fig.png", "")).toEqual(["blog-figures/fig.png"])
    expect(pictureKeysOfSrc("./blog-figures/fig.png", "")).toEqual(["blog-figures/fig.png"])
    expect(pictureKeysOfSrc("fig.png", "")).toEqual(["fig.png"])
  })

  it("gives the key next to the document first and the key from the top second", () => {
    // The real case: BLOGPOST/BlogPost-OComp.md holds blog-figures/<name>.png.
    expect(pictureKeysOfSrc("blog-figures/OComp-1.png", "BLOGPOST")).toEqual(["BLOGPOST/blog-figures/OComp-1.png", "blog-figures/OComp-1.png"])
    expect(pictureKeysOfSrc("fig.png", "Work")).toEqual(["Work/fig.png", "fig.png"])
    expect(pictureKeysOfSrc("./a/../fig.png", "Work")).toEqual(["Work/fig.png", "fig.png"])
    expect(pictureKeysOfSrc("figs/fig.png", "Work")).toEqual(["Work/figs/fig.png", "figs/fig.png"])
  })

  it("gives one key for a path that goes up from the group", () => {
    expect(pictureKeysOfSrc("../blog-figures/fig.png", "Work")).toEqual(["blog-figures/fig.png"])
    expect(pictureKeysOfSrc("a/../../fig.png", "Work")).toEqual(["fig.png"])
  })

  it("reads the encoded forms of a name the same way for both keys", () => {
    const expected = ["Work/blog-figures/fig (ink).png", "blog-figures/fig (ink).png"]
    expect(pictureKeysOfSrc("blog-figures/fig%20(ink).png", "Work")).toEqual(expected)
    expect(pictureKeysOfSrc("blog-figures/fig (ink).png", "Work")).toEqual(expected)
    expect(pictureKeysOfSrc("blog-figures/fig%20%28ink%29.png", "Work")).toEqual(expected)
  })

  it("keeps a lone percent sign in a name and drops a query and a fragment", () => {
    expect(pictureKeysOfSrc("a/100%.png", "")).toEqual(["a/100%.png"])
    expect(pictureKeysOfSrc("a/100%25.png", "")).toEqual(["a/100%.png"])
    expect(pictureKeysOfSrc("blog-figures/fig.png?raw=1", "")).toEqual(["blog-figures/fig.png"])
    expect(pictureKeysOfSrc("blog-figures/fig.png#x", "")).toEqual(["blog-figures/fig.png"])
  })

  it("gives no key for a path that leaves the sync folder, and no fallback key", () => {
    expect(pictureKeysOfSrc("../fig.png", "")).toEqual([])
    expect(pictureKeysOfSrc("../../fig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("../fig.png", "Work")).toEqual(["fig.png"])
    expect(pictureKeysOfSrc("a/../../../fig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("a/../../fig.png", "")).toEqual([])
    expect(pictureKeysOfSrc("%2e%2e/fig.png", "")).toEqual([])
    expect(pictureKeysOfSrc("%2e%2e/%2e%2e/fig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("..%2Ffig.png", "Work")).toEqual([])
  })

  it("gives no key for an absolute path, a backslash and an encoded slash", () => {
    expect(pictureKeysOfSrc("/etc/fig.png", "")).toEqual([])
    expect(pictureKeysOfSrc("/Users/me/fig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("a\\fig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("a%5Cfig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("a%2Ffig.png", "Work")).toEqual([])
  })

  it("gives no key for a hidden part and a key that is too long", () => {
    expect(pictureKeysOfSrc(".git/fig.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("a/.fig.png", "")).toEqual([])
    expect(pictureKeysOfSrc(`${"a/".repeat(9)}fig.png`, "")).toEqual([])
    // Eight parts fit at the top. The group folder makes the first key too long, so no key.
    expect(pictureKeysOfSrc(`${"a/".repeat(7)}fig.png`, "")).toEqual([`${"a/".repeat(7)}fig.png`])
    expect(pictureKeysOfSrc(`${"a/".repeat(7)}fig.png`, "Work")).toEqual([])
  })

  it("leaves the paths of unit 35A to the 35A rule, from any document", () => {
    expect(pictureKeysOfSrc("images/photo.png", "")).toEqual([])
    expect(pictureKeysOfSrc("images/photo.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("images/my%20photo.png", "Work")).toEqual([])
    expect(pictureKeysOfSrc("../images/photo.png", "Work")).toEqual([])
  })

  it("treats a deeper path in the images folder as a picture of the sync folder", () => {
    expect(pictureKeysOfSrc("images/sub/photo.png", "")).toEqual(["images/sub/photo.png"])
    expect(pictureKeysOfSrc("images/sub/photo.png", "Work")).toEqual(["Work/images/sub/photo.png", "images/sub/photo.png"])
  })

  it("gives no key for a path that is no local image path", () => {
    for (const src of [
      "https://example.com/a.png",
      "http://example.com/a.png",
      "data:image/png;base64,AAAA",
      "//example.com/a.png",
      "file:///tmp/a.png",
      "x-editor-image://picture/a.png",
      "#fig.png",
      "",
      "notes/report.pdf",
      "blog-figures/",
      "blog-figures",
      "a/fig.bmp",
      "a/fig.tiff",
    ]) {
      expect(pictureKeysOfSrc(src, "Work")).toEqual([])
      expect(pictureKeysOfSrc(src, "")).toEqual([])
    }
  })

  it("accepts every image type of unit 35A", () => {
    for (const extension of ["png", "jpg", "jpeg", "gif", "webp", "svg", "PNG"]) {
      expect(pictureKeysOfSrc(`a/fig.${extension}`, "")).toEqual([`a/fig.${extension}`])
    }
  })
})

describe("unescapeMarkdownText", () => {
  it("decodes the escapes and the character references of a link text", () => {
    expect(unescapeMarkdownText("a\\(b\\).png")).toBe("a(b).png")
    expect(unescapeMarkdownText("a&amp;b&lt;&gt;&quot;&#39;&apos;.png")).toBe("a&b<>\"''.png")
    expect(unescapeMarkdownText("&#x41;&#65;")).toBe("AA")
  })

  it("keeps a text that is no escape and no known reference", () => {
    expect(unescapeMarkdownText("a\\b")).toBe("a\\b")
    expect(unescapeMarkdownText("AT&T &nosuch; &#0; &#xD800; &")).toBe("AT&T &nosuch; &#0; &#xD800; &")
  })
})

describe("pictureKeysOfMarkdown", () => {
  it("reads a plain image, an image with a title, and an image with a pointed path", () => {
    const text = [
      "![one](blog-figures/one.png)",
      '![two](blog-figures/two.png "A title")',
      "![three](<blog-figures/three (ink).png>)",
      "![four](blog-figures/four%20(ink).png)",
      "![five](<blog-figures/five six.png> 'Quoted')",
      "![six](  blog-figures/seven.png  )",
      "![eight](blog-figures/eight.png (Round title))",
    ].join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual([
      "blog-figures/one.png",
      "blog-figures/two.png",
      "blog-figures/three (ink).png",
      "blog-figures/four (ink).png",
      "blog-figures/five six.png",
      "blog-figures/seven.png",
      "blog-figures/eight.png",
    ])
  })

  it("reads an alt text with brackets, escapes, and a link inside", () => {
    expect(pictureKeysOfMarkdown("![a [b] c](x/one.png)", "")).toEqual(["x/one.png"])
    expect(pictureKeysOfMarkdown("![a \\] c](x/one.png)", "")).toEqual(["x/one.png"])
    expect(pictureKeysOfMarkdown("![a [link](https://example.com) c](x/one.png)", "")).toEqual(["x/one.png"])
    expect(pictureKeysOfMarkdown("![](x/one.png)", "")).toEqual(["x/one.png"])
  })

  it("reads the escapes of a destination", () => {
    expect(pictureKeysOfMarkdown("![a](x/fig\\(1\\).png)", "")).toEqual(["x/fig(1).png"])
  })

  it("reads a picture that sits inside a link", () => {
    const text = '[![alt](menu-figures/fig.png "Cap")](https://example.com/page)\n\n[<img src="menu-figures/two.png" alt="wide" width="150" align="center">](https://example.com/b)'
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["menu-figures/fig.png", "menu-figures/two.png"])
  })

  it("reads the img tag of unit 36B and a lenient img tag", () => {
    const text = [
      '<img src="blog-figures/cumu-01-glance.png" alt="1.00" width="876">',
      '<img src="blog-figures/a.png" alt="a" width="300" title="Cap" align="center">',
      "<img alt='b' src='blog-figures/b.png'>",
      "<IMG SRC=blog-figures/c.png />",
      '<img\n  src="blog-figures/d.png"\n  width="100">',
      '<img src="blog-figures/e&amp;f.png">',
    ].join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual([
      "blog-figures/cumu-01-glance.png",
      "blog-figures/a.png",
      "blog-figures/b.png",
      "blog-figures/c.png",
      "blog-figures/d.png",
      "blog-figures/e&f.png",
    ])
  })

  it("reads a quoted attribute that holds a > sign", () => {
    expect(pictureKeysOfMarkdown('<img alt="a > b" src="x/one.png" width="40">', "")).toEqual(["x/one.png"])
  })

  it("puts the images first and the img tags second, with each key once", () => {
    const text = '<img src="x/b.png" width="40">\n\n![a](x/a.png)\n\n![again](x/a.png)\n\n<img src="x/b.png" width="40">'
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["x/a.png", "x/b.png"])
  })

  it("gives the key next to the document and the key from the top for a document in a group", () => {
    expect(pictureKeysOfMarkdown("![a](blog-figures/f.png)", "BLOGPOST")).toEqual(["BLOGPOST/blog-figures/f.png", "blog-figures/f.png"])
    expect(pictureKeysOfMarkdown('<img src="../blog-figures/f.png" width="40">', "BLOGPOST")).toEqual(["blog-figures/f.png"])
  })

  it("skips a fenced code block, with backticks or tildes", () => {
    const text = [
      "![before](x/before.png)",
      "```md",
      "![code](x/code.png)",
      '<img src="x/code-tag.png" width="40">',
      "```",
      "~~~",
      "![tilde](x/tilde.png)",
      "~~~",
      "![after](x/after.png)",
    ].join("\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["x/before.png", "x/after.png"])
  })

  it("ends a fence only with a fence of the same character and at least the same length", () => {
    const text = ["````", "![a](x/a.png)", "```", "![b](x/b.png)", "~~~~", "![c](x/c.png)", "````", "![d](x/d.png)"].join("\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["x/d.png"])
  })

  it("lets an open fence run to the end of the text", () => {
    expect(pictureKeysOfMarkdown("![a](x/a.png)\n```\n![b](x/b.png)\n", "")).toEqual(["x/a.png"])
  })

  it("does not take three backticks on one line for a fence", () => {
    expect(pictureKeysOfMarkdown("```inline``` ![a](x/a.png)\n\n![b](x/b.png)", "")).toEqual(["x/a.png", "x/b.png"])
  })

  it("skips a code span and keeps the text around it", () => {
    const text = "Use `![a](x/a.png)` and ``![b](x/b.png) with ` inside`` then ![c](x/c.png) and `<img src=\"x/d.png\" width=\"40\">`."
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["x/c.png"])
  })

  it("lets a lone backtick hide nothing", () => {
    expect(pictureKeysOfMarkdown("A ` lone mark.\n\n![a](x/a.png)\n\nAnother ` mark.", "")).toEqual(["x/a.png"])
    expect(pictureKeysOfMarkdown("A \\` escaped ![a](x/a.png) \\` mark.", "")).toEqual(["x/a.png"])
  })

  it("skips web, data, hash, and 35A addresses and a path with no image extension", () => {
    const text = [
      "![web](https://example.com/a.png)",
      "![data](data:image/png;base64,AAAA)",
      "![slash](//example.com/a.png)",
      "![hash](#fig.png)",
      "![dropped](images/photo.png)",
      "![doc](notes/report.pdf)",
      "![empty]()",
      '<img src="https://example.com/b.png" width="40">',
      "![keep](x/keep.png)",
    ].join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["x/keep.png"])
  })

  it("skips a refused path", () => {
    const text = ["![a](../outside.png)", "![b](/etc/passwd.png)", "![c](a\\b.png)", "![d](.git/x.png)", "![e](x/ok.png)"].join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual(["x/ok.png"])
  })

  it("skips text that is no image", () => {
    const text = [
      "A link [a](x/a.png) is no picture.",
      "A bang \\![b](x/b.png) is escaped.",
      "![broken](x/c.png",
      "![broken two] (x/d.png)",
      "![spaces](x/with space.png)",
      "![long title](x/e.png \"unclosed)",
      '<img alt="no src" width="40">',
      '<img src="x/f.png" width="40"',
      "<imgx src=\"x/g.png\">",
    ].join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toEqual([])
  })

  it("reads a text with Windows line ends", () => {
    expect(pictureKeysOfMarkdown("![a](x/a.png)\r\n\r\n```\r\n![b](x/b.png)\r\n```\r\n\r\n![c](x/c.png)\r\n", "")).toEqual(["x/a.png", "x/c.png"])
  })

  it("gives the keys of a real blog post", () => {
    const text = [
      "# BlogPost-OComp",
      "",
      '<img src="blog-figures/ocom-01-glance.png" alt="Glance" width="876">',
      "",
      "Some text with `inline code` and a [link](https://example.com).",
      "",
      "![Flow](blog-figures/ocom-04-evaluation-flow.png)",
      "",
      "![Flow again](blog-figures/ocom-04-evaluation-flow.png)",
    ].join("\n")
    expect(pictureKeysOfMarkdown(text, "BLOGPOST")).toEqual([
      "BLOGPOST/blog-figures/ocom-04-evaluation-flow.png",
      "blog-figures/ocom-04-evaluation-flow.png",
      "BLOGPOST/blog-figures/ocom-01-glance.png",
      "blog-figures/ocom-01-glance.png",
    ])
  })

  it("stops at the limit", () => {
    const text = Array.from({ length: 50 }, (_, index) => `![n](x/${index}.png)`).join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toHaveLength(50)
    expect(pictureKeysOfMarkdown(text, "", 10)).toEqual(Array.from({ length: 10 }, (_, index) => `x/${index}.png`))
    // Two keys for each picture in a group: 5 pictures fill 10 keys.
    expect(pictureKeysOfMarkdown(text, "Work", 10)).toHaveLength(10)
    const tags = Array.from({ length: 50 }, (_, index) => `<img src="y/${index}.png" width="40">`).join("\n\n")
    expect(pictureKeysOfMarkdown(tags, "", 7)).toHaveLength(7)
    expect(pictureKeysOfMarkdown(text, "", 0)).toEqual([])
  })

  it("uses the cap of 800 keys of the page by default", () => {
    const text = Array.from({ length: 900 }, (_, index) => `![n](x/${index}.png)`).join("\n\n")
    expect(pictureKeysOfMarkdown(text, "")).toHaveLength(800)
  })

  it("reads a hostile text in a short time", () => {
    const started = Date.now()
    const size = 1_000_000
    pictureKeysOfMarkdown("<img \"".repeat(size / 6), "")
    pictureKeysOfMarkdown("<img src=\"".repeat(size / 10), "")
    pictureKeysOfMarkdown("![".repeat(size / 2), "")
    pictureKeysOfMarkdown("![a](<".repeat(size / 6), "")
    pictureKeysOfMarkdown("![a](x.png \"".repeat(size / 12), "")
    pictureKeysOfMarkdown("`".repeat(size), "")
    pictureKeysOfMarkdown(Array.from({ length: 1400 }, (_, index) => "`".repeat(index + 1)).join(" "), "")
    pictureKeysOfMarkdown("[".repeat(size), "")
    pictureKeysOfMarkdown("```\n".repeat(size / 4), "")
    expect(Date.now() - started).toBeLessThan(3_000)
  })
})
