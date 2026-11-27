import type { ColorName } from "../markdown/color-logic"
import { rowIconView } from "./item-icon-logic"
import type { SectionIcon } from "./sidebar-sections"

// Unit 38B: the icons of the sidebar (Q-A 31.5, 31.6). Inline SVG, so the
// icons need no file and take the color of the text.
// - folder: a closed custom group. The path is the folder of x-pdf
//   (`packages/editor/src/app/icons.ts`), so both apps look alike.
// - folder-open: Unit 38F. The same group when it is open. The icon replaces
//   the fold chevron (Q-A 34.4).
// - pin: Pinned, a virtual section with no folder on disk.
// - tray: Ungrouped, a virtual section. Its files are at the top of the sync
//   folder, not in a folder of their own.
// - sort: the two arrows of the sort button of x-pdf.
// - page: Unit 38F. The icon of a document row when it has no emoji.

type Shape = SectionIcon | "sort" | "page"

const SVG_NS = "http://www.w3.org/2000/svg"

const SHAPES: Readonly<Record<Shape, string>> = {
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" opacity="0.85"/>',
  "folder-open": '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h8A1.5 1.5 0 0 1 20 8.5V10H7.2a1.5 1.5 0 0 0-1.4 1L3 17.5z" fill="currentColor" opacity="0.85"/><path d="M6.6 11.4A1 1 0 0 1 7.5 11H21.6a1 1 0 0 1 .95 1.3l-2 5.6A1.5 1.5 0 0 1 19.1 19H4.5a1.2 1.2 0 0 1-1.1-1.7z" fill="currentColor" opacity="0.6"/>',
  pin: '<path d="M8.5 3h7M10 3v5.5L6.5 13v1.5h11V13L14 8.5V3M12 14.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  tray: '<path d="M3 13l2.6-7.4A1.5 1.5 0 0 1 7 4.5h10a1.5 1.5 0 0 1 1.4 1.1L21 13v5.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3 13h5l1.5 2.5h5L16 13h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  sort: '<path d="M8 19V5M4.5 8.5L8 5l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 5v14M12.5 15.5L16 19l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  page: '<path d="M6.5 3.5h7.6L19 8.4v11.1a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3.7V8.5h4.8M8.5 12.5h7M8.5 16h7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
}

function svg(shape: Shape): SVGSVGElement {
  const element = document.createElementNS(SVG_NS, "svg")
  element.setAttribute("viewBox", "0 0 24 24")
  element.setAttribute("aria-hidden", "true")
  element.setAttribute("focusable", "false")
  element.innerHTML = SHAPES[shape]
  return element
}

// The icon of a section header. The color tag of the section tints the icon,
// as the first tag tints the folder of x-pdf. Unit 38F: every header has an
// icon, so the names of all headers start at one line.
export function sectionIconElement(icon: SectionIcon, colorTag: ColorName | null): HTMLSpanElement {
  const box = document.createElement("span")
  box.className = "x-sidebar-section-icon"
  box.setAttribute("aria-hidden", "true")
  box.dataset["icon"] = icon
  box.append(svg(icon))
  if (colorTag !== null) box.style.setProperty("--x-section-icon-color", `var(--x-color-text-${colorTag})`)
  return box
}

// The icon of a document row or of a rail button (Q-A 34.3). An emoji shows as
// text. Without one, the page icon takes the color of the tint. `data-icon`
// tells the two apart for the browser rows.
export function rowIconElement(icon: string | null, tint: ColorName | null, className = "x-sidebar-item-icon"): HTMLSpanElement {
  const box = document.createElement("span")
  box.className = className
  box.setAttribute("aria-hidden", "true")
  const view = rowIconView(icon ?? undefined)
  if (view.kind === "emoji") {
    box.dataset["icon"] = "emoji"
    box.textContent = view.emoji
  } else {
    box.dataset["icon"] = "page"
    box.append(svg("page"))
    if (tint !== null) box.style.setProperty("--x-item-icon-color", `var(--x-color-text-${tint})`)
  }
  return box
}

export function sortIconElement(): SVGSVGElement {
  const element = svg("sort")
  element.setAttribute("class", "x-sidebar-sort-icon")
  return element
}
