import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { markerOf } from "../src/columns/columns-markdown"
import { FORMAT_GUIDE_MARKDOWN } from "../src/guide/format-guide"
import { FORMAT_GUIDE_ID, FORMAT_GUIDE_TITLE, findFormatGuide } from "../src/guide/format-guide-logic"
import { parseImgTag } from "../src/images/image-logic"
import { convertLinkedImages, type MdNode } from "../src/images/image-markdown"
import { documentIdFromHref } from "../src/links/document-link"
import { COLOR_NAMES, parseColorOpenTag } from "../src/markdown/color-logic"
import { extractFrontmatter } from "../src/markdown/frontmatter"
import { isMathBlockLanguage, mathDollarPositions } from "../src/markdown/math-logic"
import { parseMarkdown, serializeMarkdown } from "../src/markdown/pipeline"
import { parseSizeOpenTag, SIZE_LIST } from "../src/markdown/size-logic"
import { findTags } from "../src/tags/tag-rule"
import { THEME_NAMES } from "../src/themes"
import { detailsColor, summaryHeading, toggleMarkdown } from "../src/toggle/toggle-markdown"

// Unit 38H (Q-A 35.3, 36.2): the format guide `docs/x-editor-format-guide.md`
// is the text that other agents read to write a fully formatted x-editor
// file. Each task is one line, "To <do X>: <the raw markup>". A form of more
// than one line has the line "To <do X>:" and then the live block. These
// tests prove that the guide is true: every task line starts with "To ", the
// real parsers of x-editor read every form, and the "do not write" rules fail
// in the real parsers. The byte-for-byte round trip through the real editor
// runs in `scripts/verify-groups-browser.mjs` (the editor needs a browser).

const GUIDE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../docs/x-editor-format-guide.md")
const guide = FORMAT_GUIDE_MARKDOWN
const RULES_HEADING = "## Rules for agents"

interface Task {
  readonly heading: string
  // The whole "To ..." line.
  readonly line: string
  // The line up to the first colon, for example "To change the text size".
  readonly name: string
  // The markup after "name: ", or "" when the form is a live block.
  readonly inline: string
  // The lines after the task line up to the next task or heading, without the
  // blank lines at both ends.
  readonly block: string
}

// Reads the lines under the task headings. A line outside a fence must be a
// heading, a blank line, a task line ("To ...") or part of the live block of
// the task above it. `stray` lists the lines that break this.
function readTasks(text: string): { tasks: Task[]; stray: string[] } {
  const lines = text.split("\n")
  const tasks: Task[] = []
  const stray: string[] = []
  let heading = ""
  let inFence: string | null = null
  let open: { heading: string; line: string; block: string[] } | null = null
  const close = (): void => {
    if (open === null) return
    const colon = open.line.indexOf(":")
    const body = [...open.block]
    while (body[0] === "") body.shift()
    while (body[body.length - 1] === "") body.pop()
    tasks.push({
      heading: open.heading,
      line: open.line,
      name: colon < 0 ? open.line : open.line.slice(0, colon),
      inline: colon < 0 ? "" : open.line.slice(colon + 1).trim(),
      block: body.join("\n"),
    })
    open = null
  }
  for (const line of lines) {
    if (inFence !== null) {
      open?.block.push(line)
      if (line === inFence) inFence = null
      continue
    }
    if (line.startsWith("## ")) {
      close()
      heading = line.slice(3)
      continue
    }
    if (heading === "" || heading === RULES_HEADING.slice(3)) continue
    if (line.startsWith("To ")) {
      close()
      open = { heading, line, block: [] }
      continue
    }
    if (line === "") {
      open?.block.push(line)
      continue
    }
    if (open === null) {
      stray.push(line)
      continue
    }
    const fence = /^(`{3,})/.exec(line)
    if (fence) inFence = fence[1] ?? "```"
    open.block.push(line)
  }
  close()
  return { tasks, stray }
}

const read = readTasks(guide)
const tasks = read.tasks
const taskOf = (name: string): Task => {
  const found = tasks.find((task) => task.name === name)
  if (!found) throw new Error(`no task "${name}"`)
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

  it("has a few headings, and the rules for agents come last", () => {
    const headings = guide.split("\n").filter((line) => line.startsWith("## "))
    expect(headings).toEqual(["## Text", "## Lists and blocks", "## Columns", "## Pictures and links", "## Math", "## Document", RULES_HEADING])
  })

  it("uses LF line ends, no tab, no trailing space, and one final newline", () => {
    expect(guide).not.toContain("\r")
    expect(guide).not.toContain("\t")
    expect(guide.split("\n").some((line) => line !== line.trimEnd())).toBe(false)
    expect(guide.endsWith("\n")).toBe(true)
    expect(guide.endsWith("\n\n")).toBe(false)
  })
})

