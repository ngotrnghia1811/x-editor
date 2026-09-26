import path from "node:path"

// Unit 23A: the x-editor icon for the window. `package.json` copies
// `build-resources/icon.png` into the app next to `dist`, so the same path
// works unpacked and inside `app.asar`. `mainDir` is the folder of the
// compiled main process (`dist/main`).
//
// WHY Linux only: a Linux window manager reads the icon of each window for
// the task bar and the window switcher. Without this icon, it shows the
// default Electron icon. macOS shows the icon of the app bundle, which
// electron-builder makes from the same PNG.
export function windowIconPath(platform: NodeJS.Platform, mainDir: string): string | null {
  if (platform !== "linux") return null
  return path.join(mainDir, "..", "..", "build-resources", "icon.png")
}
