import type { NodeSpec } from "@milkdown/kit/prose/model"
import { TOGGLE_TITLE_NAME } from "../folding/fold-logic"
import { colorFromCssValue, COLOR_DATA_ATTRIBUTES, isColorName } from "../markdown/color-logic"

// Unit 28C: the node specs of the toggle block (`toggle-schema.ts`), with
// no Milkdown parts, so `tests/toggle-sync.test.ts` builds the same schema
// under plain Node.
export const TOGGLE_TITLE_SPEC: NodeSpec = {
  content: "text*",
  marks: "",
  defining: true,
  // WHY isolating: a Delete at the end of the block above, or a Backspace at
  // the start of the title, must not join the title with another block.
  // `toggle-commands.ts` gives the Backspace its own rule.
  isolating: true,
  // Unit 38J: the heading level of the title. 0 is a plain title, as before.
  // 1 to 6 is a title that looks like that heading and that the Markdown
  // holds as `<summary><h2>Title</h2></summary>` (`toggle-markdown.ts`).
  attrs: { level: { default: 0, validate: "number" } },
  parseDOM: [
    {
      tag: "div[data-type='toggle-title']",
      getAttrs: (dom: HTMLElement) => ({ level: headingLevelOf(dom.getAttribute(TITLE_LEVEL_ATTRIBUTE)) }),
    },
    {
      tag: "summary",
      // A `<summary>` that holds one heading, from a web page or from
      // another editor, keeps the level and reads the text of the heading.
      getAttrs: (dom: HTMLElement) => ({ level: headingLevelOfElement(onlyChildElement(dom)) }),
      contentElement: (dom: HTMLElement) => {
        const only = onlyChildElement(dom)
        return only && headingLevelOfElement(only) > 0 ? only : dom
      },
    },
  ],
  toDOM: (node) => {
    const level = headingLevelOf(String(node.attrs["level"]))
    return level > 0
      ? ["div", { "data-type": "toggle-title", class: "x-toggle-title x-toggle-title-heading", [TITLE_LEVEL_ATTRIBUTE]: String(level) }, 0]
      : ["div", { "data-type": "toggle-title", class: "x-toggle-title" }, 0]
  },
}

// The data attribute that holds the level in the editor DOM.
export const TITLE_LEVEL_ATTRIBUTE = "data-heading-level"

// The level 1 to 6 of `text`, or 0 for anything else.
export function headingLevelOf(text: string | null): number {
  const level = Number(text)
  return Number.isInteger(level) && level >= 1 && level <= 6 ? level : 0
}

function onlyChildElement(dom: HTMLElement): HTMLElement | null {
  return dom.children.length === 1 ? (dom.children[0] as HTMLElement) : null
}

function headingLevelOfElement(element: HTMLElement | null): number {
  const match = /^h([1-6])$/i.exec(element?.tagName ?? "")
  return match ? Number(match[1]) : 0
}

const COLOR_ATTRIBUTE = COLOR_DATA_ATTRIBUTES.background

// Unit 32A: the colour of a toggle block as the background of the whole
// fold. `color` is one of the 9 names, or null for no colour. The Markdown
// holds it as `<details style="background-color: yellow">`
// (`toggle-markdown.ts`), and the editor draws it with the same data
// attribute as a coloured span, so `markdown/colors.css` gives it the shade
// of the theme. A copy inside x-editor reads the data attribute back, and a
// paste of a `<details>` from Typora or a web page reads its CSS colour.
export const TOGGLE_BLOCK_SPEC: NodeSpec = {
  group: "block",
  content: `${TOGGLE_TITLE_NAME} block+`,
  defining: true,
  attrs: { color: { default: null, validate: "string|null" } },
  parseDOM: [
    {
      tag: "div[data-type='toggle']",
      getAttrs: (dom: HTMLElement) => {
        const name = dom.getAttribute(COLOR_ATTRIBUTE) ?? ""
        return { color: isColorName(name) ? name : null }
      },
    },
    {
      tag: "details",
      getAttrs: (dom: HTMLElement) => {
        const name = dom.getAttribute(COLOR_ATTRIBUTE) ?? ""
        return { color: isColorName(name) ? name : colorFromCssValue(dom.style?.backgroundColor ?? "") }
      },
    },
  ],
  toDOM: (node) => {
    const color = typeof node.attrs["color"] === "string" && isColorName(node.attrs["color"]) ? node.attrs["color"] : null
    return color
      ? ["div", { "data-type": "toggle", class: "x-toggle x-toggle-colored", [COLOR_ATTRIBUTE]: color }, 0]
      : ["div", { "data-type": "toggle", class: "x-toggle" }, 0]
  },
}
