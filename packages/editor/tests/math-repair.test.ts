import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { Schema, type Node as PMNode } from "@milkdown/kit/prose/model"
import { remark } from "remark"
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { findMathPairs, mathDollarPositions } from "../src/markdown/math-logic"
import { mathDollarRules, mathInlineHandler, mathTextHandler } from "../src/markdown/math-markdown"
import { repairEscapedMath } from "../src/markdown/math-repair"

// Unit 38E: the repair of escaped math. A build before unit 37C saved a
// formula as `\$X\$`. The reader of Markdown removes those backslashes, so the
// document holds `$X$`. The tests show that on the real `remark-math`, and
// then run the repair on ProseMirror documents of the real node names.

const crepePath = createRequire(import.meta.url).resolve("@milkdown/crepe")
const remarkMath = (await import(pathToFileURL(createRequire(crepePath).resolve("remark-math")).href)).default

type InnerHandler = (node: { value: string }, parent: unknown, state: { safe: (value: string, info: unknown) => string }, info: Record<string, unknown>) => string
const milkdownText: InnerHandler = (node, _parent, state, info) => {
  const value = node.value
  if (/^[^*_\\]*\s+$/.test(value)) return value
  return state.safe(value, { ...info, encode: [] })
}
const withRules = remark()
  .use(remarkMath)
  .use(mathDollarRules)
  .data("settings", { handlers: { text: mathTextHandler(milkdownText as never) as never, inlineMath: mathInlineHandler as never } as never })

interface Mdast {
  type: string
  value?: string
  children?: Mdast[]
}

// The schema has the real node names of Milkdown and of the Crepe LaTeX
// feature: `hardbreak`, `html`, `math_inline`, and `code_block` with a
// `language`. A `callout` stands for a parent that holds paragraphs only, like
// a table cell.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*", attrs: { level: { default: 1 } } },
    code_block: { group: "block", content: "text*", marks: "", code: true, attrs: { language: { default: "" } } },
    blockquote: { group: "block", content: "block+", defining: true },
    bullet_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*", defining: true },
    callout: { group: "block", content: "paragraph+" },
    hardbreak: { group: "inline", inline: true, selectable: false },
    math_inline: { group: "inline", inline: true, atom: true, attrs: { value: { default: "" } } },
    html: { group: "inline", inline: true, atom: true, attrs: { value: { default: "" } } },
    text: { group: "inline" },
  },
  marks: {
    strong: {},
    link: { attrs: { href: {}, title: { default: null } } },
    inlineCode: { code: true },
  },
})

const txt = (value: string, ...marks: string[]): PMNode => schema.text(value, marks.map((name) => schema.marks[name]!.create(name === "link" ? { href: "https://example.com" } : undefined)))
const para = (...content: Array<PMNode | string>): PMNode => schema.nodes.paragraph!.create(null, content.map((item) => (typeof item === "string" ? txt(item) : item)))
const head = (...content: Array<PMNode | string>): PMNode => schema.nodes.heading!.create({ level: 2 }, content.map((item) => (typeof item === "string" ? txt(item) : item)))
const code = (value: string, language = ""): PMNode => schema.nodes.code_block!.create({ language }, value === "" ? undefined : txt(value))
const br = (): PMNode => schema.nodes.hardbreak!.create()
const html = (value: string): PMNode => schema.nodes.html!.create({ value })
const math = (value: string): PMNode => schema.nodes.math_inline!.create({ value })
const item = (...blocks: PMNode[]): PMNode => schema.nodes.list_item!.create(null, blocks)
const list = (...items: PMNode[]): PMNode => schema.nodes.bullet_list!.create(null, items)
const callout = (...blocks: PMNode[]): PMNode => schema.nodes.callout!.create(null, blocks)
const docOf = (...blocks: PMNode[]): PMNode => schema.nodes.doc!.create(null, blocks)

// The text of a paragraph as the reader of Markdown gives it: the escapes
// `\$`, `\_`, and `\=` are gone, and `\ldots` stays.
function textOfEscaped(markdown: string): string {
  const root = withRules.parse(markdown) as Mdast
  const paragraph = root.children?.[0]
  expect(paragraph?.type, markdown).toBe("paragraph")
  const kinds = (paragraph?.children ?? []).map((child) => child.type)
  expect(kinds, markdown).toEqual(["text"])
  return paragraph?.children?.[0]?.value ?? ""
}

