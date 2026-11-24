import type { MenuItemConstructorOptions } from "electron"

// Unit 26A: the application menu. Before this unit the app used the default
// menu of Electron. This menu keeps the same standard roles (Edit, View,
// Window), and adds "Settings…", which opens the Settings dialog of the
// page (`packages/editor/src/settings/settings-dialog.ts`).
// - macOS: "Settings…" sits in the app menu, below "About x-editor", with
//   Cmd+, which is the standard place and key of a macOS app.
// - Linux: "Settings…" sits in the File menu, above "Quit", with Ctrl+,.
// The Help menu of the default menu is left out: its items open the web
// site of Electron, not of x-editor.
//
// Unit 28D, D4: the File menu holds "Export as PDF…" on both systems, with
// no key, because Cmd+P (Ctrl+P) opens the palette. The item asks the page,
// which runs the same command as the palette.
// - macOS: File holds "Export as PDF…" and "Close Window". The default
//   File menu of Electron held only "Close Window".
// - Linux: File holds "Export as PDF…", "Settings…", and "Quit".
//
// Only a type import of `electron`, so `tests/app-menu.test.ts` builds the
// template under plain Node.

export const SETTINGS_MENU_ITEM_ID = "settings"
export const SETTINGS_MENU_LABEL = "Settings\u2026"
export const EXPORT_PDF_MENU_ITEM_ID = "export-pdf"
export const EXPORT_PDF_MENU_LABEL = "Export as PDF\u2026"

// Unit 35A (Q-A 16.4): "Show images" in the View menu. The page keeps the
// state. A click asks the page to flip it, and the page reports the new
// state, so the check mark follows the page.
export const SHOW_IMAGES_MENU_ITEM_ID = "show-images"
export const SHOW_IMAGES_MENU_LABEL = "Show images"

export interface AppMenuActions {
  openSettings: () => void
  exportPdf: () => void
  toggleImages?: () => void
}

export function settingsAccelerator(platform: NodeJS.Platform): string {
  return platform === "darwin" ? "Command+," : "Control+,"
}

export function buildAppMenuTemplate(platform: NodeJS.Platform, appName: string, actions: AppMenuActions): MenuItemConstructorOptions[] {
  const settingsItem: MenuItemConstructorOptions = {
    id: SETTINGS_MENU_ITEM_ID,
    label: SETTINGS_MENU_LABEL,
    accelerator: settingsAccelerator(platform),
    click: () => actions.openSettings(),
  }
  const exportPdfItem: MenuItemConstructorOptions = {
    id: EXPORT_PDF_MENU_ITEM_ID,
    label: EXPORT_PDF_MENU_LABEL,
    click: () => actions.exportPdf(),
  }
  // WHY a "View" menu that lists the roles: the `viewMenu` role of Electron
  // has no place for an item of our own. The roles are the same.
  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      {
        id: SHOW_IMAGES_MENU_ITEM_ID,
        label: SHOW_IMAGES_MENU_LABEL,
        type: "checkbox",
        checked: true,
        click: () => actions.toggleImages?.(),
      },
      { type: "separator" },
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  }
  if (platform === "darwin") {
    return [
      {
        label: appName,
        submenu: [
          { role: "about" },
          { type: "separator" },
          settingsItem,
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { label: "File", submenu: [exportPdfItem, { type: "separator" }, { role: "close" }] },
      { role: "editMenu" },
      viewMenu,
      { role: "windowMenu" },
    ]
  }
  return [
    { label: "File", submenu: [exportPdfItem, { type: "separator" }, settingsItem, { type: "separator" }, { role: "quit" }] },
    { role: "editMenu" },
    viewMenu,
    { role: "windowMenu" },
  ]
}
