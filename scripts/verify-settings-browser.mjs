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
//    narrow window,
// 7. Unit 32C: the search box at the top of Settings, in Chromium and in the
//    WebKit iPad Pro 11 profile (the filter of every section, the rules of
//    the match, Escape, Cmd+F, the line with no result, the rows that other
//    code hides, the Page setup slider while a query is active, the focus
//    order, and a screenshot with a query),
// 8. Unit 33A: the Keyboard shortcuts row "Enter in a toggle title: go into
//    the toggle", and the search that finds it by the words toggle and
//    enter, in Chromium and in the WebKit iPad Pro 11 profile.
//
// Usage: node scripts/verify-settings-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"
import { listDocumentThemes } from "./lib/toolbar-controls.mjs"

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


// ---------------------------------------------------------------------------
// Unit 32C: the search box of Settings.
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Runs in the page: what the user sees in the open Settings window.
function searchFacts() {
  const vis = (element) => element.getClientRects().length > 0
  const panels = [...document.querySelectorAll(".x-settings-panel")]
  const rowSelector = ".x-settings-row, .x-page-setup-row, .x-connection-row, .x-settings-shortcuts tbody tr"
  const rows = panels.flatMap((panel) => [...panel.querySelectorAll(rowSelector)]).filter(vis)
  const empty = document.querySelector(".x-settings-search-empty")
  const backdrop = document.querySelector(".x-settings-backdrop")
  return {
    box: document.querySelector(".x-settings-search-input")?.value ?? null,
    sections: panels.filter((panel) => !panel.hidden && vis(panel)).map((panel) => panel.dataset.section),
    nav: [...document.querySelectorAll(".x-settings-nav-item")].filter(vis).map((button) => button.dataset.section),
    rows: rows.length,
    rowTexts: rows.map((row) => row.textContent.replace(/\s+/g, " ").trim()),
    fields: [...document.querySelectorAll(".x-page-setup-row[data-field]")].filter(vis).map((row) => row.dataset.field),
    headings: [...document.querySelectorAll(".x-page-setup-heading")].filter(vis).map((heading) => heading.textContent),
    selects: [...document.querySelectorAll(".x-settings-panel select")].filter(vis).map((select) => select.id).filter((id) => id !== ""),
    fullWidth: [...document.querySelectorAll(".x-page-setup-full-width")].some(vis),
    hint: [...document.querySelectorAll(".x-page-setup-hint")].filter(vis).length,
    empty: empty && !empty.hidden ? empty.textContent : null,
    mode: backdrop?.dataset.search ?? null,
    countSections: backdrop?.dataset.searchSections ?? null,
    countItems: backdrop?.dataset.searchItems ?? null,
  }
}

// Runs in the page: one line for each element of the sections, with the
// parts that other code sets: the `hidden` attribute, the inline style, and
// the class without the class of the search. WHY no display for a select:
// WebKit reports "block" for a select that was never laid out and
// "inline-block" for one that was, with no change of any rule.
function ownerSnapshot() {
  const lines = []
  for (const element of document.querySelectorAll(".x-settings-panels .x-settings-panel *")) {
    const classes = [...element.classList].filter((name) => name !== "x-settings-search-hidden").join(" ")
    lines.push(`${element.tagName}.${classes}|hidden=${element.hasAttribute("hidden")}|style=${element.getAttribute("style") ?? ""}|display=${element.tagName === "SELECT" ? "(select)" : getComputedStyle(element).display}`)
  }
  return lines
}

async function searchBox(page) {
  return page.getByRole("searchbox", { name: "Search settings" })
}

async function openSettings(page, env) {
  if (!(await page.locator(".x-settings-backdrop").isVisible())) {
    if (env.touch) await page.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true }).tap()
    else await page.locator(".x-sidebar-header").getByRole("button", { name: "Settings", exact: true }).click()
    await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 5000 })
  }
}

async function typeQuery(page, text) {
  const box = await searchBox(page)
  await box.fill(text)
  await sleep(120)
  return page.evaluate(searchFacts)
}

