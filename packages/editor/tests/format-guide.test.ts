import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { markerOf } from "../src/columns/columns-markdown"
import { FORMAT_GUIDE_MARKDOWN } from "../src/guide/format-guide"
import { FORMAT_GUIDE_ID, FORMAT_GUIDE_TITLE, findFormatGuide } from "../src/guide/format-guide-logic"
import { parseImgTag } from "../src/images/image-logic"
import { documentIdFromHref } from "../src/links/document-link"
import { COLOR_NAMES, parseColorOpenTag } from "../src/markdown/color-logic"
import { extractFrontmatter } from "../src/markdown/frontmatter"
import { isMathBlockLanguage, mathDollarPositions } from "../src/markdown/math-logic"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"
import { parseSizeOpenTag, SIZE_LIST } from "../src/markdown/size-logic"
import { findTags } from "../src/tags/tag-rule"
import { THEME_NAMES } from "../src/themes"
import { detailsColor } from "../src/toggle/toggle-markdown"

// Unit 38F (Q-A 34.5): the format guide `docs/x-editor-format-guide.md` is the
// text that other agents read to write a fully formatted x-editor file. Each
// feature shows the raw text in a fence, and then the same text live. These
// tests prove that the guide is true: the live text is the fence text, the
// real parsers of x-editor read every form, and the "do not write" rules fail
// in the real parsers. The byte-for-byte round trip through the real editor
// runs in `scripts/verify-groups-browser.mjs` (the editor needs a browser).

const GUIDE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../docs/x-editor-format-guide.md")
const guide = FORMAT_GUIDE_MARKDOWN

interface Example {
  readonly heading: string
  readonly fence: string
  readonly content: string
  // The text after "It shows this:", or null for a fence with no live part.
  readonly live: string | null
}

// Every "Write this:" block. A block is: the line "Write this:", a blank
// line, a fence of the language `markdown`, the text, the closing fence. The
// optional live part is: a blank line, "It shows this:", a blank line, and
// the same lines again.
function readExamples(text: string): Example[] {
  const lines = text.split("\n")
  const found: Example[] = []
  let heading = ""
  let inFence: string | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ""
    const fenceOpen = /^(`{3,})/.exec(line)
    if (inFence !== null) {
      if (line === inFence) inFence = null
      continue
    }
    if (line.startsWith("## ")) heading = line.slice(3)
    if (line === "Write this:") {
      const open = /^(`{3,})markdown$/.exec(lines[i + 2] ?? "")
      if (lines[i + 1] !== "" || !open) throw new Error(`bad example start at line ${i + 1}`)
      const fence = open[1] ?? "```"
      let end = i + 3
      while (lines[end] !== fence) {
        end += 1
        if (end >= lines.length) throw new Error(`fence not closed at line ${i + 3}`)
      }
      const body = lines.slice(i + 3, end)
      const content = body.join("\n")
      let live: string | null = null
      if (lines[end + 1] === "" && lines[end + 2] === "It shows this:" && lines[end + 3] === "") {
        const from = end + 4
        const liveLines = lines.slice(from, from + body.length)
        live = liveLines.join("\n")
      }
      found.push({ heading, fence, content, live })
      i = end
      continue
    }
    if (fenceOpen) inFence = fenceOpen[1] ?? "```"
  }
  return found
}

const examples = readExamples(guide)
const exampleOf = (heading: string): Example => {
  const found = examples.find((example) => example.heading === heading)
  if (!found) throw new Error(`no example under "${heading}"`)
  return found
}

describe("the file", () => {
  it("is the file in the repository", () => {
    expect(guide).toBe(readFileSync(GUIDE_PATH, "utf-8"))
  })

  it("starts with the title and has no frontmatter block of its own", () => {
    expect(guide.startsWith("# x-editor format guide\n")).toBe(true)
    const parsed = extractFrontmatter(guide)
    expect(parsed.theme).toBeNull()
    expect(parsed.body).toBe(guide)
  })

  it("has one rules list at the top and one example for each feature", () => {
    const headings = guide.split("\n").filter((line) => line.startsWith("## "))
    expect(headings[0]).toBe("## Rules for agents")
    expect(examples.map((example) => example.heading)).toEqual([
      "Document theme",
      "Headings",
      "Text styles",
      "Text size",
      "Text color",
      "Background color",
      "Size, color and background together",
      "Marker for open work",
      "Links",
      "Links to other documents",
      "Lists",
      "Quote",
      "Code block",
      "Table",
      "Horizontal rule",
      "Toggle",
      "Colored toggle",
      "Columns",
      "Columns with widths",
      "Images",
      "Image with width and alignment",
      "Inline math",
      "Money stays text",
      "Block math",
      "Tags",
    ])
  })

  it("uses LF line ends, no tab, no trailing space, and one final newline", () => {
    expect(guide).not.toContain("\r")
    expect(guide).not.toContain("\t")
    expect(guide.split("\n").some((line) => line !== line.trimEnd())).toBe(false)
    expect(guide.endsWith("\n")).toBe(true)
    expect(guide.endsWith("\n\n")).toBe(false)
  })
})