describe("the task lines", () => {
  it("starts every line under the task headings with To, or holds it in the live block of a To line", () => {
    expect(read.stray).toEqual([])
    for (const task of tasks) expect(task.line.startsWith("To "), task.line).toBe(true)
  })

  it("has one task line for each form of x-editor, in this order", () => {
    expect(tasks.map((task) => `${task.heading}: ${task.name}`)).toEqual([
      "Text: To change the text size",
      "Text: To change the text color",
      "Text: To change the background color",
      "Text: To change size, color and background together",
      "Text: To mark open work",
      "Text: To write bold text",
      "Text: To write italic text",
      "Text: To strike text",
      "Text: To write inline code",
      "Text: To highlight text",
      "Text: To add a tag",
      "Lists and blocks: To write a heading",
      "Lists and blocks: To write a bullet list",
      "Lists and blocks: To write a numbered list",
      "Lists and blocks: To write a task list",
      "Lists and blocks: To write a quote",
      "Lists and blocks: To write a code block",
      "Lists and blocks: To write a table",
      "Lists and blocks: To write a horizontal rule",
      "Lists and blocks: To write a toggle",
      "Lists and blocks: To write a toggle with a color",
      "Lists and blocks: To write a toggle with a heading",
      "Columns: To write two columns side by side",
      "Columns: To write two columns with widths",
      "Columns: To copy the markers of the columns as raw text",
      "Pictures and links: To add a link",
      "Pictures and links: To link to another document",
      "Pictures and links: To add a picture",
      "Pictures and links: To add a picture with a width and an alignment",
      "Pictures and links: To link a picture",
      "Math: To add inline math",
      "Math: To write a dollar amount as text",
      "Math: To write a block of math",
      "Document: To set the theme of the document",
      "Document: To pick a theme name",
    ])
  })

  it("puts the raw markup in the line itself when the form has one line", () => {
    for (const name of [
      "To change the text size",
      "To change the text color",
      "To change the background color",
      "To change size, color and background together",
      "To mark open work",
      "To write bold text",
      "To write italic text",
      "To strike text",
      "To write inline code",
      "To highlight text",
      "To add a tag",
      "To add a link",
      "To link to another document",
      "To link a picture",
      "To add inline math",
      "To write a dollar amount as text",
    ]) {
      const task = taskOf(name)
      expect(task.inline.length, name).toBeGreaterThan(0)
      expect(task.block, name).toBe("")
    }
  })

  it("puts the live block under a line that ends with a colon", () => {
    for (const task of tasks) {
      if (task.block === "") continue
      expect(task.line.endsWith(":"), task.line).toBe(true)
    }
  })
})