async function searchChecks(page, env) {
  const { record, label, mod, isMac, outDir, full } = env
  const keyWord = isMac ? "cmd" : "ctrl"
  const dialog = page.getByRole("dialog", { name: "Settings" })
  await openSettings(page, env)
  // A build with no search box (before unit 32C) fails here with one row, and the other rows skip.
  if ((await page.locator(".x-settings-search-input").count()) === 0) {
    record(`${label}Search: Settings has a search box at the top`, false, "no search box in this build")
    await page.keyboard.press("Escape")
    return false
  }
  const box = await searchBox(page)

  // 1. Where the box is, its type, its label, and the Tab order.
  const place = await page.evaluate(() => {
    const input = document.querySelector(".x-settings-search-input")
    const nav = document.querySelector(".x-settings-nav")
    const header = document.querySelector(".x-settings-header")
    const rect = (element) => element.getBoundingClientRect()
    return {
      type: input?.type,
      label: input?.getAttribute("aria-label"),
      belowHeader: rect(input).top >= rect(header).bottom - 0.5,
      aboveBody: rect(input).bottom <= rect(nav).top + 0.5,
      inDialog: document.querySelector(".x-settings")?.contains(input) ?? false,
      fontSize: Number.parseFloat(getComputedStyle(input).fontSize),
      wide: rect(input).width / rect(document.querySelector(".x-settings")).width,
    }
  })
  await page.locator(".x-settings-close").focus()
  await page.keyboard.press("Tab")
  const tabbedToBox = await page.evaluate(() => document.activeElement?.classList.contains("x-settings-search-input") ?? false)
  const ring = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".x-settings-search-input"))
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
  })
  record(
    `${label}Search: the box is at the top of Settings, below the title and above the list of sections, with type search, the label "Search settings", a text size of 16 px or more, the next Tab stop after Close, and a focus ring`,
    place.type === "search" && place.label === "Search settings" && place.belowHeader && place.aboveBody && place.inDialog && place.fontSize >= 16 && place.wide > 0.8 && tabbedToBox && ring.style !== "none" && ring.width >= 2,
    `${JSON.stringify(place)}, Tab from Close reaches the box=${tabbedToBox}, ring=${JSON.stringify(ring)}`,
  )

  // 2. The filter shows only the sections and the rows that match.
  const start = await page.evaluate(searchFacts)
  const font = await typeQuery(page, "font size")
  await page.screenshot({ path: path.join(outDir, `${env.shot}-query-font-size.png`) })
  const reorder = await typeQuery(page, "SIZE font")
  const accent = await typeQuery(page, "fönt sïze")
  const same = (a, b) => JSON.stringify([a.sections, a.fields, a.rows]) === JSON.stringify([b.sections, b.fields, b.rows])
  record(
    `${label}Search: "font size" keeps the sections and rows that have both words, hides the others, and "SIZE font" and "fönt sïze" give the same list (any order, any case, no accents)`,
    start.sections.length === 1 &&
      font.mode === "on" &&
      JSON.stringify(font.sections) === '["page-setup"]' &&
      font.fields.includes("fontSize") &&
      !font.fields.includes("pageWidth") &&
      !font.fields.includes("markerGap") &&
      font.rows >= 1 &&
      font.rows < 14 &&
      font.nav.join() === "page-setup" &&
      same(font, reorder) &&
      same(font, accent),
    `start sections=${JSON.stringify(start.sections)}, "font size" sections=${JSON.stringify(font.sections)}, fields=${JSON.stringify(font.fields)}, visible rows=${font.rows}, list of sections=${JSON.stringify(font.nav)}, counters ${font.countSections}/${font.countItems}, reordered same=${same(font, reorder)}, accents same=${same(font, accent)}`,
  )

  // 3. A match shows its hint and its label.
  const fullWidth = await typeQuery(page, "full width")
  const hintShown = await page.evaluate(() => {
    const hint = document.querySelector("#x-page-setup-pageWidth-hint")
    return hint ? hint.getClientRects().length > 0 : false
  })
  record(
    `${label}Search: "full width" shows the Page width row with its Full width box and its hint, and no other Page setup row`,
    JSON.stringify(fullWidth.fields) === '["pageWidth"]' && fullWidth.fullWidth && hintShown && JSON.stringify(fullWidth.sections) === '["page-setup"]',
    `fields=${JSON.stringify(fullWidth.fields)}, Full width box shown=${fullWidth.fullWidth}, hint shown=${hintShown}, sections=${JSON.stringify(fullWidth.sections)}`,
  )

  // 4. A heading or a title shows the whole block or the whole section.
  const guides = await typeQuery(page, "indent guides")
  const colors = await typeQuery(page, "fonts and colors")
  const optionLabel = await typeQuery(page, "liberation mono")
  const guideRows = ["x-indent-guide-mode", "x-indent-guide-step", "x-indent-guide-color", "x-indent-guide-opacity", "x-indent-guide-max", "x-indent-guide-width", "x-indent-guide-style"]
  record(
    `${label}Search: "indent guides" shows the heading and all the rows of that block, "fonts and colors" shows its three lists, and "liberation mono" (an option of the Code font list) finds only the Code font row under its heading`,
    JSON.stringify(guides.headings) === '["Indent guides"]' &&
      guideRows.filter((id) => id !== "x-indent-guide-opacity").every((id) => guides.selects.includes(id)) &&
      guides.fields.length === 0 &&
      JSON.stringify(colors.headings) === '["Fonts and colors"]' &&
      ["x-theme-choice-colors", "x-theme-choice-textFont", "x-theme-choice-codeFont"].every((id) => colors.selects.includes(id)) &&
      !colors.selects.includes("x-indent-guide-mode") &&
      JSON.stringify(optionLabel.selects) === '["x-theme-choice-codeFont"]' &&
      JSON.stringify(optionLabel.headings) === '["Fonts and colors"]',
    `"indent guides" headings=${JSON.stringify(guides.headings)} selects=${JSON.stringify(guides.selects)} fields=${JSON.stringify(guides.fields)}, "fonts and colors" headings=${JSON.stringify(colors.headings)} selects=${JSON.stringify(colors.selects)}, "liberation mono" selects=${JSON.stringify(optionLabel.selects)} headings=${JSON.stringify(optionLabel.headings)}`,
  )

  // 5. The shortcut list: the name and the keys.
  await typeQuery(page, "")
  const total = (await page.evaluate(searchFacts)).rows
  const keyboard = await typeQuery(page, "keyboard")
  const keys = await typeQuery(page, `${keyWord}+enter`)
  const bold = await typeQuery(page, "BOLD")
  const anyOrder = await typeQuery(page, `enter ${keyWord} toggle`)
  const shortcutTotal = await page.evaluate(() => document.querySelectorAll(".x-settings-shortcuts tbody tr").length)
  record(
    `${label}Search: "keyboard" shows every shortcut, "${keyWord}+enter" finds the rows by their keys, "BOLD" finds one row, and the words "enter ${keyWord} toggle" find a row in any order`,
    JSON.stringify(keyboard.sections) === '["shortcuts"]' &&
      keyboard.rows === shortcutTotal &&
      shortcutTotal >= 20 &&
      keys.rows >= 1 &&
      keys.rowTexts.every((text) => text.toLowerCase().includes(`${keyWord}+enter`)) &&
      bold.rows === 1 &&
      /Bold/.test(bold.rowTexts[0] ?? "") &&
      anyOrder.rows >= 1 &&
      anyOrder.rowTexts.every((text) => /toggle/i.test(text) && /enter/i.test(text)),
    `rows with no query=${total}, shortcut rows=${shortcutTotal}, "keyboard" rows=${keyboard.rows}, "${keyWord}+enter" rows=${JSON.stringify(keys.rowTexts)}, "BOLD" rows=${JSON.stringify(bold.rowTexts)}, "enter ${keyWord} toggle" rows=${JSON.stringify(anyOrder.rowTexts)}`,
  )

  // 5b. Unit 33A (user choice "Settings row for Enter"): the row for Enter
  // in a toggle title is in the list, and the words toggle and enter find
  // it in any order, on this machine and on the iPad profile.
  // The text of a row is its two cells with no space between them.
  const toggleRowText = "Enter in a toggle title: go into the toggleEnter"
  const toggleEnter = await typeQuery(page, "toggle enter")
  const enterToggle = await typeQuery(page, "ENTER Toggle")
  const toggleTitle = await typeQuery(page, "toggle title")
  const goInto = await typeQuery(page, "go into")
  record(
    `${label}Search: "toggle enter" and "ENTER Toggle" find the row "Enter in a toggle title: go into the toggle" with the key Enter, in the Keyboard shortcuts section only, "toggle title" finds that row alone, and "go into" finds it too`,
    JSON.stringify(toggleEnter.sections) === '["shortcuts"]' &&
      toggleEnter.rowTexts.includes(toggleRowText) &&
      JSON.stringify(enterToggle.sections) === '["shortcuts"]' &&
      enterToggle.rowTexts.includes(toggleRowText) &&
      JSON.stringify(toggleEnter.rowTexts) === JSON.stringify(enterToggle.rowTexts) &&
      JSON.stringify(toggleTitle.rowTexts) === JSON.stringify([toggleRowText]) &&
      goInto.rowTexts.includes(toggleRowText),
    `"toggle enter" sections=${JSON.stringify(toggleEnter.sections)} rows=${JSON.stringify(toggleEnter.rowTexts)}, "ENTER Toggle" rows=${JSON.stringify(enterToggle.rowTexts)}, "toggle title" sections=${JSON.stringify(toggleTitle.sections)} rows=${JSON.stringify(toggleTitle.rowTexts)}, "go into" rows=${JSON.stringify(goInto.rowTexts)}`,
  )

  // 6. No result.
  const none = await typeQuery(page, "zzzz")
  record(
    `${label}Search: a query with no match shows the line No setting matches "zzzz" and no section, no row, and no entry in the list of sections`,
    none.empty === 'No setting matches "zzzz".' && none.sections.length === 0 && none.rows === 0 && none.nav.length === 0 && none.countSections === "0",
    `line="${none.empty}", sections=${JSON.stringify(none.sections)}, rows=${none.rows}, list=${JSON.stringify(none.nav)}`,
  )

  // 7. Escape clears the box first, and closes the dialog when the box is empty.
  await box.focus()
  await page.keyboard.press("Escape")
  const afterFirst = { facts: await page.evaluate(searchFacts), open: await dialog.isVisible(), focusInBox: await page.evaluate(() => document.activeElement?.classList.contains("x-settings-search-input") ?? false) }
  await page.keyboard.press("Escape")
  const closedAfterSecond = await dialog.isHidden()
  record(
    `${label}Search: with text in the box, Escape clears the box and keeps Settings open with the one section of before, and a second Escape closes Settings`,
    afterFirst.facts.box === "" && afterFirst.open && afterFirst.facts.mode === "off" && afterFirst.facts.sections.length === 1 && afterFirst.focusInBox && closedAfterSecond && afterFirst.facts.empty === null,
    `after the first Escape: box="${afterFirst.facts.box}", open=${afterFirst.open}, mode=${afterFirst.facts.mode}, sections=${JSON.stringify(afterFirst.facts.sections)}, focus in the box=${afterFirst.focusInBox}, closed after the second=${closedAfterSecond}`,
  )

  // 8. Cmd+F or Ctrl+F puts the caret in the box. The find of the editor stays closed.
  await openSettings(page, env)
  const findKey = `${mod}+f`
  const findResults = []
  await page.locator(".x-settings-close").focus()
  await page.keyboard.press(findKey)
  findResults.push(await page.evaluate(() => ({ inBox: document.activeElement?.classList.contains("x-settings-search-input") ?? false, find: !(document.querySelector(".x-find-replace")?.hidden ?? true) })))
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press(findKey)
  findResults.push(await page.evaluate(() => ({ inBox: document.activeElement?.classList.contains("x-settings-search-input") ?? false, find: !(document.querySelector(".x-find-replace")?.hidden ?? true) })))
  await page.locator(".x-settings-nav-item", { hasText: "Page setup" }).click()
  await page.locator(".x-page-setup-row[data-field='fontSize'] input[type='range']").focus()
  await page.keyboard.press(findKey)
  findResults.push(await page.evaluate(() => ({ inBox: document.activeElement?.classList.contains("x-settings-search-input") ?? false, find: !(document.querySelector(".x-find-replace")?.hidden ?? true) })))
  await page.keyboard.press("Escape")
  const closedAfterFind = await dialog.isHidden()
  const findAfterClose = await page.evaluate(() => !(document.querySelector(".x-find-replace")?.hidden ?? true))
  record(
    `${label}Search: ${isMac ? "Cmd" : "Ctrl"}+F with Settings open puts the caret in the box from the Close button, from no focus, and from a slider, and the find panel of the editor stays closed`,
    findResults.every((entry) => entry.inBox && !entry.find) && closedAfterFind && !findAfterClose,
    `${JSON.stringify(findResults)}, Escape closed Settings=${closedAfterFind}, find panel open after=${findAfterClose}`,
  )

  // 9. Clearing gives back every row as it was, and the search does not clash
  //    with a row that other code hides.
  await openSettings(page, env)
  await page.locator(".x-settings-nav-item", { hasText: "Page setup" }).click()
  const before = await page.evaluate(ownerSnapshot)
  // Other code hides one row with `hidden` and one with the inline style, the way the Spelling row and the hub warning do.
  await page.evaluate(() => {
    const gap = document.querySelector(".x-page-setup-row[data-field='markerGap']")
    const letter = document.querySelector(".x-page-setup-row[data-field='letterSpacing']")
    gap.hidden = true
    gap.style.display = "none"
    letter.style.display = "none"
  })
  const beforeHidden = await page.evaluate(ownerSnapshot)
  const spacing = await typeQuery(page, "spacing")
  const hiddenStay = !spacing.fields.includes("markerGap") && !spacing.fields.includes("letterSpacing") && spacing.fields.includes("lineSpacing")
  await typeQuery(page, "marker gap")
  const markerOnly = await page.evaluate(searchFacts)
  await typeQuery(page, "")
  const afterHidden = await page.evaluate(ownerSnapshot)
  const clash = await (async () => {
    await typeQuery(page, "font size")
    const hidByQuery = await page.evaluate(() => {
      const row = document.querySelector(".x-page-setup-row[data-field='pageWidth']")
      return { hiddenAttr: row.hidden, shown: row.getClientRects().length > 0 }
    })
    // Other code shows the row that the search hides: it must stay hidden.
    const stillHidden = await page.evaluate(() => {
      const row = document.querySelector(".x-page-setup-row[data-field='pageWidth']")
      row.hidden = false
      row.style.display = ""
      return row.getClientRects().length === 0
    })
    // Other code hides it while the search hides it, and the search clears.
    await page.evaluate(() => {
      document.querySelector(".x-page-setup-row[data-field='pageWidth']").hidden = true
      document.querySelector(".x-page-setup-row[data-field='pageWidth']").style.display = "none"
    })
    await typeQuery(page, "")
    const ownerKeeps = await page.evaluate(() => {
      const row = document.querySelector(".x-page-setup-row[data-field='pageWidth']")
      return { hiddenAttr: row.hidden, shown: row.getClientRects().length > 0, searchClass: row.classList.contains("x-settings-search-hidden") }
    })
    await page.evaluate(() => {
      const row = document.querySelector(".x-page-setup-row[data-field='pageWidth']")
      row.removeAttribute("hidden")
      row.removeAttribute("style")
    })
    const shownAgain = await page.evaluate(() => document.querySelector(".x-page-setup-row[data-field='pageWidth']").getClientRects().length > 0)
    return { hidByQuery, stillHidden, ownerKeeps, shownAgain }
  })()
  await page.evaluate(() => {
    for (const field of ["markerGap", "letterSpacing"]) {
      const row = document.querySelector(`.x-page-setup-row[data-field='${field}']`)
      row.removeAttribute("hidden")
      row.removeAttribute("style")
    }
  })
  const restored = await page.evaluate(ownerSnapshot)
  record(
    `${label}Search: a row that other code hides stays hidden under every query, clearing the box gives back every row exactly as before (hidden attribute, inline style, class, display), and the hide of the search and the hide of other code do not clash`,
    before.length > 50 &&
      hiddenStay &&
      !markerOnly.fields.includes("markerGap") &&
      JSON.stringify(beforeHidden) === JSON.stringify(afterHidden) &&
      JSON.stringify(before) === JSON.stringify(restored) &&
      clash.hidByQuery.hiddenAttr === false &&
      !clash.hidByQuery.shown &&
      clash.stillHidden &&
      clash.ownerKeeps.hiddenAttr === true &&
      !clash.ownerKeeps.shown &&
      !clash.ownerKeeps.searchClass &&
      clash.shownAgain,
    `elements=${before.length}, "spacing" fields=${JSON.stringify(spacing.fields)}, "marker gap" fields=${JSON.stringify(markerOnly.fields)}, same after clear=${JSON.stringify(beforeHidden) === JSON.stringify(afterHidden)}, same after the restore=${JSON.stringify(before) === JSON.stringify(restored)}${JSON.stringify(before) === JSON.stringify(restored) ? "" : ` differing lines=${JSON.stringify(before.flatMap((line, index) => (line === restored[index] ? [] : [[line, restored[index]]])).slice(0, 4))}`}, clash=${JSON.stringify(clash)}`,
  )

  // 10. Unit 38A: the toolbar has no theme list and no Page setup note, with a
  // machine Color theme or without. The search never touches the toolbar.
  const toolbarState = () =>
    page.evaluate(() => {
      const bar = document.querySelector(".x-toolbar")
      const leftOver = document.querySelectorAll(".x-toolbar-select, .x-toolbar-note, .x-toolbar [data-toolbar-id='theme'], .x-toolbar [data-toolbar-id='theme-picker']").length
      return JSON.stringify({ leftOver, buttons: bar ? bar.querySelectorAll("button").length : null })
    })
  await page.locator("#x-theme-choice-colors").selectOption("sepia-paper")
  await sleep(200)
  const toolbarBefore = await toolbarState()
  await typeQuery(page, "font")
  const toolbarDuring = await toolbarState()
  await typeQuery(page, "zzzz")
  const toolbarNone = await toolbarState()
  await typeQuery(page, "")
  const toolbarAfter = await toolbarState()
  await page.locator("#x-theme-choice-colors").selectOption("document")
  await sleep(200)
  const toolbarBack = await toolbarState()
  record(
    `${label}Search: with a machine Color theme, the toolbar has no theme list and no note, and its buttons stay the same while a query is active, with no result, and after the clear`,
    JSON.parse(toolbarBefore).leftOver === 0 && toolbarBefore === toolbarDuring && toolbarBefore === toolbarNone && toolbarBefore === toolbarAfter && toolbarBefore === toolbarBack,
    `before=${toolbarBefore}, during=${toolbarDuring}, no result=${toolbarNone}, after=${toolbarAfter}, back=${toolbarBack}`,
  )

  // 11. The Page setup slider works while a query is active.
  await typeQuery(page, "font size")
  const slider = page.locator(".x-page-setup-row[data-field='fontSize'] input[type='range']")
  const output = page.locator(".x-page-setup-row[data-field='fontSize'] output")
  const outputBefore = (await output.textContent()) ?? ""
  await slider.focus()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("ArrowRight")
  await sleep(150)
  const sliderAfter = await page.evaluate(() => ({ output: document.querySelector(".x-page-setup-row[data-field='fontSize'] output")?.textContent, size: document.documentElement.style.getPropertyValue("--x-font-size") }))
  const plus = page.locator(".x-page-setup-row[data-field='fontSize']").getByRole("button", { name: "Increase font size" })
  if (env.touch) await plus.tap()
  else await plus.click()
  await sleep(150)
  const afterPlus = await page.evaluate(() => document.documentElement.style.getPropertyValue("--x-font-size"))
  const stillFiltered = await page.evaluate(searchFacts)
  const reset = page.getByRole("button", { name: "Reset font size" })
  if (env.touch) await reset.tap()
  else await reset.click()
  await sleep(150)
  const afterReset = await page.evaluate(() => ({ output: document.querySelector(".x-page-setup-row[data-field='fontSize'] output")?.textContent, size: document.documentElement.style.getPropertyValue("--x-font-size"), box: document.querySelector(".x-settings-search-input").value }))
  record(
    `${label}Search: while "font size" is active, the Font size slider moves with the arrow keys and the + button, the page takes the size, and Reset gives the theme size back, with the filter and the box unchanged`,
    sliderAfter.size === "18px" && afterPlus === "19px" && stillFiltered.fields.includes("fontSize") && stillFiltered.box === "font size" && afterReset.size === "" && afterReset.box === "font size" && /theme/.test(afterReset.output ?? ""),
    `before="${outputBefore}", after two ArrowRight=${JSON.stringify(sliderAfter)}, after + =${afterPlus}, after Reset=${JSON.stringify(afterReset)}, fields=${JSON.stringify(stillFiltered.fields)}`,
  )

  // 12. The focus stays on rows that show, and the list of sections keeps the box text.
  await box.focus()
  const stops = []
  for (let index = 0; index < 16; index += 1) {
    await page.keyboard.press("Tab")
    stops.push(
      await page.evaluate(() => {
        const active = document.activeElement
        return {
          inDialog: active ? (document.querySelector(".x-settings")?.contains(active) ?? false) : false,
          shown: active ? active.getClientRects().length > 0 : false,
          hiddenByQuery: active ? active.closest(".x-settings-search-hidden") !== null : true,
          name: active ? `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}` : "",
        }
      }),
    )
  }
  const badStops = stops.filter((stop) => !stop.inDialog || !stop.shown || stop.hiddenByQuery)
  await page.locator(".x-settings-nav-item", { hasText: "Theme" }).click().catch(() => {})
  const afterNav = await page.evaluate(searchFacts)
  record(
    `${label}Search: 16 Tab presses from the box stay on controls of the dialog that show (none in a hidden row), and the box keeps its text when the list of sections takes a click`,
    stops.length === 16 && badStops.length === 0 && afterNav.box === "font size" && afterNav.mode === "on",
    `bad stops=${JSON.stringify(badStops)}, first stops=${JSON.stringify(stops.slice(0, 6).map((stop) => stop.name))}, after the click on the list: box="${afterNav.box}", mode=${afterNav.mode}, sections=${JSON.stringify(afterNav.sections)}`,
  )
  await typeQuery(page, "")
  await page.keyboard.press("Escape").catch(() => {})
  if (await dialog.isVisible()) await page.locator(".x-settings-close").click()

  if (!full) return true

  // 13. Typing in the box runs no shortcut of the editor.
  const editorText = async () => page.evaluate(() => document.querySelector("#editor-root .ProseMirror")?.textContent ?? "")
  await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
  await page.keyboard.type("base text")
  const textBefore = await editorText()
  const modeBefore = await page.evaluate(() => document.querySelector("[role='radio'][aria-checked='true'], [role='radio'][checked]")?.getAttribute("aria-label") ?? "")
  await openSettings(page, env)
  await box.focus()
  await page.keyboard.type("bi/p#> *xk1.e")
  await sleep(150)
  const typed = await page.evaluate(() => ({
    box: document.querySelector(".x-settings-search-input").value,
    palette: !(document.querySelector(".x-palette-backdrop")?.hidden ?? true),
    find: !(document.querySelector(".x-find-replace")?.hidden ?? true),
    dialog: !document.querySelector(".x-settings-backdrop").hidden,
  }))
  await box.fill("")
  await page.keyboard.press("Escape")
  const textAfter = await editorText()
  const modeAfter = await page.evaluate(() => document.querySelector("[role='radio'][aria-checked='true'], [role='radio'][checked]")?.getAttribute("aria-label") ?? "")
  record(
    `${label}Search: typing letters, digits, and the signs / # > * . in the box runs no editor shortcut, and the document keeps its text`,
    typed.box === "bi/p#> *xk1.e" && !typed.palette && !typed.find && typed.dialog && textBefore === textAfter && textAfter.includes("base text") && modeBefore === modeAfter,
    `box="${typed.box}", palette open=${typed.palette}, find open=${typed.find}, dialog open=${typed.dialog}, text before="${textBefore}", after="${textAfter}", mode before="${modeBefore}", after="${modeAfter}"`,
  )

  // 14. A close empties the box, and an open at a named section shows that section.
  await openSettings(page, env)
  await typeQuery(page, "keyboard")
  await page.locator(".x-settings-close").click()
  await openSettings(page, env)
  const reopened = await page.evaluate(searchFacts)
  await typeQuery(page, "zzzz")
  await page.keyboard.press(`${mod}+Shift+P`)
  await page.locator(".x-palette-input").fill("About x-editor")
  await page.keyboard.press("Enter")
  await sleep(250)
  const atAbout = await page.evaluate(searchFacts)
  await page.keyboard.press("Escape")
  record(
    `${label}Search: after a close and an open the box is empty, and the command About x-editor opens Settings at About with an empty box while a query is active`,
    reopened.box === "" && reopened.mode === "off" && reopened.sections.length === 1 && atAbout.box === "" && JSON.stringify(atAbout.sections) === '["about"]' && atAbout.empty === null,
    `after reopen: box="${reopened.box}", mode=${reopened.mode}, sections=${JSON.stringify(reopened.sections)}, after the command: box="${atAbout.box}", sections=${JSON.stringify(atAbout.sections)}`,
  )
  return true
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const outIndex = process.argv.indexOf("--out")
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-settings-shots-"))
  await mkdir(outDir, { recursive: true })
  const webkitBrowsers = []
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
    console.log(`Test hub ${hubUrl} (X_EDITOR_DRIVE=0), data dir ${dataDir}. Preview http://localhost:${previewPort}/. Screenshots in ${outDir}`)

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

    // Unit 34C-1: the folder link lives in the desktop app only. The browser
    // has no folder bridge, so Settings has no Folder section.
    const folderFacts = await page.evaluate(() => ({
      bridge: window.xEditorHostFolder !== undefined,
      folderBlocks: document.querySelectorAll(".x-settings-folder").length,
    }))
    record(
      "In the browser, Settings has no Folder section, because the folder link lives in the desktop app only",
      navLabels.length > 0 && !navLabels.some((label) => label.trim() === "Folder") && !folderFacts.bridge && folderFacts.folderBlocks === 0,
      `sections=${JSON.stringify(navLabels)}, folder bridge=${folderFacts.bridge}, folder blocks=${folderFacts.folderBlocks}`,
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
    const toolbarThemeControls = await page.locator(".x-toolbar-select, .x-toolbar [data-toolbar-id='theme'], .x-toolbar [data-toolbar-id='theme-picker']").count()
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
      pageTheme === "nord" && toolbarThemeControls === 0 && pickerShown && pickerOnTop && settingsStillOpen && focusAfterPicker.includes("x-settings-theme-picker"),
      `page theme="${pageTheme}", toolbar theme controls=${toolbarThemeControls}, picker shown=${pickerShown}, picker on top=${pickerOnTop}, Settings open after the picker closed=${settingsStillOpen}, focus after="${focusAfterPicker}"`,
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
    // Unit 33A: the row for Enter in a toggle title, with the same key text
    // on every machine.
    const toggleEnterRow = shortcutRows.filter((row) => row[0] === "Enter in a toggle title: go into the toggle")
    record(
      'The Keyboard shortcuts section lists the row "Enter in a toggle title: go into the toggle" once, with the key Enter',
      toggleEnterRow.length === 1 && toggleEnterRow[0]?.[1] === "Enter",
      `rows named so=${JSON.stringify(toggleEnterRow)}`,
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
    const themes = await listDocumentThemes(page)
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

    // 9. Unit 32C: the search box.
    const hasSearch = await searchChecks(page, { record, label: "", mod, isMac, outDir, full: true, touch: false, shot: "chromium" })
    await page.setViewportSize({ width: 480, height: 760 })
    await page.keyboard.press(`${mod}+Comma`)
    await dialog.waitFor({ state: "visible", timeout: 5000 })
    const narrowQuery = hasSearch ? await typeQuery(page, "font") : { sections: [] }
    const narrowBox = await page.evaluate(() => {
      const input = document.querySelector(".x-settings-search-input")?.getBoundingClientRect() ?? { left: 0, right: 0, height: 0 }
      const box = document.querySelector(".x-settings").getBoundingClientRect()
      return {
        fits: input.right > 0 && input.left >= box.left && input.right <= box.right && box.left >= 0 && box.right <= window.innerWidth,
        fontSize: Number.parseFloat(getComputedStyle(document.querySelector(".x-settings-search-input") ?? document.body).fontSize),
        overflow: document.querySelector(".x-settings-body").scrollWidth > document.querySelector(".x-settings-body").clientWidth + 1,
        height: Math.round(input.height),
      }
    })
    await page.screenshot({ path: path.join(outDir, "chromium-narrow-query-font.png") })
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
    await page.setViewportSize({ width: 1280, height: 860 })
    record(
      "Search: in a 480 pixel window the box fits inside the dialog with a text size of 16 px, and a query shows its sections with no sideways overflow",
      narrowBox.fits && narrowBox.fontSize >= 16 && !narrowBox.overflow && narrowQuery.sections.length >= 1,
      `${JSON.stringify(narrowBox)}, sections=${JSON.stringify(narrowQuery.sections)}`,
    )
    record("No console error in the page", consoleErrors.length === 0, consoleErrors.length === 0 ? "no console errors" : JSON.stringify(consoleErrors))

    // 10. Unit 32C: the same box in WebKit with the iPad Pro 11 profile (touch,
    //     portrait). Playwright has no software keyboard, so the text goes in
    //     through `fill`, which fires the same input events.
    const webkitBrowser = await webkit.launch()
    webkitBrowsers.push(webkitBrowser)
    const tabletContext = await webkitBrowser.newContext({ ...devices["iPad Pro 11"] })
    const tablet = await tabletContext.newPage()
    const tabletErrors = []
    tablet.on("console", (message) => {
      if (message.type() === "error") tabletErrors.push(message.text())
    })
    tablet.on("pageerror", (error) => tabletErrors.push(String(error)))
    await tablet.goto(`http://localhost:${previewPort}/`)
    await tablet.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
    const tabletMac = await tablet.evaluate(() => /Mac|iP(hone|[oa]d)/.test(navigator.platform))
    const tabletHasSearch = await searchChecks(tablet, { record, label: "WebKit (iPad Pro 11): ", mod: "Meta", isMac: tabletMac, outDir, full: false, touch: true, shot: "webkit-ipad" })
    await openSettings(tablet, { touch: true })
    const portrait = tabletHasSearch ? await typeQuery(tablet, "font") : { sections: [] }
    const tabletBox = await tablet.evaluate(() => {
      const input = document.querySelector(".x-settings-search-input")?.getBoundingClientRect() ?? { left: 0, right: 0, height: 0 }
      const box = document.querySelector(".x-settings").getBoundingClientRect()
      return {
        viewport: [window.innerWidth, window.innerHeight],
        fits: input.right > 0 && box.left >= 0 && box.right <= window.innerWidth && input.left >= box.left && input.right <= box.right,
        fontSize: Number.parseFloat(getComputedStyle(document.querySelector(".x-settings-search-input") ?? document.body).fontSize),
        height: Math.round(input.height),
        overflow: document.querySelector(".x-settings-body").scrollWidth > document.querySelector(".x-settings-body").clientWidth + 1,
      }
    })
    await tablet.screenshot({ path: path.join(outDir, "webkit-ipad-portrait-query-font.png") })
    await tablet.keyboard.press("Escape")
    await tablet.keyboard.press("Escape")
    record(
      "WebKit (iPad Pro 11): in portrait the box fits inside the dialog with a text size of 16 px and a height of 30 px or more, a query shows its sections with no sideways overflow, and the page has no console error",
      tabletBox.fits && tabletBox.fontSize >= 16 && tabletBox.height >= 30 && !tabletBox.overflow && portrait.sections.length >= 1 && tabletErrors.length === 0,
      `${JSON.stringify(tabletBox)}, sections=${JSON.stringify(portrait.sections)}, console errors=${JSON.stringify(tabletErrors.slice(0, 5))}`,
    )
  } finally {
    for (const extra of webkitBrowsers) await extra.close().catch(() => {})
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
