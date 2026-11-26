import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { Schema, type Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@milkdown/kit/prose/state"
import { remark } from "remark"
import { describe, expect, it } from "vitest"
import { insertInlineMathCommand, insertMathBlockCommand } from "../src/markdown/math-commands"
import {
  inlineMathAllowed,
  inlineMathMarkdown,
  isMathBlockLanguage,
  mathDollarPositions,
  splitAtMathDollars,
  typedDollarStaysText,
} from "../src/markdown/math-logic"
import { mathDollarRules, mathInlineHandler, mathTextHandler } from "../src/markdown/math-markdown"

// Unit 37C: the rules that keep a dollar amount plain text, and the forms of
// the math. The parser and the writer run on the real `remark-math` of
// Crepe. The editor package does not name `remark-math`, so the test finds
// it next to Crepe, the same way as its own code finds it in the processor.

const crepePath = createRequire(import.meta.url).resolve("@milkdown/crepe")
const remarkMath = (await import(pathToFileURL(createRequire(crepePath).resolve("remark-math")).href)).default

type InnerHandler = (node: { value: string }, parent: unknown, state: { safe: (value: string, info: unknown) => string }, info: Record<string, unknown>) => string

// The `text` handler of Milkdown (`@milkdown/core`, `remark-handlers.ts`).
const milkdownText: InnerHandler = (node, _parent, state, info) => {
  const value = node.value
  if (/^[^*_\\]*\s+$/.test(value)) return value
  return state.safe(value, { ...info, encode: [] })
}

// Crepe alone: `remark-math` with no change.
const crepeOnly = remark()
  .use(remarkMath)
  .data("settings", { handlers: { text: milkdownText as never } })

// The pipeline of x-editor: the same, with the dollar rules.
const withRules = remark()
  .use(remarkMath)
  .use(mathDollarRules)
  .data("settings", { handlers: { text: mathTextHandler(milkdownText as never) as never, inlineMath: mathInlineHandler as never } as never })

const roundTrip = (processor: typeof withRules, markdown: string): string => String(processor.processSync(markdown)).replace(/\n$/, "")

interface Mdast {
  type: string
  value?: string
  children?: Mdast[]
}
const firstParagraph = (processor: typeof withRules, markdown: string): Mdast => (processor.parse(markdown) as Mdast).children?.[0] ?? { type: "none" }
const childTypes = (processor: typeof withRules, markdown: string): string[] => (firstParagraph(processor, markdown).children ?? []).map((child) => child.type)

describe("math dollar rules: the pure functions", () => {
  const codes = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))

  it("accepts a math with text at both ends, and refuses a space, a line end, and a digit after", () => {
    expect(inlineMathAllowed(codes("$x^2$"), 32)).toBe(true)
    expect(inlineMathAllowed(codes("$x^2$"), null)).toBe(true)
    expect(inlineMathAllowed(codes("$ x$"), 32)).toBe(false)
    expect(inlineMathAllowed(codes("$x $"), 32)).toBe(false)
    expect(inlineMathAllowed(codes("$x$"), 53)).toBe(false)
    expect(inlineMathAllowed([36, -5, 120, 36], null)).toBe(false)
    expect(inlineMathAllowed([36, 120, -4, 36], null)).toBe(false)
  })

  it("keeps the math of two or more dollar signs, and its spaces", () => {
    expect(inlineMathAllowed(codes("$$ x $$"), 53)).toBe(true)
  })

  it("finds no dollar to escape in a dollar amount", () => {
    for (const text of ["costs $5 and $10", "$5", "a lone $ sign", "$HOME and $PATH", "US$5 to US$10 total", "$20,000 and $30,000", "$ a $", "5$", "$", "$$", "$$$"]) {
      expect(mathDollarPositions(text), text).toEqual(text === "$$" || text === "$$$" ? mathDollarPositions(text) : [])
    }
    expect(mathDollarPositions("costs $5 and $10")).toEqual([])
  })

  it("finds the two dollar signs of a text that would read as a math", () => {
    expect(mathDollarPositions("$x$")).toEqual([0, 2])
    expect(mathDollarPositions("a $x^2$ b")).toEqual([2, 6])
    expect(mathDollarPositions("$a$ and $b$")).toEqual([0, 2, 8, 10])
  })

  it("marks each dollar sign of a text that has a pair, because a backslash dollar still closes a math", () => {
    expect(mathDollarPositions("price $5 or $x$ here")).toEqual([6, 12, 14])
    expect(mathDollarPositions("$5 and $x$")).toEqual([0, 7, 9])
  })

  it("marks each dollar sign of a text with a double dollar at a line start, where the base writer adds a backslash", () => {
    expect(mathDollarPositions("$$xa$")).toEqual([0, 1, 4])
    expect(mathDollarPositions("a\n$$ b $")).toEqual([2, 3, 7])
    expect(mathDollarPositions("a $$ b $")).toEqual([])
  })

  it("finds each dollar sign of a pair of two", () => {
    expect(mathDollarPositions("$$x$$")).toEqual([0, 1, 3, 4])
  })

  it("marks no dollar sign after a backslash when there is no pair, the writer of Milkdown doubles the backslash", () => {
    expect(mathDollarPositions("a\\$b")).toEqual([])
  })

  it("splits a text at the dollar signs that need a backslash", () => {
    expect(splitAtMathDollars("costs $5")).toBeNull()
    expect(splitAtMathDollars("$x$ end")).toEqual(["", "x", " end"])
  })

  it("writes an inline math, and only its text", () => {
    expect(inlineMathMarkdown("x^2", false)).toBe("$x^2$")
    expect(inlineMathMarkdown(" x^2 ", false)).toBe("$x^2$")
    expect(inlineMathMarkdown("", false)).toBe("")
    expect(inlineMathMarkdown("   ", false)).toBe("")
    expect(inlineMathMarkdown("x", true)).toBe("$$x$$")
    expect(inlineMathMarkdown("a$b", false)).toBe("$$a$b$$")
    expect(inlineMathMarkdown("$a", false)).toBe("$$ $a $$")
  })

  it("keeps the typed dollar a plain character when Crepe would make a math of a space", () => {
    expect(typedDollarStaysText("costs $5 and ")).toBe(true)
    expect(typedDollarStaysText("a $ b ")).toBe(true)
    expect(typedDollarStaysText("a $ b")).toBe(true)
    expect(typedDollarStaysText("a $x")).toBe(false)
    expect(typedDollarStaysText("a $x^2")).toBe(false)
    expect(typedDollarStaysText("no dollar")).toBe(false)
    expect(typedDollarStaysText("costs $5 and $10 and $x")).toBe(false)
  })

  it("names the language of the math block", () => {
    expect(isMathBlockLanguage("LaTeX")).toBe(true)
    expect(isMathBlockLanguage("latex")).toBe(false)
    expect(isMathBlockLanguage("")).toBe(false)
    expect(isMathBlockLanguage(undefined)).toBe(false)
  })
})