const BLOCK_EXAMPLES: ReadonlyArray<{ escaped: string; latex: string }> = [
  { escaped: "\\$\\$ X \\= (d, c, (r\\_{1}, \\ldots, r\\_{n})) \\$\\$", latex: "X = (d, c, (r_{1}, \\ldots, r_{n}))" },
  { escaped: "\\$\\$ c\\_{\\mathrm{co}} \\= (P, K, \\ell, \\gamma, \\tau) \\$\\$", latex: "c_{\\mathrm{co}} = (P, K, \\ell, \\gamma, \\tau)" },
  {
    escaped: "\\$\\$ u\\_{t} \\= M(c\\_{\\mathrm{co}}, h\\_{t}), \\qquad h\\_{t} \\= (u\\_{1}, \\ldots, u\\_{t-1}) \\$\\$",
    latex: "u_{t} = M(c_{\\mathrm{co}}, h_{t}), \\qquad h_{t} = (u_{1}, \\ldots, u_{t-1})",
  },
  {
    escaped: "\\$\\$ \\pi^{\\star} \\= \\arg\\min\\_{\\pi} \\operatorname{E}\\_{d^{\\star}} \\lbrack \\mathcal{L}(\\pi; d^{\\star}) \\rbrack, \\qquad \\pi \\= (\\pi\\_{\\mathrm{main}}, \\pi\\_{\\mathrm{co}}) \\$\\$",
    latex: "\\pi^{\\star} = \\arg\\min_{\\pi} \\operatorname{E}_{d^{\\star}} \\lbrack \\mathcal{L}(\\pi; d^{\\star}) \\rbrack, \\qquad \\pi = (\\pi_{\\mathrm{main}}, \\pi_{\\mathrm{co}})",
  },
  { escaped: "\\$\\$ d = (x, z, y) \\$\\$", latex: "d = (x, z, y)" },
  {
    escaped:
      "\\$\\$ \\kappa \\= (\\delta, \\xi), \\qquad \\delta \\in \\lbrace \\mathrm{seek}, \\mathrm{supply} \\rbrace, \\qquad \\xi \\in \\lbrace \\mathrm{fact}, \\mathrm{judgment}, \\mathrm{action} \\rbrace \\$\\$",
    latex: "\\kappa = (\\delta, \\xi), \\qquad \\delta \\in \\lbrace \\mathrm{seek}, \\mathrm{supply} \\rbrace, \\qquad \\xi \\in \\lbrace \\mathrm{fact}, \\mathrm{judgment}, \\mathrm{action} \\rbrace",
  },
]

describe("escaped math: what the document holds", () => {
  it("shows that the reader of Markdown removes the backslash of $, _, and =, and keeps the backslash of LaTeX", () => {
    const text = textOfEscaped("\\$\\$ X \\= (d, c, (r\\_{1}, \\ldots, r\\_{n})) \\$\\$")
    expect(text).toBe("$$ X = (d, c, (r_{1}, \\ldots, r_{n})) $$")
    expect(textOfEscaped("\\$r\\_{i}\\$ is run \\$i\\$, one attempt")).toBe("$r_{i}$ is run $i$, one attempt")
  })

  it("finds one run in each unescaped example (textOfEscaped also proves the reader found no math in the escaped form)", () => {
    for (const { escaped } of BLOCK_EXAMPLES) {
      const text = textOfEscaped(escaped)
      expect(findMathPairs(text), text).toHaveLength(1)
    }
  })

  it("writes the text back with a backslash before each dollar sign (the 37C writer), so the file keeps the old form", () => {
    const text = textOfEscaped("\\$X\\$ holds \\$n\\$ runs")
    expect(text).toBe("$X$ holds $n$ runs")
    expect(mathDollarPositions(text)).toEqual([0, 2, 10, 12])
  })
})

