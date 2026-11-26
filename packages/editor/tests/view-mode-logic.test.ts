import { history, undo } from "@codemirror/commands"
import { EditorState, Transaction } from "@codemirror/state"
import { ySyncPluginKey } from "y-prosemirror"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { buildToolbarItems, type ToolbarContext } from "../src/toolbar/toolbar-items"
import { commandsFromToolbarItems } from "../src/palette/palette-commands"
import {
  isViewMode,
  nextViewMode,
  parseStoredViewMode,
  showsEditor,
  showsSource,
  sideBySideLayout,
  VIEW_MODE_LABELS,
  VIEW_MODES,
} from "../src/view-mode/view-mode-logic"

// Unit 28B: the rules of the three view modes.

describe("view modes (unit 28B)", () => {
  it("has four modes with their labels (unit 37A adds Web)", () => {
    expect(VIEW_MODES).toEqual(["editor", "source", "side", "web"])
    expect(VIEW_MODES.map((mode) => VIEW_MODE_LABELS[mode])).toEqual(["Editor", "Source", "Side by side", "Web"])
  })

  it("starts in Editor with no stored mode or an unknown one, and keeps a stored mode", () => {
    expect(parseStoredViewMode(null)).toBe("editor")
    expect(parseStoredViewMode("columns")).toBe("editor")
    expect(parseStoredViewMode("source")).toBe("source")
    expect(parseStoredViewMode("side")).toBe("side")
    expect(parseStoredViewMode("web")).toBe("web")
    expect(isViewMode("side")).toBe(true)
    expect(isViewMode("web")).toBe(true)
    expect(isViewMode(3)).toBe(false)
  })

  it("starts in Side by side once on a machine that had the old source pane open", () => {
    expect(parseStoredViewMode(null, "1")).toBe("side")
    expect(parseStoredViewMode("editor", "1")).toBe("editor")
    expect(parseStoredViewMode(null, null)).toBe("editor")
  })

  it("cycles Editor, Source, Side by side, Web, then Editor", () => {
    expect(nextViewMode("editor")).toBe("source")
    expect(nextViewMode("source")).toBe("side")
    expect(nextViewMode("side")).toBe("web")
    expect(nextViewMode("web")).toBe("editor")
  })

  it("shows the source and the editor by the mode, and shows neither in Web", () => {
    expect(VIEW_MODES.map((mode) => [showsSource(mode), showsEditor(mode)])).toEqual([
      [false, true],
      [true, false],
      [true, true],
      [false, false],
    ])
  })

  it("puts the source above the editor below 680 pixels", () => {
    expect(sideBySideLayout(680)).toBe("columns")
    expect(sideBySideLayout(1194)).toBe("columns")
    expect(sideBySideLayout(679)).toBe("stacked")
    expect(sideBySideLayout(594)).toBe("stacked")
  })
})

describe("the toolbar in Source mode (unit 28B)", () => {
  function context(active: boolean, canUndo = true): ToolbarContext {
    return {
      ctx: null as never,
      themeState: { get: () => "default", set: () => {}, subscribe: () => () => {} } as never,
      source: { active: () => active, undo: () => {}, redo: () => {}, canUndo: () => canUndo, canRedo: () => false },
      themePicker: { open: () => {} },
      lineNumbers: { isOn: () => false, toggle: () => {} },
    }
  }

  it("disables the formatting buttons and the paragraph style, and keeps Undo, the theme, and the line numbers", () => {
    const items = buildToolbarItems()
    const enabled = items.flatMap((item) => (item.kind === "separator" || (item.isDisabled?.(context(true)) ?? false) ? [] : [item.id]))
    expect(enabled).toEqual(["undo", "theme", "theme-picker", "line-numbers"])
    const palette = commandsFromToolbarItems(items, context(true), () => {}).map((command) => command.id)
    expect(palette.some((id) => id.startsWith("toolbar:heading:"))).toBe(false)
    expect(palette).toContain("toolbar:theme:nord")
    expect(palette).not.toContain("toolbar:bold")
  })

  it("asks the source for Undo and Redo", () => {
    const undoItem = buildToolbarItems().find((item) => item.kind === "button" && item.id === "undo")
    expect(undoItem?.kind === "button" && undoItem.isDisabled?.(context(true, false))).toBe(true)
    expect(undoItem?.kind === "button" && undoItem.isDisabled?.(context(true, true))).toBe(false)
  })
})

describe("one undo never removes the text of the other side (unit 28B)", () => {
  it("the source undo removes the typed text and keeps a change that came from the document", () => {
    let state = EditorState.create({ doc: "one\n", extensions: [history()] })
    state = state.update({ changes: { from: 3, insert: " typed" }, userEvent: "input.type" }).state
    // The document change, written the way `source-view.ts` writes it.
    state = state.update({ changes: { from: 0, insert: "remote\n" }, annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] }).state
    expect(state.doc.toString()).toBe("remote\none typed\n")
    undo({ state, dispatch: (tr) => (state = tr.state) })
    expect(state.doc.toString()).toBe("remote\none\n")
  })

  it("the editor undo removes the editor text and keeps the text that the source applied", () => {
    const doc = new Y.Doc()
    const text = doc.getText("body")
    // The same scope as `yUndoPlugin`: local edits of `ySyncPlugin`, and
    // not a transaction with `addToHistory: false`.
    const undoManager = new Y.UndoManager(text, {
      trackedOrigins: new Set([ySyncPluginKey]),
      captureTransaction: (tr) => tr.meta.get("addToHistory") !== false,
    })
    doc.transact(() => text.insert(0, "editor "), ySyncPluginKey)
    undoManager.stopCapturing()
    doc.transact((tr) => {
      tr.meta.set("addToHistory", false)
      text.insert(text.length, "source")
    }, ySyncPluginKey)
    undoManager.undo()
    expect(text.toString()).toBe("source")
  })
})