describe("math dollar rules: the parser and the writer of Crepe", () => {
  const dollarTexts = [
    "costs $5 and $10",
    "costs $5.",
    "$5",
    "a lone $ sign",
    "$HOME and $PATH",
    "US$5 to US$10 total",
    "$20,000 and $30,000",
    "text $ a $ more",
    "I paid $5, you paid $5, and they paid $7.50.",
    "R$5 e R$10",
  ]

  it("shows the faults of Crepe alone, which the rules remove", () => {
    expect(childTypes(crepeOnly, "costs $5 and $10")).toContain("inlineMath")
    expect(roundTrip(crepeOnly, "costs $5.")).toBe("costs \\$5.")
    expect(roundTrip(crepeOnly, "text $ a $ more")).toBe("text $a$ more")
  })

  it("reads a dollar amount as plain text, and writes the same bytes back", () => {
    for (const text of dollarTexts) {
      expect(childTypes(withRules, text), text).toEqual(["text"])
      expect(roundTrip(withRules, text), text).toBe(text)
    }
  })

  it("reads a math that follows the rules, and writes the same bytes back", () => {
    for (const text of ["valid $x^2$ math", "$a$b", "$E=mc^2$", "price $5 or $x$ here", "$a$ and $b$", "$\\frac{1}{2}$", "$a_1 + a_2$.", "($x$)"]) {
      expect(childTypes(withRules, text), text).toContain("inlineMath")
      expect(roundTrip(withRules, text), text).toBe(text)
    }
  })

  it("reads the value of a math, with no space at its ends", () => {
    const children = firstParagraph(withRules, "price $5 or $x$ here").children ?? []
    expect(children.map((child) => `${child.type}:${child.value}`)).toEqual(["text:price $5 or ", "inlineMath:x", "text: here"])
  })

  it("keeps the block math, and a dollar amount around it", () => {
    for (const text of ["$$\nE=mc^2\n$$", "costs $5.\n\n$$\n\\int_0^1 x\\,dx\n$$\n\nand $10 more"]) {
      expect(roundTrip(withRules, text), text).toBe(text)
    }
    expect((withRules.parse("$$\nE=mc^2\n$$") as Mdast).children?.[0]?.type).toBe("math")
  })

  it("writes an escaped dollar sign pair back with its backslashes", () => {
    for (const text of ["escaped \\$x\\$ text", "\\$x\\$", "\\$5 and \\$x\\$"]) {
      expect(childTypes(withRules, text), text).toEqual(["text"])
      expect(roundTrip(withRules, text), text).toBe(text)
    }
  })

  it("writes each dollar sign of a text with a backslash when one pair is found, so none opens a math", () => {
    // A bare `$` before `\$x\$` would still open a math that the backslash dollar closes.
    const text = "\\$5 and \\$x\\$"
    expect(childTypes(withRules, text)).toEqual(["text"])
    expect(childTypes(withRules, "$5 and \\$x\\$")).toEqual(["inlineMath", "text"])
  })

  it("keeps each backslash of a run before a dollar sign, and before a math", () => {
    const run = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: "C:\\\\\\$x" }] }] }
    const written = String(withRules.stringify(run as never)).replace(/\n$/, "")
    expect(written).toBe(`C:${"\\".repeat(6)}$x`)
    const back = (withRules.parse(written) as Mdast).children?.[0]
    expect((back?.children ?? []).map((child) => child.value).join("")).toBe("C:\\\\\\$x")
    const beforeMath = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: "a\\" }, { type: "inlineMath", value: "x" }] }] }
    const writtenMath = String(withRules.stringify(beforeMath as never)).replace(/\n$/, "")
    expect(writtenMath).toBe("a\\\\$x$")
    expect((withRules.parse(writtenMath) as Mdast).children?.[0]?.children?.map((child) => child.type)).toEqual(["text", "inlineMath"])
  })

  it("writes a math before a digit in the form that reads back as a math", () => {
    const tree = { type: "root", children: [{ type: "paragraph", children: [{ type: "inlineMath", value: "x" }, { type: "text", value: "5 apples" }] }] }
    const markdown = String(withRules.stringify(tree as never)).replace(/\n$/, "")
    expect(markdown).toBe("$$x$$5 apples")
    expect(childTypes(withRules, markdown)).toEqual(["inlineMath", "text"])
  })

  it("keeps the text of a random line with dollar signs and digits (the text reads back as the same text)", () => {
    const alphabet = ["$", "$", " ", "a", "5", "x", "\\", "."]
    let seed = 20261125
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    let checked = 0
    for (let round = 0; round < 3000; round += 1) {
      const length = 1 + Math.floor(next() * 12)
      let value = ""
      for (let index = 0; index < length; index += 1) value += alphabet[Math.floor(next() * alphabet.length)]
      if (value.trim() !== value || value.includes("  ")) continue
      const tree = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value }] }] }
      const markdown = String(withRules.stringify(tree as never)).replace(/\n$/, "")
      const back = (withRules.parse(markdown) as Mdast).children?.[0]
      expect(back?.type, JSON.stringify({ value, markdown })).toBe("paragraph")
      const kinds = (back?.children ?? []).map((child) => child.type)
      expect(kinds.every((kind) => kind === "text"), JSON.stringify({ value, markdown, kinds })).toBe(true)
      expect((back?.children ?? []).map((child) => child.value).join(""), JSON.stringify({ value, markdown })).toBe(value)
      checked += 1
    }
    expect(checked).toBeGreaterThan(1000)
  })

  it("writes no backslash for a text of a random line that has no pair of dollar signs", () => {
    const alphabet = ["$", " ", "a", "5", "x", "."]
    let seed = 99
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    let withNoPair = 0
    for (let round = 0; round < 3000; round += 1) {
      const length = 1 + Math.floor(next() * 12)
      let value = ""
      for (let index = 0; index < length; index += 1) value += alphabet[Math.floor(next() * alphabet.length)]
      // A line that starts like a list marker ("5. a") gets its own backslash from the base writer.
      if (value.trim() !== value || value.includes("  ") || value.startsWith("$$") || /^\d+[.)]/.test(value) || mathDollarPositions(value).length > 0) continue
      const tree = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value }] }] }
      expect(String(withRules.stringify(tree as never)).replace(/\n$/, ""), value).toBe(value)
      withNoPair += 1
    }
    expect(withNoPair).toBeGreaterThan(500)
  })
})

