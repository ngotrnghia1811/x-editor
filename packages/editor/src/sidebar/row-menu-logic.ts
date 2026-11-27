import { COLOR_LABELS, COLOR_NAMES, type ColorName } from "../markdown/color-logic"

// Unit 34B: the one menu of a sidebar row and of a group header. No DOM code,
// so `tests/row-menu-logic.test.ts` checks each rule under plain Node.
//
// The menu holds the actions that the row buttons held before (Pin,
// Template, Rename, Move, Delete) and the color tag. It opens in three ways:
// a right click, the "..." button, and a long press on a touch screen.

// The ids of the items. The view runs the action of an id.
export type DocumentMenuAction =
  | "pin"
  | "template"
  | "rename"
  | "move"
  | "color"
  | "icon"
  | "removeIcon"
  | "split"
  | "reveal"
  | "delete"
export type GroupMenuAction = "rename" | "up" | "down" | "color" | "reveal" | "delete"

export interface MenuItemSpec<Action extends string = string> {
  action: Action
  label: string
  // A disabled item shows and cannot run, for example Move up on the first
  // group.
  disabled?: boolean
  // The item opens the list of colors in place of the menu.
  opensColors?: boolean
  // The item deletes something, so it shows in the danger color.
  danger?: boolean
  // Unit 38B: a check item, for example a kind of the sort menu. True or false
  // shows a check box state. Absent for a plain item.
  checked?: boolean
}

export interface DocumentMenuFacts {
  pinned: boolean
  template: boolean
  // True when at least one custom group exists. "Move to group" shows then.
  hasGroups: boolean
  // Unit 34C-1: the label of "Show in Finder", or null when the page has no
  // linked folder (a browser tab, the iPad web app).
  revealLabel?: string | null
  // Unit 38F: true when the document has its own emoji icon. "Remove icon"
  // shows then, and not before.
  hasIcon?: boolean
}

// The items of a document row, in this order: Pin, Template, Rename, Move to
// group, Color tag, Choose icon, Remove icon (only with an icon), Open in
// split view, Show in Finder (desktop only), Delete. The labels name the state
// now, like the label of the palette commands (`app:toggle-pin`,
// `app:toggle-template`).
export function documentMenuItems(facts: DocumentMenuFacts): MenuItemSpec<DocumentMenuAction>[] {
  const items: MenuItemSpec<DocumentMenuAction>[] = [
    { action: "pin", label: facts.pinned ? "Unpin" : "Pin" },
    { action: "template", label: facts.template ? "Unmark as template" : "Mark as template" },
    { action: "rename", label: "Rename" },
  ]
  if (facts.hasGroups) items.push({ action: "move", label: "Move to group" })
  items.push({ action: "color", label: "Color tag", opensColors: true })
  items.push({ action: "icon", label: "Choose icon" })
  if (facts.hasIcon) items.push({ action: "removeIcon", label: "Remove icon" })
  items.push({ action: "split", label: "Open in split view" })
  if (facts.revealLabel) items.push({ action: "reveal", label: facts.revealLabel })
  items.push({ action: "delete", label: "Delete", danger: true })
  return items
}

// Unit 35B: the items of a row of the Opened section, in this order: Show in
// Finder (desktop only, and the section exists on the desktop only), Close.
// Close removes the row from the list. It never deletes the file (Q-A 14.7).
export type OpenedMenuAction = "reveal" | "close"

export function openedMenuItems(revealLabel: string | null): MenuItemSpec<OpenedMenuAction>[] {
  const items: MenuItemSpec<OpenedMenuAction>[] = []
  if (revealLabel) items.push({ action: "reveal", label: revealLabel })
  items.push({ action: "close", label: "Close" })
  return items
}

export interface GroupMenuFacts {
  // The place of the group among the sections that move, from 0. Unit 38B:
  // Pinned and Ungrouped move too, so a group above Ungrouped can move down.
  index: number
  count: number
  // Unit 34C-1: as in `DocumentMenuFacts`.
  revealLabel?: string | null
}

// The items of a group header, in this order: Rename, Move up, Move down,
// Color tag, Show in Finder (desktop only), Delete. Move up is off on the
// first group and Move down on the last one.
export function groupMenuItems(facts: GroupMenuFacts): MenuItemSpec<GroupMenuAction>[] {
  const items: MenuItemSpec<GroupMenuAction>[] = [
    { action: "rename", label: "Rename" },
    { action: "up", label: "Move up", disabled: facts.index <= 0 },
    { action: "down", label: "Move down", disabled: facts.index >= facts.count - 1 },
    { action: "color", label: "Color tag", opensColors: true },
  ]
  if (facts.revealLabel) items.push({ action: "reveal", label: facts.revealLabel })
  items.push({ action: "delete", label: "Delete", danger: true })
  return items
}

// Unit 38B: the items of the header of Pinned and of Ungrouped, the virtual
// sections (Q-A 31.6): Move up, Move down, Color tag. No Rename and no
// Delete, because the section has no entry of its own and no folder.
export type SectionMenuAction = "up" | "down" | "color"

export function sectionMenuItems(facts: { index: number; count: number }): MenuItemSpec<SectionMenuAction>[] {
  return [
    { action: "up", label: "Move up", disabled: facts.index <= 0 },
    { action: "down", label: "Move down", disabled: facts.index >= facts.count - 1 },
    { action: "color", label: "Color tag", opensColors: true },
  ]
}

