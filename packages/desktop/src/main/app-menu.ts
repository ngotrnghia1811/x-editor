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
// Only a type import of `electron`, so `tests/app-menu.test.ts` builds the
// template under plain Node.

export const SETTINGS_MENU_ITEM_ID = "settings"
export const SETTINGS_MENU_LABEL = "Settings\u2026"

export function settingsAccelerator(platform: NodeJS.Platform): string {
  return platform === "darwin" ? "Command+," : "Control+,"
}

export function buildAppMenuTemplate(platform: NodeJS.Platform, appName: string, openSettings: () => void): MenuItemConstructorOptions[] {
  const settingsItem: MenuItemConstructorOptions = {
    id: SETTINGS_MENU_ITEM_ID,
    label: SETTINGS_MENU_LABEL,
    accelerator: settingsAccelerator(platform),
    click: () => openSettings(),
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
      { role: "fileMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]
  }
  return [
    { label: "File", submenu: [settingsItem, { type: "separator" }, { role: "quit" }] },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ]
}