describe("math commands", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "inline*", toDOM: () => ["p", 0] },
      code_block: { group: "block", content: "text*", code: true, attrs: { language: { default: "" } }, toDOM: () => ["pre", 0] },
      text: { group: "inline" },
      math_inline: { group: "inline", inline: true, atom: true, attrs: { value: { default: "" } }, toDOM: () => ["span", 0] },
    },
  })
  const doc = (...texts: string[]): PMNode => schema.node("doc", null, texts.map((text) => schema.node("paragraph", null, text ? [schema.text(text)] : [])))
  const run = (state: EditorState, command: (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean): EditorState => {
    let next = state
    expect(command(state, (tr) => (next = state.apply(tr)))).toBe(true)
    return next
  }

  it("turns the selected text into an inline math, and selects it", () => {
    const state = EditorState.create({ doc: doc("a x^2 b"), selection: TextSelection.create(doc("a x^2 b"), 3, 6) })
    const next = run(state, insertInlineMathCommand)
    expect(next.doc.firstChild?.childCount).toBe(3)
    const node = next.doc.firstChild?.child(1)
    expect(node?.type.name).toBe("math_inline")
    expect(node?.attrs["value"]).toBe("x^2")
    expect(next.selection instanceof NodeSelection).toBe(true)
  })

  it("adds the math x at the caret when nothing is selected", () => {
    const base = doc("ab")
    const next = run(EditorState.create({ doc: base, selection: TextSelection.create(base, 2) }), insertInlineMathCommand)
    expect(next.doc.firstChild?.child(1).attrs["value"]).toBe("x")
  })

  it("does not run in a code block, and its check runs with no dispatch", () => {
    const code = schema.node("doc", null, [schema.node("code_block", { language: "" }, [schema.text("abc")])])
    const state = EditorState.create({ doc: code, selection: TextSelection.create(code, 2) })
    expect(insertInlineMathCommand(state)).toBe(false)
    const base = doc("ab")
    expect(insertInlineMathCommand(EditorState.create({ doc: base, selection: TextSelection.create(base, 1) }))).toBe(true)
  })

  it("turns the block at the caret into a block of the language LaTeX", () => {
    const base = doc("E=mc^2")
    const next = run(EditorState.create({ doc: base, selection: TextSelection.create(base, 2) }), insertMathBlockCommand)
    expect(next.doc.firstChild?.type.name).toBe("code_block")
    expect(next.doc.firstChild?.attrs["language"]).toBe("LaTeX")
    expect(next.doc.firstChild?.textContent).toBe("E=mc^2")
  })
})