// Unit 34C-1: the name of the file manager of the system. Finder on macOS,
// "folder" elsewhere (the Files app of Ubuntu, Q-A 4.3).
export function revealLabelFor(platform: string): string {
  return platform === "darwin" ? "Show in Finder" : "Show in folder"
}

// The list of colors: "No color", then the 9 colors of the text colors
// (`markdown/color-logic.ts`). The color of now shows as checked.
export interface ColorChoice {
  color: ColorName | null
  label: string
  checked: boolean
}

export const NO_COLOR_LABEL = "No color"

export function colorChoices(current: ColorName | null | undefined): ColorChoice[] {
  const now = current ?? null
  return [
    { color: null, label: NO_COLOR_LABEL, checked: now === null },
    ...COLOR_NAMES.map((color) => ({ color, label: COLOR_LABELS[color], checked: now === color })),
  ]
}

// The color that a row shows. The tag of the document wins over the tag of
// its group. `null` is no tint.
export function tintOf(own: ColorName | null | undefined, group: ColorName | null | undefined): ColorName | null {
  return own ?? group ?? null
}

// ---------------------------------------------------------------------
// Place and keys
// ---------------------------------------------------------------------

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Size {
  width: number
  height: number
}

// A point as a rect with no size, for a right click or a long press.
export function pointRect(x: number, y: number): Rect {
  return { left: x, top: y, right: x, bottom: y }
}

// The room that the menu keeps to the edge of the window.
export const MENU_EDGE_MARGIN = 4

// Where the menu goes, as the position of its top left corner. A button
// opens it below the button, with its right edge on the right edge of the
// button. A point (a right click) is a rect with no size, so the menu opens
// at the point to the right and below. Near the right edge it flips to the
// left of the anchor, near the bottom edge it flips above the anchor, and
// in a window that is too small it keeps its top left corner in view.
export function placeMenu(anchor: Rect, size: Size, viewport: Size, margin: number = MENU_EDGE_MARGIN): { left: number; top: number } {
  let left = anchor.left
  if (left + size.width > viewport.width - margin) left = anchor.right - size.width
  let top = anchor.bottom
  if (top + size.height > viewport.height - margin) top = anchor.top - size.height
  // WHY the outer `max`: when the window is smaller than the menu, the top
  // left corner stays in view.
  return {
    left: Math.max(margin, Math.min(left, viewport.width - size.width - margin)),
    top: Math.max(margin, Math.min(top, viewport.height - size.height - margin)),
  }
}

// The next item for an arrow key. It skips the items that are off, and goes
// around at the end. `-1` when every item is off.
export function nextEnabledIndex(current: number, direction: 1 | -1, disabled: readonly boolean[]): number {
  const count = disabled.length
  if (count === 0) return -1
  // No item has the focus: Down goes to the first item, Up to the last one.
  if (current < 0 || current >= count) return direction === 1 ? firstEnabledIndex(disabled) : lastEnabledIndex(disabled)
  for (let step = 1; step <= count; step += 1) {
    const index = (((current + direction * step) % count) + count) % count
    if (disabled[index] !== true) return index
  }
  return -1
}

export function firstEnabledIndex(disabled: readonly boolean[]): number {
  return disabled.findIndex((off) => off !== true)
}

export function lastEnabledIndex(disabled: readonly boolean[]): number {
  for (let index = disabled.length - 1; index >= 0; index -= 1) if (disabled[index] !== true) return index
  return -1
}

// ---------------------------------------------------------------------
// Close on scroll
// ---------------------------------------------------------------------

// A scroll moves the opener by less than this many px: the menu stays.
export const SCROLL_CLOSE_TOLERANCE_PX = 1

// Unit 34B fix: does a scroll event close the open menu? Only when it moved
// the "..." button (`before` is its box at the open, `after` its box now).
// WHY not "any scroll": a `scroll` event comes one frame after the scroll
// that made it. The sidebar can scroll the open row into view just before a
// click, and its event then arrives 2 ms after the menu opened, so the menu
// closed at once (the `verify-desktop` row "Delete while the hub is away").
// A scroll of the editor, of a status panel, or of any other box that does
// not hold the button moves nothing either, so the menu stays. A scroll of the
// sidebar list, or of the page, that moves the button closes the menu,
// because the menu would no longer sit at its row. With no button before, or
// a button that left the page, there is nothing to compare, so the menu
// closes.
export function openerMoved(before: Rect | null, after: Rect | null, tolerance: number = SCROLL_CLOSE_TOLERANCE_PX): boolean {
  if (before === null || after === null) return true
  return Math.abs(after.left - before.left) >= tolerance || Math.abs(after.top - before.top) >= tolerance
}

// ---------------------------------------------------------------------
// Long press
// ---------------------------------------------------------------------

// The user chose 0.5 s for the iPad (Q-A 6.7).
export const LONG_PRESS_MS = 500

// A finger that moves more than this before the time is up starts a scroll
// or a drag, so no menu opens.
export const LONG_PRESS_MOVE_PX = 10

export function movedTooFar(startX: number, startY: number, x: number, y: number, limit: number = LONG_PRESS_MOVE_PX): boolean {
  return Math.hypot(x - startX, y - startY) > limit
}

// After a long press opened the menu, the same touch can still start a
// native drag of the row, or give a click on release. The view ignores both
// for this long.
export const LONG_PRESS_AFTERMATH_MS = 1000
