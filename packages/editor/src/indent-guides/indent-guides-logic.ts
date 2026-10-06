// Unit 28C: the indent guides, the parts with no DOM, so
// `tests/indent-guides-logic.test.ts` runs them under plain Node. The user
// asked: "just make it configurable (default: every tab (4 spaces)), Nested
// lists". Three options of this machine, in the Page setup section of
// Settings:
// - "Indent guides": On or Off. On by default.
// - "Guide step": the number of spaces of one indent step, 4 by default.
// - "Guides in nested lists": On or Off. On by default.
//
// How the step applies:
// - In the rich editor, indentation is the structure of the document: a
//   nested list sits one level inside its parent item, with no spaces. One
//   guide goes down from the marker of each parent item, along its nested
//   list, at every level. The step does not change those guides, so the
//   guides never move the text.
// - In the Markdown source and in a code block (CodeMirror), indentation is
//   spaces and tabs at the start of a line. One guide goes at every step of
//   N spaces of that indentation (`guideColumns`).

export const INDENT_GUIDES_STORAGE_KEY = "x-editor.indent-guides"

export interface IndentGuides {
  readonly on: boolean
  readonly step: number
  readonly lists: boolean
}

export const DEFAULT_INDENT_GUIDES: IndentGuides = { on: true, step: 4, lists: true }

// The steps that the list of Settings offers.
export const GUIDE_STEPS: readonly number[] = [2, 3, 4, 8]

// The width of a tab, in columns, for the guides of the source.
export const TAB_COLUMNS = 4

export function isDefaultIndentGuides(value: IndentGuides): boolean {
  return value.on === DEFAULT_INDENT_GUIDES.on && value.step === DEFAULT_INDENT_GUIDES.step && value.lists === DEFAULT_INDENT_GUIDES.lists
}

// Blocked or broken storage only means the defaults.
export function parseStoredIndentGuides(raw: string | null): IndentGuides {
  if (raw === null) return DEFAULT_INDENT_GUIDES
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_INDENT_GUIDES
    const record = value as Record<string, unknown>
    const step = typeof record["step"] === "number" && GUIDE_STEPS.includes(record["step"]) ? record["step"] : DEFAULT_INDENT_GUIDES.step
    return {
      on: typeof record["on"] === "boolean" ? record["on"] : DEFAULT_INDENT_GUIDES.on,
      step,
      lists: typeof record["lists"] === "boolean" ? record["lists"] : DEFAULT_INDENT_GUIDES.lists,
    }
  } catch {
    return DEFAULT_INDENT_GUIDES
  }
}

// The stored text, or null for the defaults (the key goes away).
export function serializeIndentGuides(value: IndentGuides): string | null {
  return isDefaultIndentGuides(value) ? null : JSON.stringify({ on: value.on, step: value.step, lists: value.lists })
}

// The offsets in `line` of the characters that start a guide: one at each
// step of `step` columns of the indentation at the start of the line, from
// column 0, before the first character that is not white space. A tab
// moves to the next multiple of `TAB_COLUMNS`. A guide column inside a tab
// gets no guide. A line of white space only gets no guide, so an empty
// line in a list shows none.
export function guideColumns(line: string, step: number, tabColumns: number = TAB_COLUMNS): number[] {
  if (step < 1) return []
  const offsets: number[] = []
  let column = 0
  let index = 0
  while (index < line.length) {
    const char = line[index]
    if (char !== " " && char !== "\t") break
    if (column % step === 0) offsets.push(index)
    column = char === "\t" ? (Math.floor(column / tabColumns) + 1) * tabColumns : column + 1
    index += 1
  }
  if (index >= line.length) return []
  // The guide at the column where the text starts belongs to the text.
  return offsets.filter((offset) => offset < index)
}
