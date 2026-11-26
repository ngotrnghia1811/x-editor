import type { ColorName } from "../markdown/color-logic"
import type { SectionIcon } from "./sidebar-sections"

// Unit 38B: the icons of the sidebar (Q-A 31.5, 31.6). Inline SVG, so the
// icons need no file and take the color of the text.
// - folder: a custom group. The path is the folder of x-pdf
//   (`packages/editor/src/app/icons.ts`), so both apps look alike.
// - pin: Pinned, a virtual section with no folder on disk.
// - tray: Ungrouped, a virtual section. Its files are at the top of the sync
//   folder, not in a folder of their own.
// - sort: the two arrows of the sort button of x-pdf.

const SVG_NS = "http://www.w3.org/2000/svg"

const SHAPES: Readonly<Record<SectionIcon | "sort", string>> = {
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" opacity="0.85"/>',
  pin: '<path d="M8.5 3h7M10 3v5.5L6.5 13v1.5h11V13L14 8.5V3M12 14.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  tray: '<path d="M3 13l2.6-7.4A1.5 1.5 0 0 1 7 4.5h10a1.5 1.5 0 0 1 1.4 1.1L21 13v5.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3 13h5l1.5 2.5h5L16 13h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  sort: '<path d="M8 19V5M4.5 8.5L8 5l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 5v14M12.5 15.5L16 19l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
}

function svg(shape: SectionIcon | "sort"): SVGSVGElement {
  const element = document.createElementNS(SVG_NS, "svg")
  element.setAttribute("viewBox", "0 0 24 24")
  element.setAttribute("aria-hidden", "true")
  element.setAttribute("focusable", "false")
  element.innerHTML = SHAPES[shape]
  return element
}

// The icon of a section header. Null gives an empty box of the same size, so
// the names of all headers start at one line (Templates has no icon). The
// color tag of the section tints the icon, as the first tag tints the folder
// of x-pdf.
export function sectionIconElement(icon: SectionIcon | null, colorTag: ColorName | null): HTMLSpanElement {
  const box = document.createElement("span")
  box.className = "x-sidebar-section-icon"
  box.setAttribute("aria-hidden", "true")
  box.dataset["icon"] = icon ?? "none"
  if (icon !== null) box.append(svg(icon))
  if (colorTag !== null) box.style.setProperty("--x-section-icon-color", `var(--x-color-text-${colorTag})`)
  return box
}

export function sortIconElement(): SVGSVGElement {
  const element = svg("sort")
  element.setAttribute("class", "x-sidebar-sort-icon")
  return element
}
