#!/usr/bin/env node
// Unit 26A: a real browser check of the Settings dialog in the plain web
// build, with no Electron. It builds the editor, serves the build with
// `vite preview` on a loopback port, starts a test hub on a free port with
// Drive off, and drives headless Chromium through Playwright:
// 1. the gear in the sidebar header opens Settings, Escape closes it, and
//    the focus goes back to the gear,
// 2. the `Mod-,` key opens Settings,
// 3. the connection status opens Settings at "Hub connection", and the
//    hub address, Connect, and Disconnect work there,
// 4. the Theme section changes the theme of the open document, and opens
//    the theme picker above the dialog,
// 5. the palette command "About x-editor" opens Settings at About,
// 6. the Keyboard shortcuts section, the focus trap, every theme, and a
//    narrow window.
//
// Usage: node scripts/verify-settings-browser.mjs [--skip-build]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
// Unit 30A: the version that About shows, from the package of the editor,
// so a release needs no edit of this check.
const APP_VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, "packages/editor/package.json"), "utf8")).version
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port ? resolve(port) : reject(new Error("no free port"))))
    })
  })
}

function waitForOutput(child, pattern, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const onData = (chunk) => {
      buffer += chunk.toString()
      if (pattern.test(buffer)) {
        cleanup()
        resolve(buffer)
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out waiting for ${pattern}. Output so far:\n${buffer}`))
    }, timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      child.stdout.off("data", onData)
      child.stderr.off("data", onData)
    }
    child.stdout.on("data", onData)
    child.stderr.on("data", onData)
  })
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  child.kill("SIGTERM")
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 5000))])
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
}

function settled(promise) {
  return promise.then(
    () => true,
    () => false,
  )
}

// The class list or the label of the focused element, for the evidence.
function describeFocus(page) {
  return page.evaluate(() => {
    const active = document.activeElement
    if (!active || active === document.body) return "(body)"
    return `${active.tagName.toLowerCase()}.${[...active.classList].join(".")}${active.getAttribute("aria-label") ? ` "${active.getAttribute("aria-label")}"` : ""}`
  })
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const results = []
  const record = (check, passed, evidence) => {
    results.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }

  const hubPort = await freePort()
  const previewPort = await freePort()
  const hubUrl = `ws://127.0.0.1:${hubPort}`
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-settings-browser-hub-"))
  let hub
  let preview
  let browser
  try {
    hub = spawn(process.execPath, ["--import", "tsx", path.join(HUB_DIR, "src/index.ts")], {
      cwd: HUB_DIR,
      env: { ...process.env, X_EDITOR_HUB_PORT: String(hubPort), X_EDITOR_HUB_DATA_DIR: dataDir, X_EDITOR_DRIVE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(hub, /x-editor hub is running/, TIMEOUT_MS)
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], {
      cwd: EDITOR_DIR,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    console.log(`Test hub ${hubUrl} (X_EDITOR_DRIVE=0), data dir ${dataDir}. Preview http://localhost:${previewPort}/`)

    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(String(error)))
    await page.goto(`http://localhost:${previewPort}/`)
    await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })

    const isMac = await page.evaluate(() => /Mac|iP(hone|[oa]d)/.test(navigator.platform))
    const mod = isMac ? "Meta" : "Control"
    const keyText = isMac ? "Cmd+," : "Ctrl+,"
    const dialog = page.getByRole("dialog", { name: "Settings" })
    const selectedSection = () => page.locator(".x-settings-backdrop").getAttribute("data-section")

    // 1. The gear.
    const gear = page.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true })
    const gearCount = await gear.count()
    const gearTitle = (await gear.getAttribute("title")) ?? ""
    await gear.click()
    const openedByGear = await settled(dialog.waitFor({ state: "visible", timeout: 5000 }))
    const navLabels = await page.locator(".x-settings-nav-item").allTextContents()
    await page.keyboard.press("Escape")
    const closedByEscape = await dialog.isHidden()
    const focusAfterGear = await describeFocus(page)
    record(
      "The gear in the sidebar header opens Settings, Escape closes it, and the focus goes back to the gear",
      gearCount === 1 && gearTitle === `Settings (${keyText})` && openedByGear && closedByEscape && focusAfterGear.includes("x-sidebar-settings-button"),
      `gear buttons=${gearCount}, tooltip="${gearTitle}", opened=${openedByGear}, sections=${JSON.stringify(navLabels)}, hidden after Escape=${closedByEscape}, focus after="${focusAfterGear}"`,
    )

    // The gear takes room in the header. At the default sidebar width,
    // "New document" stays on one line, with no cut text.
    const newButton = await page.locator(".x-sidebar-new-button").evaluate((button) => ({
      height: Math.round(button.getBoundingClientRect().height),
      cut: button.scrollWidth > button.clientWidth,
      wrapped: button.scrollHeight > button.clientHeight + 1 || getComputedStyle(button).whiteSpace !== "nowrap",
      sidebar: Math.round(document.querySelector("#sidebar-root")?.getBoundingClientRect().width ?? 0),
    }))
    record("At the default sidebar width, the header shows New document on one line next to Trash and the gear", !newButton.cut && !newButton.wrapped && newButton.height <= 32, JSON.stringify(newButton))

    // 2. The key, from the document text.
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.press(`${mod}+Comma`)
    const openedByKey = await settled(dialog.waitFor({ state: "visible", timeout: 5000 }))
    const focusInDialog = await page.evaluate(() => document.querySelector(".x-settings")?.contains(document.activeElement) ?? false)
    await page.keyboard.press("Escape")
    const focusAfterKey = await describeFocus(page)
    record(
      `${keyText} opens Settings with the focus inside, and Escape puts the focus back into the document`,
      openedByKey && focusInDialog && (await dialog.isHidden()) && focusAfterKey.includes("ProseMirror"),
      `opened=${openedByKey}, focus inside the dialog=${focusInDialog}, focus after Escape="${focusAfterKey}"`,
    )

    // 3. The connection status, Connect, and Disconnect.
    const inToolbar = await page.locator(".x-toolbar :is(.x-connection-input, .x-connection-button, .x-hub-toggle, .x-connection-toggle)").count()
    const inStatusRow = await page.locator(".x-word-count-bar .x-connection-toggle").count()
    const statusText = ((await page.locator(".x-connection-toggle").textContent()) ?? "").trim()
    await page.locator(".x-connection-toggle").click()
    const atHub = await selectedSection()
    await page.getByRole("textbox", { name: "Hub address" }).fill(hubUrl)
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const synced = await settled(
      page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS }),
    )
    const settingsState = (await page.locator(".x-connection-settings-state").textContent()) ?? ""
    record(
      "The connection status opens Settings at Hub connection, and Connect reaches the test hub; the toolbar holds no connection control",
      inToolbar === 0 && inStatusRow === 1 && atHub === "hub" && synced && settingsState === "Synced",
      `connection controls in the toolbar=${inToolbar}, status in the status row=${inStatusRow}, status text="${statusText}", section="${atHub}", synced=${synced}, state in Settings="${settingsState}"`,
    )

    await page.getByRole("button", { name: "Disconnect", exact: true }).click()
    const offline = await settled(
      page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Offline", null, { timeout: TIMEOUT_MS }),
    )
    await page.getByRole("button", { name: "Connect", exact: true }).click()
    const syncedAgain = await settled(
      page.waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", null, { timeout: TIMEOUT_MS }),
    )
    record("Disconnect and Connect in Settings change the connection state", offline && syncedAgain, `Offline after Disconnect=${offline}, Synced after Connect=${syncedAgain}`)

    // 4. Theme.
    await page.locator(".x-settings-nav-item", { hasText: "Theme" }).click()
    await page.getByRole("combobox", { name: "Theme of this document" }).selectOption("nord")
    const pageTheme = await page.evaluate(() => document.documentElement.getAttribute("data-x-theme"))
    const toolbarTheme = await page.locator(".x-toolbar select[aria-label='Document theme']").inputValue()
    await page.getByRole("button", { name: "Choose theme\u2026", exact: true }).click()
    const pickerShown = await settled(page.getByRole("dialog", { name: "Choose theme" }).waitFor({ state: "visible", timeout: 5000 }))
    const pickerOnTop = await page.evaluate(() => {
      const picker = document.querySelector(".x-theme-picker")
      if (!picker) return false
      const box = picker.getBoundingClientRect()
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + 10)
      return picker.contains(top)
    })
    await page.keyboard.press("Escape")
    const settingsStillOpen = await dialog.isVisible()
    const focusAfterPicker = await describeFocus(page)
    await page.getByRole("combobox", { name: "Theme of this document" }).selectOption("default")
    record(
      "The Theme section sets the synced theme of the open document, and opens the theme picker above Settings",
      pageTheme === "nord" && toolbarTheme === "nord" && pickerShown && pickerOnTop && settingsStillOpen && focusAfterPicker.includes("x-settings-theme-picker"),
      `page theme="${pageTheme}", toolbar theme="${toolbarTheme}", picker shown=${pickerShown}, picker on top=${pickerOnTop}, Settings open after the picker closed=${settingsStillOpen}, focus after="${focusAfterPicker}"`,
    )

    // 5. Offline copy and Keyboard shortcuts.
    await page.locator(".x-settings-nav-item", { hasText: "Offline copy" }).click()
    const offlineText = ((await page.locator(".x-settings-offline-summary").textContent()) ?? "").trim()
    const sidebarLine = ((await page.locator(".x-sidebar-offline").textContent()) ?? "").trim()
    record("The Offline copy section shows the same count as the sidebar line", offlineText.length > 0 && (sidebarLine === "" || offlineText === sidebarLine), `section="${offlineText}", sidebar line="${sidebarLine}"`)

    await page.locator(".x-settings-nav-item", { hasText: "Keyboard shortcuts" }).click()
    const shortcutRows = await page.locator(".x-settings-shortcuts tbody tr").evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent)))
    const settingsRow = shortcutRows.find((row) => row[0] === "Open settings")
    const boldRow = shortcutRows.find((row) => row[0] === "Bold")
    record(
      "The Keyboard shortcuts section lists the bindings, with the keys of this machine",
      shortcutRows.length >= 20 && settingsRow?.[1] === keyText && boldRow?.[1] === (isMac ? "Cmd+B" : "Ctrl+B"),
      `rows=${shortcutRows.length}, Open settings=${JSON.stringify(settingsRow)}, Bold=${JSON.stringify(boldRow)}`,
    )

    // The focus trap: Tab many times, and Shift+Tab from the first control.
    let leftDialog = false
    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press("Tab")
      if (!(await page.evaluate(() => document.querySelector(".x-settings")?.contains(document.activeElement) ?? false))) leftDialog = true
    }
    await page.locator(".x-settings-close").focus()
    await page.keyboard.press("Shift+Tab")
    const wrapped = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".x-settings button, .x-settings input, .x-settings select, .x-settings a[href]")].filter((element) => element.getClientRects().length > 0 && !element.disabled)
      return document.activeElement === items[items.length - 1]
    })
    record("Tab and Shift+Tab stay inside the dialog", !leftDialog && wrapped, `focus left the dialog=${leftDialog}, Shift+Tab on the first control went to the last=${wrapped}`)
    await page.keyboard.press("Escape")

    // 6. About from the palette.
    await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
    await page.keyboard.press(`${mod}+Shift+P`)
    await page.locator(".x-palette-input").fill("About x-editor")
    await page.keyboard.press("Enter")
    const aboutShown = await settled(dialog.waitFor({ state: "visible", timeout: 5000 }))
    const aboutSection = await selectedSection()
    const aboutLines = await page.locator(".x-settings-about p").allTextContents()
    record(
      "The palette command About x-editor opens Settings at About, with the version and the hub state",
      aboutShown && aboutSection === "about" && aboutLines[0] === `x-editor ${APP_VERSION}` && aboutLines[1] === `Hub: ${hubUrl}, synced`,
      `shown=${aboutShown}, section="${aboutSection}", lines=${JSON.stringify(aboutLines)}`,
    )
    await page.keyboard.press("Escape")

    // 7. Every theme: the dialog takes the chrome colours of the theme.
    const themes = await page.locator(".x-toolbar select[aria-label='Document theme'] option").evaluateAll((options) => options.map((option) => option.value))
    const unreadable = []
    for (const theme of themes) {
      await page.evaluate((name) => document.documentElement.setAttribute("data-x-theme", name), theme)
      await gear.click()
      const colours = await page.evaluate(() => {
        const box = document.querySelector(".x-settings")
        const style = box ? getComputedStyle(box) : null
        const root = getComputedStyle(document.documentElement)
        return {
          background: style?.backgroundColor,
          color: style?.color,
          surface: root.getPropertyValue("--x-surface-color").trim(),
        }
      })
      if (!colours.background || colours.background === colours.color || colours.background === "rgba(0, 0, 0, 0)") unreadable.push({ theme, ...colours })
      await page.keyboard.press("Escape")
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-x-theme", "default"))
    record("Settings has a solid background and a different text colour in every theme", themes.length >= 8 && unreadable.length === 0, `themes=${themes.length}, unreadable=${JSON.stringify(unreadable)}`)

    // 8. A narrow window: the section list goes above the section.
    await page.setViewportSize({ width: 480, height: 760 })
    await page.keyboard.press(`${mod}+Comma`)
    await dialog.waitFor({ state: "visible", timeout: 5000 })
    const narrow = await page.evaluate(() => {
      const box = document.querySelector(".x-settings")?.getBoundingClientRect()
      const body = document.querySelector(".x-settings-body")
      return {
        width: box?.width ?? 0,
        fits: box ? box.left >= 0 && box.right <= window.innerWidth : false,
        direction: body ? getComputedStyle(body).flexDirection : "",
        overflow: body ? body.scrollWidth > body.clientWidth + 1 : true,
      }
    })
    await page.keyboard.press("Escape")
    await page.setViewportSize({ width: 1280, height: 860 })
    record("In a 480 pixel window the dialog fits, and the section list goes above the section", narrow.fits && narrow.direction === "column" && !narrow.overflow, JSON.stringify(narrow))

    record("No console error in the page", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors))
  } finally {
    await browser?.close().catch(() => {})
    await stop(preview)
    await stop(hub)
    await rm(dataDir, { recursive: true, force: true })
  }
  const passed = results.filter((entry) => entry.passed).length
  const failed = results.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
}

main().catch((error) => {
  console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  console.log("RESULT: 0 passed, 1 failed")
  process.exitCode = 1
})