describe("repairEscapedMath: inline runs", () => {
  it("makes math nodes of the runs of the X-loop line, and keeps the HTML and the bold text", () => {
    // The text that follows the closing HTML node of the line in the brief.
    const tail = textOfEscaped("\\$X\\$ holds an ordered list of \\$n\\$ runs")
    const open = html("<span style=\"color: green\">")
    const bold = txt("X-loop", "strong")
    const close = html("</span>")
    const source = docOf(para(txt("An "), open, bold, close, txt(` ${tail}`)))
    const repair = repairEscapedMath(source)
    expect(repair.count).toBe(2)
    const out = repair.doc.child(0)
    expect(out.childCount).toBe(9)
    expect(out.child(1)).toBe(open)
    expect(out.child(2)).toBe(bold)
    expect(out.child(3)).toBe(close)
    expect(out.child(4).textContent).toBe(" ")
    expect(out.child(5).type.name).toBe("math_inline")
    expect(out.child(5).attrs.value).toBe("X")
    expect(out.child(6).textContent).toBe(" holds an ordered list of ")
    expect(out.child(7).attrs.value).toBe("n")
    expect(out.child(8).textContent).toBe(" runs")
    expect(repair.runs.map((run) => run.value)).toEqual(["X", "n"])
  })

  it("repairs a list item with two runs and an underscore inside the formula", () => {
    const source = docOf(list(item(para(textOfEscaped("\\$r\\_{i}\\$ is run \\$i\\$, one attempt")))))
    const repair = repairEscapedMath(source)
    expect(repair.count).toBe(2)
    const out = repair.doc.child(0).child(0).child(0)
    expect(out.childCount).toBe(4)
    expect(out.child(0).attrs.value).toBe("r_{i}")
    expect(out.child(1).textContent).toBe(" is run ")
    expect(out.child(2).attrs.value).toBe("i")
    expect(out.child(3).textContent).toBe(", one attempt")
    repair.doc.check()
  })

  it("keeps the marks of the text on the math node", () => {
    const repair = repairEscapedMath(docOf(para(txt("$x$", "strong"))))
    const node = repair.doc.child(0).child(0)
    expect(node.type.name).toBe("math_inline")
    expect(node.marks.map((mark) => mark.type.name)).toEqual(["strong"])
  })

  it("reads $$x$$ inside a longer line as inline math", () => {
    const repair = repairEscapedMath(docOf(para("see $$a + b$$ here")))
    expect(repair.runs).toEqual([{ kind: "inline", from: 5, to: 14, value: "a + b" }])
    expect(repair.doc.child(0).childCount).toBe(3)
  })

  it("gives the positions of the runs in the document that was read", () => {
    const source = docOf(para("first"), para("a $x$ b and $y$"))
    const repair = repairEscapedMath(source)
    expect(repair.runs.map((run) => source.textBetween(run.from, run.to))).toEqual(["$x$", "$y$"])
  })

  it("trims the value of a run and keeps its LaTeX backslashes", () => {
    const repair = repairEscapedMath(docOf(para("$$ \\ldots \\mathrm{a} $$ and $\\frac{1}{2}$")))
    expect(repair.runs.map((run) => run.value)).toEqual(["\\ldots \\mathrm{a}", "\\frac{1}{2}"])
  })
})

describe("repairEscapedMath: math blocks", () => {
  it("makes a LaTeX block of each $$ line, with the exact LaTeX of the file", () => {
    for (const { escaped, latex } of BLOCK_EXAMPLES) {
      const repair = repairEscapedMath(docOf(para(textOfEscaped(escaped))))
      expect(repair.count, escaped).toBe(1)
      const block = repair.doc.child(0)
      expect(repair.doc.childCount).toBe(1)
      expect(block.type.name).toBe("code_block")
      expect(block.attrs.language).toBe("LaTeX")
      expect(block.textContent).toBe(latex)
      expect(repair.runs[0]?.kind).toBe("block")
    }
  })

  it("splits a paragraph at a math line, and drops the hardbreak at the block", () => {
    const source = docOf(para("intro text", br(), "$$ a $$", br(), "after $b$"))
    const repair = repairEscapedMath(source)
    expect(repair.count).toBe(2)
    expect(repair.doc.childCount).toBe(3)
    expect(repair.doc.child(0).type.name).toBe("paragraph")
    expect(repair.doc.child(0).textContent).toBe("intro text")
    expect(repair.doc.child(0).childCount).toBe(1)
    expect(repair.doc.child(1).type.name).toBe("code_block")
    expect(repair.doc.child(1).textContent).toBe("a")
    expect(repair.doc.child(2).childCount).toBe(2)
    expect(repair.doc.child(2).child(1).attrs.value).toBe("b")
    repair.doc.check()
  })

  it("keeps the hardbreak between two lines of text, and between two math blocks makes two blocks", () => {
    const repair = repairEscapedMath(docOf(para("one", br(), "two $a$", br(), "$$ b $$", br(), "$$ c $$")))
    expect(repair.doc.childCount).toBe(3)
    expect(repair.doc.child(0).child(1).type.name).toBe("hardbreak")
    expect(repair.doc.child(1).textContent).toBe("b")
    expect(repair.doc.child(2).textContent).toBe("c")
  })

  it("makes a math block of a paragraph in a list item that is not the first block", () => {
    const repair = repairEscapedMath(docOf(list(item(para("head"), para("$$ a $$")))))
    expect(repair.doc.child(0).child(0).child(1).type.name).toBe("code_block")
    repair.doc.check()
  })

  it("falls back to inline math where a block cannot stand (the first paragraph of a list item, a parent with paragraphs only)", () => {
    const first = repairEscapedMath(docOf(list(item(para("$$ a $$")))))
    expect(first.runs.map((run) => run.kind)).toEqual(["inline"])
    expect(first.doc.child(0).child(0).child(0).child(0).type.name).toBe("math_inline")
    first.doc.check()
    const inCallout = repairEscapedMath(docOf(callout(para("$$ a $$"))))
    expect(inCallout.runs.map((run) => run.kind)).toEqual(["inline"])
    inCallout.doc.check()
  })

  it("makes inline math in a heading, never a block", () => {
    const repair = repairEscapedMath(docOf(head("$$ a $$")))
    expect(repair.doc.child(0).type.name).toBe("heading")
    expect(repair.doc.child(0).child(0).type.name).toBe("math_inline")
  })

  it("makes inline math of a $$ line that has a mark or a second node", () => {
    const marked = repairEscapedMath(docOf(para(txt("$$ a $$", "strong"))))
    expect(marked.runs.map((run) => run.kind)).toEqual(["inline"])
    const mixed = repairEscapedMath(docOf(para(html("<span>"), txt("$$ a $$"), html("</span>"))))
    expect(mixed.runs.map((run) => run.kind)).toEqual(["inline"])
    const twoOnALine = repairEscapedMath(docOf(para("$$ a $$ then $$ b $$")))
    expect(twoOnALine.runs.map((run) => run.kind)).toEqual(["inline", "inline"])
  })
})