describe("the live text of each example", () => {
  it("is the fence text, byte for byte, in every example but the frontmatter", () => {
    for (const example of examples) {
      if (example.heading === "Document theme") {
        // WHY: a frontmatter block works only at the top of a file, so it
        // has no live part in the middle of the guide.
        expect(example.live, example.heading).toBeNull()
        continue
      }
      expect(example.live, example.heading).toBe(example.content)
    }
  })

  it("is followed by a blank line or the end of the file", () => {
    const lines = guide.split("\n")
    for (const example of examples) {
      if (example.live === null) continue
      const start = lines.findIndex((_, index) => lines[index] === "It shows this:" && lines.slice(index + 2, index + 2 + example.live!.split("\n").length).join("\n") === example.live)
      const after = lines[start + 2 + example.live.split("\n").length]
      expect(after === "" || after === undefined, example.heading).toBe(true)
    }
  })

  it("uses a fence longer than any fence inside the text", () => {
    for (const example of examples) {
      const longest = Math.max(0, ...(example.content.match(/`{3,}/g) ?? []).map((run) => run.length))
      expect(example.fence.length, example.heading).toBeGreaterThan(longest)
    }
    expect(exampleOf("Code block").fence).toBe("````")
  })
})

describe("the forms of the examples, read by the real parsers", () => {
  it("frontmatter: the theme and another key", () => {
    const parsed = extractFrontmatter(`${exampleOf("Document theme").content}\n`)
    expect(parsed.theme).toBe("nord")
    expect(parsed.extras.entries).toEqual([{ type: "pair", key: "title", value: "Meeting notes" }])
    expect(parsed.body.startsWith("The first paragraph")).toBe(true)
  })

  it("the guide names the 15 themes of the editor", () => {
    const line = guide.split("\n").find((entry) => entry.startsWith("The 15 theme names are"))
    expect(line).toBeDefined()
    const names = (line ?? "").replace("The 15 theme names are ", "").replace(" and ", ", ").replace(/\.$/, "").split(", ")
    expect(names).toEqual([...THEME_NAMES])
    expect(extractFrontmatter(`---\ntheme: ${names[names.length - 1]}\n---\n\nx`).theme).toBe("master")
  })

  it("headings: the six levels", () => {
    const lines = exampleOf("Headings").content.split("\n").filter((line) => line !== "")
    expect(lines.map((line) => /^(#{1,6}) /.exec(line)?.[1]?.length)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it("text size: every span reads as a whole point size from 8 to 72", () => {
    const tags = exampleOf("Text size").content.match(/<span[^>]*>/g) ?? []
    expect(tags.map((tag) => parseSizeOpenTag(tag))).toEqual([8, 14, 24, 72])
    for (const size of [8, 14, 24, 72]) expect(SIZE_LIST).toContain(size)
  })

  it("text color and background color: the nine names", () => {
    for (const [heading, kind] of [
      ["Text color", "text"],
      ["Background color", "background"],
    ] as const) {
      const tags = exampleOf(heading).content.match(/<span[^>]*>/g) ?? []
      const read = tags.map((tag) => parseColorOpenTag(tag))
      expect(read.map((item) => item?.kind), heading).toEqual(COLOR_NAMES.map(() => kind))
      expect(read.map((item) => item?.name), heading).toEqual([...COLOR_NAMES])
    }
  })

  it("the rules list the nine colors in the same order", () => {
    expect(guide).toContain(`Use these color names in lower case: ${COLOR_NAMES.join(", ")}.`)
  })

  it("size, color and background together: size outside, then text color, then background", () => {
    const tags = exampleOf("Size, color and background together").content.match(/<span[^>]*>/g) ?? []
    expect(parseSizeOpenTag(tags[0] ?? "")).toBe(14)
    expect(parseColorOpenTag(tags[1] ?? "")).toEqual({ kind: "text", name: "red" })
    expect(parseColorOpenTag(tags[2] ?? "")).toEqual({ kind: "background", name: "yellow" })
  })

  it("the marker for open work: a pink background span, as the user wrote it", () => {
    const content = exampleOf("Marker for open work").content
    expect(content.startsWith('<span style="background-color: pink">TODO:</span> Authors and affiliations.')).toBe(true)
    expect(parseColorOpenTag('<span style="background-color: pink">')).toEqual({ kind: "background", name: "pink" })
    expect(content).toContain("(source: author line of `main.tex`, a placeholder today)")
  })

  it("links and the link to a document", () => {
    expect(exampleOf("Links").content).toMatch(/^\[[^\]]+\]\(https:\/\/[^ )]+ "[^"]+"\)$/)
    const href = /\]\((x-editor:\/\/doc\/[^)]+)\)/.exec(exampleOf("Links to other documents").content)?.[1]
    expect(documentIdFromHref(href)).toBe(FORMAT_GUIDE_ID)
  })

  it("lists: bullets with stars, a nested bullet, ordered items, and tasks", () => {
    const lines = exampleOf("Lists").content.split("\n")
    expect(lines).toContain("* Bullet one")
    expect(lines).toContain("  * Nested bullet")
    expect(lines).toContain("1. First step")
    expect(lines).toContain("* [ ] Open task")
    expect(lines).toContain("* [x] Done task")
  })

  it("table: padded cells and an alignment row", () => {
    const rows = exampleOf("Table").content.split("\n")
    expect(new Set(rows.map((row) => row.length)).size).toBe(1)
    expect(rows[1]).toBe("| :---- | ----: | :---: |")
  })

  it("toggle: the form that the toggle writer uses, and a colored toggle", () => {
    expect(exampleOf("Toggle").content).toBe("<details>\n<summary>Toggle title</summary>\n\nThe body of the toggle.\n\n</details>")
    expect(detailsColor('<details style="background-color: blue">')).toBe("blue")
    expect(exampleOf("Colored toggle").content.startsWith('<details style="background-color: blue">\n<summary>')).toBe(true)
  })

  it("columns: the markers, with and without a width", () => {
    const equal = exampleOf("Columns").content.split("\n").filter((line) => line.startsWith("<!--"))
    expect(equal.map((line) => markerOf(line))).toEqual([{ kind: "open", width: null }, { kind: "next", width: null }, { kind: "close" }])
    const wide = exampleOf("Columns with widths").content.split("\n").filter((line) => line.startsWith("<!--"))
    expect(wide.map((line) => markerOf(line))).toEqual([{ kind: "open", width: 60 }, { kind: "next", width: 40 }, { kind: "close" }])
  })

  it("images: a plain image with a caption, and an img tag with width and align", () => {
    expect(exampleOf("Images").content).toMatch(/^!\[Blue box\]\(data:image\/png;base64,[A-Za-z0-9+/=]+ "A blue box"\)$/)
    const tag = parseImgTag(exampleOf("Image with width and alignment").content)
    expect(tag).not.toBeNull()
    expect(tag).toMatchObject({ alt: "Blue box", width: 300, title: "A blue box", align: "center" })
    expect(tag?.src.startsWith("data:image/png;base64,")).toBe(true)
    // The tag has the attributes in the order that the editor writes.
    expect(exampleOf("Image with width and alignment").content).toMatch(/^<img src="[^"]+" alt="[^"]+" width="300" title="[^"]+" align="center">$/)
  })

  it("math: a formula, two dollar amounts that stay text, and a block", () => {
    expect(mathDollarPositions(exampleOf("Inline math").content)).not.toEqual([])
    expect(mathDollarPositions(exampleOf("Money stays text").content)).toEqual([])
    expect(exampleOf("Block math").content.split("\n")[0]).toBe("$$")
    expect(exampleOf("Block math").content.endsWith("\n$$")).toBe(true)
  })

  it("tags: two tags", () => {
    expect(findTags(exampleOf("Tags").content).map((tag) => tag.label)).toEqual(["format-guide", "project/alpha"])
  })
})

describe("the rules for agents", () => {
  const rules = guide
    .slice(guide.indexOf("## Rules for agents"), guide.indexOf("## Document theme"))
    .split("\n")
    .filter((line) => line.startsWith("* "))

  it("has the rules as a list of one-line items", () => {
    expect(rules.length).toBeGreaterThanOrEqual(15)
  })

  it("each form that the rules forbid is no form of the real parsers", () => {
    // sizes in px or em, a size outside 8 to 72, and a span with two properties
    for (const tag of ['<span style="font-size: 14px">', '<span style="font-size: 1.5em">', '<span style="font-size: 7pt">', '<span style="font-size: 73pt">']) {
      expect(parseSizeOpenTag(tag), tag).toBeNull()
    }
    expect(parseColorOpenTag('<span style="color: red; font-size: 14pt">')).toBeNull()
    expect(parseColorOpenTag('<span style="color: Red">')).toBeNull()
    expect(parseColorOpenTag('<span style="color: #ff0000">')).toBeNull()
    // columns outside 10 to 90
    expect(markerOf("<!-- column 5% -->")).toBeNull()
    expect(markerOf("<!-- column 95% -->")).toBeNull()
    // the fence of language LaTeX is a math block, so the guide never writes one
    expect(isMathBlockLanguage("LaTeX")).toBe(true)
    expect(guide).not.toMatch(/^`{3,}LaTeX/m)
  })

  it("the guide itself writes no form that the rules forbid", () => {
    // The Rules list names the forbidden forms, so only the part after it counts.
    const examplesPart = guide.slice(guide.indexOf("\n## Document theme"))
    expect(examplesPart.length).toBeGreaterThan(0)
    expect(examplesPart).not.toContain("<br")
    expect(examplesPart).not.toMatch(/\\$/m)
    expect(examplesPart).not.toMatch(/font-size: \d+(px|em)/)
    const spanTags = examplesPart.match(/<span[^>]*>/g) ?? []
    for (const tag of spanTags) expect(parseSizeOpenTag(tag) !== null || parseColorOpenTag(tag) !== null || tag === '<span style="...">', tag).toBe(true)
  })
})

describe("the prose", () => {
  // The prose is every line outside a fence and outside a live part. The
  // writing rules of the project: no contraction, no semicolon, no em-dash,
  // no "should", "may", "might", "could" or "would", and a sentence of at
  // most 25 words.
  function proseLines(): string[] {
    const lines = guide.split("\n")
    const live = new Set<number>()
    for (const example of examples) {
      if (example.live === null) continue
      const rowCount = example.live.split("\n").length
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index] === "It shows this:" && lines.slice(index + 2, index + 2 + rowCount).join("\n") === example.live) {
          for (let offset = 0; offset < rowCount; offset += 1) live.add(index + 2 + offset)
        }
      }
    }
    const prose: string[] = []
    let inFence: string | null = null
    lines.forEach((line, index) => {
      const open = /^(`{3,})/.exec(line)
      if (inFence !== null) {
        if (line === inFence) inFence = null
        return
      }
      if (open) {
        inFence = open[1] ?? "```"
        return
      }
      if (live.has(index) || line === "" || line.startsWith("#") || line === "Write this:" || line === "It shows this:") return
      prose.push(line.replace(/^\* /, ""))
    })
    return prose
  }

  it("has prose lines", () => {
    expect(proseLines().length).toBeGreaterThan(20)
  })

  it("follows the writing rules", () => {
    for (const line of proseLines()) {
      const plain = line.replace(/`[^`]*`/g, "X")
      expect(plain, line).not.toMatch(/;|—|–/)
      expect(plain, line).not.toMatch(/\b\w+n't\b|'(ll|re|ve|d|s)\b/i)
      expect(plain, line).not.toMatch(/\b(should|may|might|could|would)\b/i)
      for (const sentence of plain.split(/(?<=[.!?])\s+/)) {
        expect(sentence.split(/\s+/).filter(Boolean).length, sentence).toBeLessThanOrEqual(25)
      }
    }
  })
})

describe("the standalone pipeline", () => {
  it("writes the guide back unchanged a second time", () => {
    // WHY only idempotency here: the standalone pipeline has no toggle,
    // column, math or image plugin of the editor. The byte-for-byte round trip
    // through the real editor runs in `scripts/verify-groups-browser.mjs`.
    const once = serializeMarkdown(parseMarkdown(guide))
    const twice = serializeMarkdown(parseMarkdown(once))
    expect(twice).toBe(once)
  })
})

describe("the command that opens the guide", () => {
  it("finds the guide by its id, then by its title, and else makes one", () => {
    expect(findFormatGuide([])).toBeNull()
    expect(findFormatGuide([{ id: "a", title: "Notes" }])).toBeNull()
    expect(findFormatGuide([{ id: "other", title: FORMAT_GUIDE_TITLE }])).toBe("other")
    expect(
      findFormatGuide([
        { id: "other", title: FORMAT_GUIDE_TITLE },
        { id: FORMAT_GUIDE_ID, title: "Renamed" },
      ]),
    ).toBe(FORMAT_GUIDE_ID)
  })

  it("uses an id that is a valid document id for the link to itself", () => {
    expect(documentIdFromHref(`x-editor://doc/${FORMAT_GUIDE_ID}`)).toBe(FORMAT_GUIDE_ID)
  })
})
