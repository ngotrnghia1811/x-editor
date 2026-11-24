import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it, vi } from "vitest"
import {
  buildAppMenuTemplate,
  EXPORT_PDF_MENU_ITEM_ID,
  EXPORT_PDF_MENU_LABEL,
  SETTINGS_MENU_ITEM_ID,
  SETTINGS_MENU_LABEL,
  settingsAccelerator,
  SHOW_IMAGES_MENU_ITEM_ID,
  SHOW_IMAGES_MENU_LABEL,
} from "../src/main/app-menu"

function submenuOf(item: MenuItemConstructorOptions | undefined): MenuItemConstructorOptions[] {
  const submenu = item?.submenu
  return Array.isArray(submenu) ? submenu : []
}

const noActions = { openSettings: () => {}, exportPdf: () => {} }

function findSettings(template: MenuItemConstructorOptions[]): { menu: string; item: MenuItemConstructorOptions } | null {
  for (const top of template) {
    const item = submenuOf(top).find((entry) => entry.id === SETTINGS_MENU_ITEM_ID)
    if (item) return { menu: String(top.label ?? top.role), item }
  }
  return null
}

describe("buildAppMenuTemplate (unit 26A)", () => {
  it("puts Settings… in the app menu on macOS, below About, with Command+,", () => {
    const openSettings = vi.fn()
    const template = buildAppMenuTemplate("darwin", "x-editor", { openSettings, exportPdf: () => {} })
    const found = findSettings(template)
    expect(found?.menu).toBe("x-editor")
    expect(found?.item.label).toBe(SETTINGS_MENU_LABEL)
    expect(found?.item.accelerator).toBe("Command+,")
    const appMenu = submenuOf(template[0])
    expect(appMenu[0]?.role).toBe("about")
    expect(appMenu.findIndex((entry) => entry.id === SETTINGS_MENU_ITEM_ID)).toBeGreaterThan(0)
    expect(appMenu[appMenu.length - 1]?.role).toBe("quit")
  })

  it("puts Settings… in the File menu on Linux, above Quit, with Control+,", () => {
    const template = buildAppMenuTemplate("linux", "x-editor", noActions)
    const found = findSettings(template)
    expect(found?.menu).toBe("File")
    expect(found?.item.accelerator).toBe("Control+,")
    expect(submenuOf(template[0]).map((entry) => entry.id ?? entry.role ?? entry.type)).toEqual([EXPORT_PDF_MENU_ITEM_ID, "separator", SETTINGS_MENU_ITEM_ID, "separator", "quit"])
  })

  it("keeps the Edit and Window menus of the default menu, and a View menu with the same roles, on both systems", () => {
    for (const platform of ["darwin", "linux"] as const) {
      const template = buildAppMenuTemplate(platform, "x-editor", noActions)
      expect(template.map((item) => item.role)).toEqual(expect.arrayContaining(["editMenu", "windowMenu"]))
      const view = template.find((item) => item.label === "View")
      const roles = submenuOf(view).map((item) => item.role)
      expect(roles).toEqual(expect.arrayContaining(["reload", "toggleDevTools", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen"]))
    }
  })

  // Unit 35A (Q-A 16.4): "Show images" sits at the top of the View menu, on.
  it("puts a checked Show images item at the top of the View menu and calls toggleImages on a click", () => {
    for (const platform of ["darwin", "linux"] as const) {
      const toggleImages = vi.fn()
      const template = buildAppMenuTemplate(platform, "x-editor", { ...noActions, toggleImages })
      const item = submenuOf(template.find((entry) => entry.label === "View"))[0]
      expect(item?.id).toBe(SHOW_IMAGES_MENU_ITEM_ID)
      expect(item?.label).toBe(SHOW_IMAGES_MENU_LABEL)
      expect(item?.type).toBe("checkbox")
      expect(item?.checked).toBe(true)
      ;(item?.click as unknown as (() => void) | undefined)?.()
      expect(toggleImages).toHaveBeenCalledTimes(1)
    }
  })

  it("calls openSettings once per click of the item", () => {
    const openSettings = vi.fn()
    const found = findSettings(buildAppMenuTemplate("darwin", "x-editor", { openSettings, exportPdf: () => {} }))
    const click = found?.item.click as unknown as (() => void) | undefined
    click?.()
    expect(openSettings).toHaveBeenCalledTimes(1)
  })

  it("names the same key as the editor shortcut Mod-, on each system", () => {
    expect(settingsAccelerator("darwin")).toBe("Command+,")
    expect(settingsAccelerator("linux")).toBe("Control+,")
  })

  it("puts Export as PDF… first in the File menu on both systems, with no key, and calls exportPdf once per click (unit 28D)", () => {
    for (const platform of ["darwin", "linux"] as const) {
      const exportPdf = vi.fn()
      const template = buildAppMenuTemplate(platform, "x-editor", { openSettings: () => {}, exportPdf })
      const file = template.find((item) => item.label === "File")
      const first = submenuOf(file)[0]
      expect(first?.id).toBe(EXPORT_PDF_MENU_ITEM_ID)
      expect(first?.label).toBe(EXPORT_PDF_MENU_LABEL)
      expect(first?.accelerator).toBeUndefined()
      ;(first?.click as unknown as () => void)()
      expect(exportPdf).toHaveBeenCalledTimes(1)
    }
    const macFile = buildAppMenuTemplate("darwin", "x-editor", noActions).find((item) => item.label === "File")
    expect(submenuOf(macFile).map((entry) => entry.id ?? entry.role ?? entry.type)).toEqual([EXPORT_PDF_MENU_ITEM_ID, "separator", "close"])
  })
})
