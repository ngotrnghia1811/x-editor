import { Schema } from "@milkdown/kit/prose/model"

// A minimal schema matching the REAL node type names
// `@milkdown/preset-commonmark` uses in this project's live editor:
// `doc`, `paragraph`, `heading` (with a numeric `level` attribute),
// `code_block`, and `text`, plus a `strong` mark. Confirmed by reading
// `@milkdown/preset-commonmark`'s own source directly
// (`node/heading.ts`'s `$nodeSchema('heading', ...)`, `node/code-block.ts`'s
// `$nodeSchema('code_block', ...)` with `content: 'text*'` and
// `marks: ''`), not assumed from memory.
//
// Built by hand here instead of through a live Milkdown editor, because
// this project's Vitest config runs the editor package under
// `environment: "node"`, with no DOM at all
// (`packages/editor/vite.config.ts`, `test: { environment: "node" }`),
// so a live Crepe instance or `EditorView` cannot exist inside a test.
// `find-logic.ts`, `word-count-logic.ts`, and `outline-logic.ts` all
// operate on a plain `Node`, never on a view, so this schema is enough
// to exercise the real functions with a real ProseMirror document.
// This file's name does not match `*.test.ts`, so Vitest never runs it
// as a test on its own, the same convention
// `packages/hub/tests/test-helpers.ts` already uses.
export const testSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 1 } },
    },
    // `code: true` matches the real `code_block` schema of
    // `@milkdown/preset-commonmark`. Round 22 (paste as plain text) reads it.
    code_block: { group: "block", content: "text*", marks: "", code: true },
    // Round 22 (Unit 22D): a leaf block with the real divider name, for the
    // title Enter rule (`title/body-entry.ts`).
    hr: { group: "block" },
    // Unit 28A: the real quote and list names of `@milkdown/preset-commonmark`
    // (`node/blockquote.ts`, `node/bullet-list.ts`, `node/list-item.ts`),
    // for the quote Backspace rule (`editor/quote-backspace.ts`).
    blockquote: { group: "block", content: "block+", defining: true },
    bullet_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*", defining: true },
    text: { group: "inline" },
  },
  marks: {
    strong: {},
    // Unit 27C: the real link mark of `@milkdown/preset-commonmark`
    // (`mark/link.ts`): an `href` and a `title`, and the default `excludes`,
    // so two links never overlap. `inlineCode` has `code: true`, the same as
    // the real `inlineCode` mark.
    link: { attrs: { href: {}, title: { default: null } } },
    inlineCode: { code: true },
  },
})