describe("repairEscapedMath: what stays as it is", () => {
  const unchanged = (name: string, source: PMNode): void => {
    const repair = repairEscapedMath(source)
    expect(repair.count, name).toBe(0)
    expect(repair.doc, name).toBe(source)
  }

  it("leaves a dollar amount alone (the money rule of 37C)", () => {
    unchanged("amount", docOf(para("costs $5 and $10")))
    unchanged("amounts", docOf(para("I paid $5, you paid $5, and they paid $7.50."), para("US$5 to US$10 total"), para("$20,000 and $30,000")))
    unchanged("variables", docOf(para("$HOME and $PATH")))
  })

  it("leaves a run that the rule of Pandoc refuses", () => {
    unchanged("space after the opener", docOf(para("a $ x$ b")))
    unchanged("space before the closer", docOf(para("a $x $ b")))
    unchanged("digit after the closer", docOf(para("a $x$5 b")))
    unchanged("one dollar sign", docOf(para("a $ b")))
  })

  it("leaves an empty run, a run of three dollar signs, and a run with a line end", () => {
    unchanged("empty", docOf(para("a $$ $$ b")))
    unchanged("three", docOf(para("a $$$x$$$ b")))
    unchanged("line end", docOf(para("a $x\ny$ b")))
  })

  it("leaves a code span, a code block, and a link text", () => {
    unchanged("code span", docOf(para(txt("$x$", "inlineCode"), txt(" and "), txt("$$ y $$", "inlineCode"))))
    unchanged("code block", docOf(code("$$ x $$"), code("$x$", "js")))
    unchanged("link", docOf(para(txt("$x$", "link"))))
    unchanged("math block", docOf(code("a $x$ b", "LaTeX")))
  })

  it("repairs the text next to a code span and a link, and leaves them as they are", () => {
    const span = txt("$x$", "inlineCode")
    const repair = repairEscapedMath(docOf(para(txt("$a$ "), span)))
    expect(repair.count).toBe(1)
    expect(repair.doc.child(0).child(2)).toBe(span)
  })

  it("leaves a document with no math node in its schema", () => {
    const plain = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} } })
    const source = plain.nodes.doc!.create(null, plain.nodes.paragraph!.create(null, plain.text("$x$")))
    expect(repairEscapedMath(source).doc).toBe(source)
    expect(repairEscapedMath(source).count).toBe(0)
  })

  it("shares each block that did not change", () => {
    const first = para("plain")
    const second = para("a $x$")
    const third = para("b")
    const repair = repairEscapedMath(docOf(first, second, third))
    expect(repair.doc.child(0)).toBe(first)
    expect(repair.doc.child(1)).not.toBe(second)
    expect(repair.doc.child(2)).toBe(third)
  })

  it("is idempotent: a repaired document has no run left", () => {
    const source = docOf(para("a $x$ b", br(), "$$ y $$"), list(item(para("$r_{i}$ and $i$"))), callout(para("$$ z $$")), head("$h$"))
    const first = repairEscapedMath(source)
    expect(first.count).toBeGreaterThan(0)
    first.doc.check()
    const second = repairEscapedMath(first.doc)
    expect(second.count).toBe(0)
    expect(second.doc).toBe(first.doc)
  })
})