describe("the forms of the tasks, read by the real parsers", () => {
  it("text size: a whole point size from 8 to 72", () => {
    const tags = taskOf("To change the text size").inline.match(/<span[^>]*>/g) ?? []
    expect(tags.map((tag) => parseSizeOpenTag(tag))).toEqual([8])
    expect(SIZE_LIST).toContain(8)
  })

  it("text color and background color: names of the editor", () => {
    const text = parseColorOpenTag((taskOf("To change the text color").inline.match(/<span[^>]*>/) ?? [""])[0] ?? "")
    const background = parseColorOpenTag((taskOf("To change the background color").inline.match(/<span[^>]*>/) ?? [""])[0] ?? "")
    expect(text).toEqual({ kind: "text", name: "yellow" })
    expect(background).toEqual({ kind: "background", name: "pink" })
    expect(COLOR_NAMES).toContain("yellow")
    expect(COLOR_NAMES).toContain("pink")
  })

  it("the rules list the nine colors in the order of the editor", () => {
    expect(guide).toContain(`Use these color names in lower case: ${COLOR_NAMES.join(", ")}.`)
  })

  it("size, color and background together: size outside, then text color, then background", () => {
    const tags = taskOf("To change size, color and background together").inline.match(/<span[^>]*>/g) ?? []
    expect(parseSizeOpenTag(tags[0] ?? "")).toBe(14)
    expect(parseColorOpenTag(tags[1] ?? "")).toEqual({ kind: "text", name: "red" })
    expect(parseColorOpenTag(tags[2] ?? "")).toEqual({ kind: "background", name: "yellow" })
  })

  it("the marker for open work: a pink background span, as the user wrote it", () => {
    const inline = taskOf("To mark open work").inline
    expect(inline.startsWith('<span style="background-color: pink">TODO:</span> Authors and affiliations.')).toBe(true)
    expect(inline).toContain("(source: author line of `main.tex`, a placeholder today)")
  })

  it("bold, italic, strike, inline code and highlight", () => {
    expect(taskOf("To write bold text").inline).toBe("**bold text**")
    expect(taskOf("To write italic text").inline).toBe("*italic text*")
    expect(taskOf("To strike text").inline).toBe("~~struck text~~")
    expect(taskOf("To write inline code").inline).toBe("`code`")
    expect(taskOf("To highlight text").inline).toBe("==highlighted text==")
  })

  it("tags: two tags", () => {
    expect(findTags(taskOf("To add a tag").inline).map((tag) => tag.label)).toEqual(["format-guide", "project/alpha"])
  })

  it("heading: names the six levels", () => {
    expect(taskOf("To write a heading").inline).toMatch(/one to six `#` marks/)
  })

  it("links and the link to a document", () => {
    expect(taskOf("To add a link").inline).toMatch(/^\[[^\]]+\]\(https:\/\/[^ )]+ "[^"]+"\)$/)
    // WHY code and not a live link (unit 38I): a .md file writes a document
    // link as its title only. A live link here differed between the sync folder
    // and x-editor.
    const inline = taskOf("To link to another document").inline
    expect(inline).toBe("type `[[` and pick a title. It saves as `[Title](x-editor://doc/<id>)`")
    const href = /\]\((x-editor:\/\/doc\/<id>)\)`/.exec(inline)?.[1]?.replace("<id>", FORMAT_GUIDE_ID)
    expect(documentIdFromHref(href)).toBe(FORMAT_GUIDE_ID)
    // No live document link stays in the guide.
    expect(guide.replace(/`[^`\n]*`/g, "")).not.toContain("x-editor://doc/")
  })

  it("the link of a picture: one picture inside one link, which x-editor reads as a linked picture", () => {
    const inline = taskOf("To link a picture").inline
    expect(inline).toBe("[![a fig](blog-figures/fig.png)](https://example.com)")
    const tree = convertLinkedImages(parseMarkdown(inline).tree) as unknown as MdNode
    expect(tree.children?.[0]?.children).toEqual([expect.objectContaining({ type: "image", url: "blog-figures/fig.png", alt: "a fig", href: "https://example.com" })])
  })

  it("lists: bullets with stars, a nested bullet, ordered items, and tasks", () => {
    const bullets = taskOf("To write a bullet list").block.split("\n")
    expect(bullets).toContain("* Bullet one")
    expect(bullets).toContain("  * Nested bullet")
    expect(taskOf("To write a numbered list").block.split("\n")).toContain("1. First step")
    const todo = taskOf("To write a task list").block.split("\n")
    expect(todo).toContain("* [ ] Open task")
    expect(todo).toContain("* [x] Done task")
  })

  it("quote, code block and rule", () => {
    expect(taskOf("To write a quote").block).toBe("> A quote on one line.")
    expect(taskOf("To write a code block").block).toBe("```ts\nconst total = 1 + 2\n```")
    expect(taskOf("To write a horizontal rule").block).toBe("***")
  })

  it("table: padded cells and an alignment row", () => {
    const rows = taskOf("To write a table").block.split("\n")
    expect(new Set(rows.map((row) => row.length)).size).toBe(1)
    expect(rows[1]).toBe("| :---- | ----: | :---: |")
  })

  it("toggle: the form that the toggle writer uses, and a colored toggle", () => {
    expect(taskOf("To write a toggle").block).toBe("<details>\n<summary>Toggle title</summary>\n\nThe body of the toggle.\n\n</details>")
    expect(detailsColor('<details style="background-color: blue">')).toBe("blue")
    expect(taskOf("To write a toggle with a color").block.startsWith('<details style="background-color: blue">\n<summary>')).toBe(true)
  })

  it("toggle with a heading: the form that the toggle writer uses for a title with a level (unit 38J)", () => {
    const block = taskOf("To write a toggle with a heading").block
    expect(block).toBe("<details>\n<summary><h2>Toggle heading</h2></summary>\n\nThe body of the heading toggle.\n\n</details>")
    expect(toggleMarkdown("Toggle heading", "The body of the heading toggle.", undefined, 2)).toBe(block)
    expect(summaryHeading("<h2>Toggle heading</h2>")).toEqual({ level: 2, text: "Toggle heading" })
  })

  it("columns: the markers, with and without a width, and a raw copy of the markers", () => {
    const markers = (block: string): ReturnType<typeof markerOf>[] =>
      block
        .split("\n")
        .filter((line) => line.startsWith("<!--"))
        .map((line) => markerOf(line))
    expect(markers(taskOf("To write two columns side by side").block)).toEqual([{ kind: "open", width: null }, { kind: "next", width: null }, { kind: "close" }])
    const wide = markers(taskOf("To write two columns with widths").block)
    expect(wide).toEqual([{ kind: "open", width: 60 }, { kind: "next", width: 40 }, { kind: "close" }])
    // WHY a raw copy for the columns only: the editor hides the three marker
    // lines, so an agent cannot see them in Editor mode.
    const raw = taskOf("To copy the markers of the columns as raw text").block
    expect(raw.startsWith("```markdown\n")).toBe(true)
    expect(raw.endsWith("\n```")).toBe(true)
    expect(raw.slice("```markdown\n".length, -"\n```".length)).toBe(taskOf("To write two columns with widths").block)
  })

  it("pictures: a plain picture with a caption, a tag with width and align", () => {
    expect(taskOf("To add a picture").block).toMatch(/^!\[Blue box\]\(data:image\/png;base64,[A-Za-z0-9+/=]+ "A blue box"\)$/)
    const tagBlock = taskOf("To add a picture with a width and an alignment").block
    const tag = parseImgTag(tagBlock)
    expect(tag).not.toBeNull()
    expect(tag).toMatchObject({ alt: "Blue box", width: 300, title: "A blue box", align: "center" })
    expect(tag?.src.startsWith("data:image/png;base64,")).toBe(true)
    // The tag has the attributes in the order that the editor writes.
    expect(tagBlock).toMatch(/^<img src="[^"]+" alt="[^"]+" width="300" title="[^"]+" align="center">$/)
  })

  it("math: a formula, two dollar amounts that stay text, and a block", () => {
    expect(taskOf("To add inline math").inline).toBe("$E = mc^2$")
    expect(mathDollarPositions(taskOf("To add inline math").inline)).not.toEqual([])
    expect(mathDollarPositions(taskOf("To write a dollar amount as text").inline)).toEqual([])
    const block = taskOf("To write a block of math").block.split("\n")
    expect(block[0]).toBe("$$")
    expect(block[block.length - 1]).toBe("$$")
  })

  it("theme: a front matter block, and the 15 theme names of the editor", () => {
    const fence = taskOf("To set the theme of the document").block
    expect(fence.startsWith("```markdown\n")).toBe(true)
    const content = fence.slice("```markdown\n".length, -"\n```".length)
    const parsed = extractFrontmatter(`${content}\n`)
    expect(parsed.theme).toBe("nord")
    expect(parsed.extras.entries).toEqual([{ type: "pair", key: "title", value: "Meeting notes" }])
    expect(parsed.body.startsWith("The first paragraph")).toBe(true)
    const line = taskOf("To pick a theme name").inline
    const names = line.replace(/^use /, "").replace(" or ", ", ").replace(/\.$/, "").split(", ")
    expect(names).toEqual([...THEME_NAMES])
    expect(extractFrontmatter(`---\ntheme: ${names[names.length - 1]}\n---\n\nx`).theme).toBe("master")
  })
})

