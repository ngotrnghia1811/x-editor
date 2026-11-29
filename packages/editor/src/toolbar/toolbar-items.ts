import type { Ctx } from "@milkdown/kit/ctx"
import { commandsCtx, editorViewCtx, type CmdKey } from "@milkdown/kit/core"
import type { MarkType, NodeType } from "@milkdown/kit/prose/model"
import {
  blockquoteSchema,
  bulletListSchema,
  codeBlockSchema,
  createCodeBlockCommand,
  emphasisSchema,
  headingSchema,
  inlineCodeSchema,
  insertHrCommand,
  isMarkSelectedCommand,
  isNodeSelectedCommand,
  linkSchema,
  orderedListSchema,
  strongSchema,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from "@milkdown/kit/preset/commonmark"
import { insertTableCommand, tableSchema, toggleStrikethroughCommand, strikethroughSchema } from "@milkdown/kit/preset/gfm"
import { findParentNode } from "@milkdown/kit/prose"
import { redo as yRedo, undo as yUndo, yUndoPluginKey } from "y-prosemirror"
import { toggleHighlightCommand, highlightSchema } from "../markdown/highlight-mark"
import { sizeAtSelection } from "../markdown/size-commands"
import { toggleTaskListCommand } from "../markdown/task-list"
import { ownUndoStep } from "../collab/undo-boundary"
import { setToggleTitleLevel, toggleTitleLevelOf } from "../toggle/toggle-commands"
import type { ChoiceMenuSpec } from "./choice-menu"
import { headingButtonText } from "./heading-label"
import { isThemeName, THEME_LABELS, THEME_NAMES, type ThemeState } from "../themes"
import { insertImageWithForm, toggleOrInsertLink } from "../editor/link-image-actions"
import {
  INSERT_HR_SHORTCUT,
  INSERT_IMAGE_SHORTCUT,
  INSERT_TABLE_SHORTCUT,
  TOGGLE_HIGHLIGHT_SHORTCUT,
  TOGGLE_LINK_SHORTCUT,
  TOGGLE_TASK_LIST_SHORTCUT,
} from "../editor/shortcuts"

// Unit 38C. WHY a call through the context: `command.run()` calls the editor
// that Milkdown created last, and a split view holds up to four editors.
// Each toolbar action calls the command in the context of its own editor.
function callIn<Payload>(ctx: Ctx, command: { key: CmdKey<Payload> }, payload?: Payload): boolean {
  return ctx.get(commandsCtx).call(command.key, payload)
}

// Unit 28B: the part of the editable Markdown source
// (`view-mode/source-view.ts`) that the toolbar needs. While `active()` is
// true (Source mode, with no editor on screen), the formatting buttons are
// disabled, and Undo and Redo act on the source.
export interface SourceToolbarTarget {
  active(): boolean
  undo(): void
  redo(): void
  canUndo(): boolean
  canRedo(): boolean
}

// Round 22 (Unit 22C): the part of the page-wide theme picker
// (`theme-picker/theme-picker.ts`) that the toolbar button needs, bound to
// the theme of the open document.
export interface ThemePickerOpener {
  open(): void
}

// Round 22 (Unit 22C): the part of the page-wide "Line numbers" toggle
// (`line-numbers/line-numbers.ts`) that the toolbar button needs.
export interface LineNumbersSwitch {
  isOn(): boolean
  toggle(): void
}

// Unit 30D: the part of the colour menu (`toolbar/color-menu.ts`) that the
// toolbar button needs.
export interface ColorMenuOpener {
  toggle(anchor?: HTMLElement | null): void
  isOpen(): boolean
}

// Unit 37B: the part of the size menu (`toolbar/size-menu.ts`) that the
// toolbar button needs.
export interface SizeMenuOpener {
  toggle(anchor?: HTMLElement | null): void
  isOpen(): boolean
}

// Unit 38A: the part of the choice menu (`toolbar/choice-menu.ts`) that the
// heading button needs.
export interface ChoiceMenuOpener {
  toggle(anchor: HTMLElement, spec: ChoiceMenuSpec): void
  isOpen(): boolean
}

// Unit 38A: the Export and Import actions of the open document
// (`file-transfer/file-transfer-controls.ts`). The floating toolbar builds
// its own Export and Import buttons and calls these.
export interface FileTransferActions {
  exportDocument(): void
  chooseImportFile(): void
}

export interface ToolbarContext {
  ctx: Ctx
  themeState: ThemeState
  // Optional, so a test can build a context with no source. With no
  // source, every button acts on the editor.
  source?: SourceToolbarTarget
  // Unit 28B: puts the focus back into the text after a toolbar action:
  // the source in Source mode, the editor otherwise. With no value, the
  // editor takes the focus.
  focusText?: () => void
  // Optional, so a test can build a context with no picker. With no
  // picker, the toolbar button shows as disabled and the palette leaves it
  // out.
  themePicker?: ThemePickerOpener
  lineNumbers?: LineNumbersSwitch
  // Unit 30C: the note while the Color theme of Page setup sets the colours
  // on this machine (`page-setup/theme-choice-logic.ts`), or null while the
  // document theme sets them. Unit 38A: only the palette reads it now, to
  // leave the theme list out. The bar shows no note.
  machineColorsNote?: () => { label: string; title: string } | null
  // Unit 38A: with no menu, the heading button shows as disabled.
  choiceMenu?: ChoiceMenuOpener
  fileTransfer?: FileTransferActions
  // Optional, so a test can build a context with no menu. With no menu, the
  // colour button shows as disabled and the palette leaves it out.
  colorMenu?: ColorMenuOpener
  // Unit 37B: same for the size menu.
  sizeMenu?: SizeMenuOpener
}

export interface ToolbarButtonItem {
  kind: "button"
  id: string
  label: string
  glyph: string
  shortcut?: string
  // Unit 30D: `element` is the button of the toolbar, for a menu that opens
  // below it. A palette command gives no element.
  run: (context: ToolbarContext, element?: HTMLElement) => void
  isActive?: (context: ToolbarContext) => boolean
  isDisabled?: (context: ToolbarContext) => boolean
  // `true` for a button that opens a panel and moves the focus into it.
  // The toolbar then does not put the focus back into the editor after
  // the click.
  keepsFocus?: boolean
  // Unit 28B: true for a button that works in Source mode too. Every other
  // button is disabled there, because it edits the editor, which does not
  // show (`buildToolbarItems`).
  worksInSource?: boolean
  // Unit 30D: true for a button that opens a menu. The toolbar gives it
  // `aria-haspopup` and `aria-expanded` in place of `aria-pressed`, and
  // `isActive` tells whether the menu is open.
  opensMenu?: boolean
  // Unit 37B: the text that the button shows in place of the glyph, for
  // example the size of the selection. An empty text shows the glyph.
  valueText?: (context: ToolbarContext) => string
  // Unit 38A: true for an item that has no button on the bar and no entry in
  // Settings, Toolbar. The palette keeps its command. WHY: the user took the
  // theme button off the bar (Q-A 31.2), and Settings and the palette keep
  // every path to a theme.
  barless?: boolean
}

// Unit 38A: how the bar draws a dropdown item: one square button, with a
// menu of the options under it.
export interface ToolbarMenuButton {
  // The accessible name of the button and of the menu, for example "Text
  // style".
  label: string
  // The text of the button for the current value, for example "H2".
  text: (value: string) => string
}

export interface ToolbarDropdownItem {
  kind: "dropdown"
  id: string
  label: string
  options: ReadonlyArray<{ value: string; label: string }>
  getValue: (context: ToolbarContext) => string
  setValue: (context: ToolbarContext, value: string) => void
  // Unit 28B: a disabled list shows, takes no change, and stays out of the
  // palette.
  isDisabled?: (context: ToolbarContext) => boolean
  worksInSource?: boolean
  // Unit 38A: a dropdown item with no `menuButton` has no place on the bar.
  menuButton?: ToolbarMenuButton
  barless?: boolean
}

export interface ToolbarSeparator {
  kind: "separator"
}

export type ToolbarItem = ToolbarButtonItem | ToolbarDropdownItem | ToolbarSeparator

function markButton(options: {
  id: string
  label: string
  glyph: string
  shortcut: string
  toggle: (ctx: Ctx) => boolean
  markType: (ctx: Ctx) => MarkType
}): ToolbarButtonItem {
  return {
    kind: "button",
    id: options.id,
    label: options.label,
    glyph: options.glyph,
    shortcut: options.shortcut,
    run: (context) => {
      options.toggle(context.ctx)
    },
    isActive: (context) => callIn(context.ctx, isMarkSelectedCommand, options.markType(context.ctx)),
  }
}

function nodeButton(options: {
  id: string
  label: string
  glyph: string
  shortcut?: string
  run: (ctx: Ctx) => void
  nodeType: (ctx: Ctx) => NodeType
}): ToolbarButtonItem {
  return {
    kind: "button",
    id: options.id,
    label: options.label,
    glyph: options.glyph,
    shortcut: options.shortcut,
    run: (context) => {
      options.run(context.ctx)
    },
    isActive: (context) => callIn(context.ctx, isNodeSelectedCommand, options.nodeType(context.ctx)),
  }
}

function getHeadingValue(context: ToolbarContext): string {
  const view = context.ctx.get(editorViewCtx)
  // Unit 38J: in a toggle title the button shows the level of the title.
  const titleLevel = toggleTitleLevelOf(view.state)
  if (titleLevel !== null) return String(titleLevel)
  const headingType = headingSchema.type(context.ctx)
  const found = findParentNode((node) => node.type === headingType)(view.state.selection)
  if (!found) return "0"
  return String(found.node.attrs.level)
}

export const HEADING_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "0", label: "Paragraph" },
  { value: "1", label: "Heading 1" },
  { value: "2", label: "Heading 2" },
  { value: "3", label: "Heading 3" },
  { value: "4", label: "Heading 4" },
  { value: "5", label: "Heading 5" },
  { value: "6", label: "Heading 6" },
]