describe("repairEscapedMath: the file after the repair", () => {
  // The writer of Milkdown turns a `math_inline` node into an `inlineMath`
  // node and a LaTeX block into a `math` node. The test builds that tree from
  // the repaired document and writes it with the real `remark-math`.
  function toMdast(doc: PMNode): Mdast {
    const children: Mdast[] = []
    doc.forEach((block) => {
      if (block.type.name === "code_block") {
        children.push({ type: "math", value: block.textContent })
        return
      }
      const inline: Mdast[] = []
      block.forEach((node) => {
        if (node.type.name === "math_inline") inline.push({ type: "inlineMath", value: String(node.attrs.value) })
        else if (node.type.name === "hardbreak") inline.push({ type: "break" })
        else inline.push({ type: "text", value: node.textContent })
      })
      children.push({ type: "paragraph", children: inline })
    })
    return { type: "root", children }
  }
  const written = (doc: PMNode): string => String(withRules.stringify(toMdast(doc) as never)).replace(/\n$/, "")

  it("writes $X$ and a $$ block, and reads them back as math", () => {
    const text = textOfEscaped("An \\$X\\$ holds an ordered list of \\$n\\$ runs and \\$r\\_{i}\\$")
    const block = textOfEscaped(BLOCK_EXAMPLES[0]!.escaped)
    const repair = repairEscapedMath(docOf(para(text), para(block)))
    const markdown = written(repair.doc)
    expect(markdown).toBe("An $X$ holds an ordered list of $n$ runs and $r_{i}$\n\n$$\nX = (d, c, (r_{1}, \\ldots, r_{n}))\n$$")
    const back = withRules.parse(markdown) as Mdast
    expect(back.children?.[0]?.children?.map((child) => child.type)).toEqual(["text", "inlineMath", "text", "inlineMath", "text", "inlineMath"])
    expect(back.children?.[1]?.type).toBe("math")
    expect(back.children?.[1]?.value).toBe("X = (d, c, (r_{1}, \\ldots, r_{n}))")
  })

  it("shows the file before the repair: the text `$X$` is written with a backslash before each dollar sign", () => {
    const markdown = String(withRules.stringify({ type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: "An $X$ holds" }] }] } as never)).replace(/\n$/, "")
    expect(markdown).toBe("An \\$X\\$ holds")
    expect(repairEscapedMath(docOf(para("An $X$ holds"))).count).toBe(1)
  })
})

describe("repairEscapedMath: the Yjs document", () => {
  const read = (ydoc: Y.Doc): PMNode => yXmlFragmentToProseMirrorRootNode(ydoc.getXmlFragment("prosemirror"), schema)
  const write = (ydoc: Y.Doc, node: PMNode): void => {
    ydoc.transact(() => updateYFragment(ydoc, ydoc.getXmlFragment("prosemirror"), node, { mapping: new Map(), isOMark: new Map() }))
  }
  const sync = (a: Y.Doc, b: Y.Doc): void => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
  }

  it("repairs through a diff: a block that did not change keeps its Yjs item, and a math block is a code block of the language LaTeX", () => {
    const a = new Y.Doc()
    write(a, docOf(para("keep this paragraph"), para("a $x$ b"), para("$$ y $$"), para("tail")))
    const before = a.getXmlFragment("prosemirror").toArray()
    const repair = repairEscapedMath(read(a))
    expect(repair.count).toBe(2)
    write(a, repair.doc)
    const after = a.getXmlFragment("prosemirror").toArray()
    expect(after[0]).toBe(before[0])
    expect(after[after.length - 1]).toBe(before[3])
    const root = read(a)
    expect(root.child(2).type.name).toBe("code_block")
    expect(root.child(2).attrs.language).toBe("LaTeX")
    expect(repairEscapedMath(root).count).toBe(0)
  })

  it("keeps an edit of another machine in a block that the repair did not touch", () => {
    const a = new Y.Doc()
    write(a, docOf(para("one"), para("two $x$")))
    const b = new Y.Doc()
    sync(a, b)
    // B types into the first paragraph while A repairs the second.
    const first = b.getXmlFragment("prosemirror").get(0) as Y.XmlElement
    ;(first.get(0) as Y.XmlText).insert(3, " plus")
    write(a, repairEscapedMath(read(a)).doc)
    sync(a, b)
    expect(read(a).child(0).textContent).toBe("one plus")
    expect(read(b).child(0).textContent).toBe("one plus")
    expect(read(b).child(1).child(1).type.name).toBe("math_inline")
    expect(read(a).toJSON()).toEqual(read(b).toJSON())
  })
})