describe("the rules for agents", () => {
  const rulesPart = guide.slice(guide.indexOf(RULES_HEADING))
  const rules = rulesPart.split("\n").filter((line) => line.startsWith("* "))

  it("come last, as a list of one-line items", () => {
    expect(guide.indexOf(RULES_HEADING)).toBeGreaterThan(guide.indexOf("## Document"))
    expect(rules.length).toBeGreaterThanOrEqual(15)
    expect(rulesPart.split("\n").filter((line) => line !== "" && !line.startsWith("* ") && line !== RULES_HEADING)).toEqual([])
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
    // The rules list names the forbidden forms, so only the part before it counts.
    const examplesPart = guide.slice(0, guide.indexOf(RULES_HEADING))
    expect(examplesPart.length).toBeGreaterThan(0)
    expect(examplesPart).not.toContain("<br")
    expect(examplesPart).not.toMatch(/\\$/m)
    expect(examplesPart).not.toMatch(/font-size: \d+(px|em)/)
    const spanTags = examplesPart.match(/<span[^>]*>/g) ?? []
    for (const tag of spanTags) expect(parseSizeOpenTag(tag) !== null || parseColorOpenTag(tag) !== null, tag).toBe(true)
  })
})

describe("the prose", () => {
  // The prose is the intro, each "To" line and each rule. A fence and a live
  // block are markup, so they stay out. The writing rules of the project: no
  // contraction, no semicolon, no em-dash, no "should", "may", "might",
  // "could" or "would", and a sentence of at most 25 words.
  function proseLines(): string[] {
    const prose: string[] = []
    const lines = guide.split("\n")
    const intro = lines[2] ?? ""
    prose.push(intro)
    for (const task of tasks) prose.push(task.line)
    for (const line of lines.slice(lines.indexOf(RULES_HEADING))) if (line.startsWith("* ")) prose.push(line.slice(2))
    return prose
  }

  it("has prose lines", () => {
    expect(proseLines().length).toBeGreaterThan(50)
  })

  it("follows the writing rules", () => {
    for (const line of proseLines()) {
      const plain = line
        .replace(/<[^>]*>/g, "X")
        .replace(/`[^`]*`/g, "X")
        .replace(/\$[^$]*\$/g, "X")
        .replace(/\*\*[^*]*\*\*|~~[^~]*~~|==[^=]*==|\*[^*]*\*/g, "X")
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

  it("uses a fixed id that is a valid document id", () => {
    expect(documentIdFromHref(`x-editor://doc/${FORMAT_GUIDE_ID}`)).toBe(FORMAT_GUIDE_ID)
  })
})