// Unit 28B: in Source mode, a button or a list that edits the editor is
// disabled. WHY disabled and not a Markdown insert at the caret of the
// source: the user types the Markdown there, and a disabled button says
// plainly that the formatting acts in the editor. Side by side keeps every
// button on, for the editor on the right.
function blockedInSource(context: ToolbarContext): boolean {
  return context.source?.active() ?? false
}

export function buildToolbarItems(): ToolbarItem[] {
  return allToolbarItems().map((item) => {
    if (item.kind === "separator" || item.worksInSource) return item
    const isDisabled = item.isDisabled
    return { ...item, isDisabled: (context: ToolbarContext) => blockedInSource(context) || (isDisabled?.(context) ?? false) }
  })
}

function allToolbarItems(): ToolbarItem[] {
  return [
    // Undo and redo call `y-prosemirror`'s own command functions directly,
    // not a Milkdown-wrapped command, because collab replaces
    // `prosemirror-history` with `Y.UndoManager` (see
    // `../collab/setup-collab.ts`). `Y.UndoManager` tracks only local
    // transactions, so these buttons can never undo another user's edit.
    // `hasUndoOps`/`hasRedoOps` come straight from `yUndoPlugin`'s own
    // plugin state (node_modules/y-prosemirror/src/plugins/undo-plugin.js),
    // the Yjs equivalent of the old `undoDepth`/`redoDepth` check.
    {
      kind: "button",
      id: "undo",
      label: "Undo",
      glyph: "\u21B6",
      shortcut: "Mod-z",
      run: (context) => {
        // Unit 28B: in Source mode, the undo history of the source.
        if (context.source?.active()) {
          context.source.undo()
          return
        }
        // `y-prosemirror`'s plain `undo` takes only `state`: it calls
        // `undoManager.undo()` directly and the view repaints through
        // `ySyncPlugin`'s own Yjs observer, not a returned transaction.
        yUndo(context.ctx.get(editorViewCtx).state)
      },
      isDisabled: (context) =>
        context.source?.active() ? !context.source.canUndo() : !(yUndoPluginKey.getState(context.ctx.get(editorViewCtx).state)?.hasUndoOps ?? false),
      worksInSource: true,
    },
    {
      kind: "button",
      id: "redo",
      label: "Redo",
      glyph: "\u21B7",
      shortcut: "Mod-y",
      run: (context) => {
        if (context.source?.active()) {
          context.source.redo()
          return
        }
        yRedo(context.ctx.get(editorViewCtx).state)
      },
      isDisabled: (context) =>
        context.source?.active() ? !context.source.canRedo() : !(yUndoPluginKey.getState(context.ctx.get(editorViewCtx).state)?.hasRedoOps ?? false),
      worksInSource: true,
    },
    {
      kind: "dropdown",
      id: "heading",
      label: "Paragraph style",
      options: HEADING_OPTIONS,
      getValue: getHeadingValue,
      setValue: (context, value) => {
        // Unit 38J (Q-A 38.4): in a toggle title the choice sets the level of
        // the title, and "Paragraph" makes it a plain title. The command
        // returns false outside a title, so a heading or a paragraph block
        // goes the way it went before.
        const view = context.ctx.get(editorViewCtx)
        if (ownUndoStep(setToggleTitleLevel(Number(value)))(view.state, view.dispatch, view)) return
        callIn(context.ctx, wrapInHeadingCommand, Number(value))
      },
      // Unit 38A (Q-A 31.3): one square button that shows the level.
      menuButton: { label: "Text style", text: headingButtonText },
    },
    markButton({
      id: "bold",
      label: "Bold",
      glyph: "B",
      shortcut: "Mod-b",
      toggle: (ctx) => callIn(ctx, toggleStrongCommand),
      markType: (ctx) => strongSchema.type(ctx),
    }),
    markButton({
      id: "italic",
      label: "Italic",
      glyph: "I",
      shortcut: "Mod-i",
      toggle: (ctx) => callIn(ctx, toggleEmphasisCommand),
      markType: (ctx) => emphasisSchema.type(ctx),
    }),
    markButton({
      id: "strikethrough",
      label: "Strikethrough",
      glyph: "S",
      shortcut: "Mod-Alt-x",
      toggle: (ctx) => callIn(ctx, toggleStrikethroughCommand),
      markType: (ctx) => strikethroughSchema.type(ctx),
    }),
    markButton({
      id: "inline-code",
      label: "Inline code",
      glyph: "<>",
      shortcut: "Mod-e",
      toggle: (ctx) => callIn(ctx, toggleInlineCodeCommand),
      markType: (ctx) => inlineCodeSchema.type(ctx),
    }),
    markButton({
      id: "highlight",
      label: "Highlight",
      glyph: "\u2591",
      shortcut: TOGGLE_HIGHLIGHT_SHORTCUT,
      toggle: (ctx) => callIn(ctx, toggleHighlightCommand),
      markType: (ctx) => highlightSchema.type(ctx),
    }),
    // Unit 37B: the size box. It shows the size of the selection, or the
    // glyph while the text has the default size or a mix of sizes. The keys
    // that step the size up and down are in `settings/shortcut-list.ts`.
    {
      kind: "button",
      id: "size",
      label: "Text size",
      glyph: "\u25BE",
      run: (context, element) => context.sizeMenu?.toggle(element ?? null),
      isActive: (context) => context.sizeMenu?.isOpen() ?? false,
      isDisabled: (context) => context.sizeMenu === undefined,
      keepsFocus: true,
      opensMenu: true,
      valueText: (context) => {
        const size = sizeAtSelection(context.ctx.get(editorViewCtx).state).size
        return size === null ? "" : String(size)
      },
    },
    // Unit 30D: the colour menu, beside the highlight. The key applies the
    // last colour again, so the button names no key
    // (`settings/shortcut-list.ts` lists the key).
    {
      kind: "button",
      id: "color",
      label: "Text and background color",
      glyph: "A",
      run: (context, element) => context.colorMenu?.toggle(element ?? null),
      isActive: (context) => context.colorMenu?.isOpen() ?? false,
      isDisabled: (context) => context.colorMenu === undefined,
      keepsFocus: true,
      opensMenu: true,
    },
    {
      kind: "button",
      id: "link",
      label: "Link",
      glyph: "\u{1F517}",
      shortcut: TOGGLE_LINK_SHORTCUT,
      run: (context) => toggleOrInsertLink(context.ctx),
      isActive: (context) => callIn(context.ctx, isMarkSelectedCommand, linkSchema.type(context.ctx)),
    },
    nodeButton({
      id: "bullet-list",
      label: "Bullet list",
      glyph: "\u2022",
      shortcut: "Mod-Alt-8",
      run: (ctx) => callIn(ctx, wrapInBulletListCommand),
      nodeType: (ctx) => bulletListSchema.type(ctx),
    }),
    nodeButton({
      id: "ordered-list",
      label: "Ordered list",
      glyph: "1.",
      shortcut: "Mod-Alt-7",
      run: (ctx) => callIn(ctx, wrapInOrderedListCommand),
      nodeType: (ctx) => orderedListSchema.type(ctx),
    }),
    {
      kind: "button",
      id: "task-list",
      label: "Task list",
      glyph: "\u2611",
      shortcut: TOGGLE_TASK_LIST_SHORTCUT,
      run: (context) => {
        callIn(context.ctx, toggleTaskListCommand)
      },
    },
    nodeButton({
      id: "blockquote",
      label: "Blockquote",
      glyph: "\u275D",
      shortcut: "Mod-Shift-b",
      run: (ctx) => callIn(ctx, wrapInBlockquoteCommand),
      nodeType: (ctx) => blockquoteSchema.type(ctx),
    }),
    nodeButton({
      id: "code-block",
      label: "Fenced code block",
      glyph: "{ }",
      shortcut: "Mod-Alt-c",
      run: (ctx) => callIn(ctx, createCodeBlockCommand, ""),
      nodeType: (ctx) => codeBlockSchema.type(ctx),
    }),
    nodeButton({
      id: "table",
      label: "Table",
      glyph: "\u2637",
      shortcut: INSERT_TABLE_SHORTCUT,
      run: (ctx) => callIn(ctx, insertTableCommand, {}),
      nodeType: (ctx) => tableSchema.type(ctx),
    }),
    {
      kind: "button",
      id: "hr",
      label: "Horizontal rule",
      glyph: "\u2015",
      shortcut: INSERT_HR_SHORTCUT,
      run: (context) => {
        callIn(context.ctx, insertHrCommand)
      },
    },
    {
      kind: "button",
      id: "image",
      label: "Image",
      glyph: "\u{1F5BC}",
      shortcut: INSERT_IMAGE_SHORTCUT,
      run: (context) => insertImageWithForm(context.ctx),
    },
    {
      kind: "dropdown",
      id: "theme",
      label: "Document theme",
      options: THEME_NAMES.map((name) => ({ value: name, label: THEME_LABELS[name] })),
      getValue: (context) => context.themeState.get(),
      setValue: (context, value) => {
        if (isThemeName(value)) {
          context.themeState.set(value)
        }
      },
      worksInSource: true,
      // Unit 30C: while the Color theme of Page setup sets the colours on
      // this machine, this list cannot change the colours of the page, so
      // the palette leaves it out. Settings, Theme, still changes the theme
      // of the document.
      isDisabled: (context) => (context.machineColorsNote?.() ?? null) !== null,
      // Unit 38A (Q-A 31.2): not on the bar. The palette keeps the
      // "Document theme: <name>" commands.
      barless: true,
    },
    // Round 22 (Unit 22C): this item opens the picker with a live preview of
    // each theme. The palette lists it as "Choose theme". Unit 38A (Q-A
    // 31.2): the bar has no button for it. Settings, Theme, has its own
    // picker button.
    {
      kind: "button",
      id: "theme-picker",
      label: "Choose theme",
      glyph: "\u25D0",
      run: (context) => context.themePicker?.open(),
      isDisabled: (context) => context.themePicker === undefined,
      keepsFocus: true,
      worksInSource: true,
      barless: true,
    },
    // Round 22 (Unit 22C): one toggle for the numbers of the document
    // gutter, of the code blocks, and of the Markdown source (Unit 28B).
    // The palette lists it by this label.
    // No shortcut: see the line numbers note in `editor/shortcuts.ts`.
    {
      kind: "button",
      id: "line-numbers",
      label: "Toggle line numbers",
      glyph: "#",
      run: (context) => context.lineNumbers?.toggle(),
      isActive: (context) => context.lineNumbers?.isOn() ?? false,
      isDisabled: (context) => context.lineNumbers === undefined,
      worksInSource: true,
    },
  ]
}
