#!/usr/bin/env node
// Unit 27A: a real browser check of the line numbers, the Left margin
// setting, and the one list of the command palette, in the plain web build
// with no hub. It builds the editor, serves the build with `vite preview` on
// a loopback port, and drives Playwright:
// - Chromium at 1280 x 860, and WebKit with the "iPad Pro 11 landscape"
//   profile (the iPad web app uses the same build),
// - the themes `default` and `nord` in each,
// - Normal and Minimal, with the numbers on and off,
// - the one list of `Mod-p`, `>`, and `Mod-Shift-p`, in Chromium.
// It saves one screenshot of each layout into the output folder, so a person
// can look at them, and prints the folder.
//
// Usage: node scripts/verify-line-numbers-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const TIMEOUT_MS = 15000
// The gap of `NUMBER_TEXT_GAP_PX` in `line-numbers-logic.ts`, and the
// tolerance of the check.
const GAP_PX = 8
const GAP_TOLERANCE_PX = 3

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port && port !== 17017 && port !== 17018 ? resolve(port) : reject(new Error("no free port"))))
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

const settled = (promise) => promise.then(() => true, () => false)

// The layout facts of the open document: the text edge, the gap of each
// number to the first letter of its block, the title edge, the colours, and
// the block handle.
function readLayout(page) {
  return page.evaluate(() => {
    const view = document.querySelector("#editor-root .ProseMirror")
    const blocks = [...(view?.children ?? [])].filter((child) => !child.matches(".ProseMirror-widget, .ProseMirror-gapcursor, .prosemirror-virtual-cursor"))
    const rows = [...document.querySelectorAll(".x-block-gutter .x-block-number")]
    const gaps = []
    blocks.forEach((block, index) => {
      const label = rows[index]?.querySelector("span")
      if (!label) return
      const tag = block.tagName.toLowerCase()
      // A paragraph or a heading: the first letter. Any other block (a
      // list starts with its bullet): the left edge of the block.
      let left = block.getBoundingClientRect().left
      if (/^(p|h[1-6])$/.test(tag)) {
        const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode()
        if (!text) return
        const range = document.createRange()
        range.setStart(text, 0)
        range.setEnd(text, 1)
        left = range.getBoundingClientRect().left
      }
      gaps.push({ tag, gap: Math.round((left - label.getBoundingClientRect().right) * 10) / 10 })
    })
    const viewStyle = view ? getComputedStyle(view) : null
    const textLeft = view ? view.getBoundingClientRect().left + Number.parseFloat(viewStyle.paddingLeft) : 0
    const title = document.querySelector(".x-title-input")
    const titleLeft = title ? title.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(title).paddingLeft) : 0
    const current = rows.filter((row) => row.classList.contains("is-current"))
    const other = rows.find((row) => !row.classList.contains("is-current"))
    const handle = document.querySelector('.milkdown-block-handle[data-show="true"]')
    const handleBox = handle?.getBoundingClientRect()
    const main = document.querySelector("#main-root")?.getBoundingClientRect()
    return {
      numbers: rows.length,
      gaps,
      paddingLeft: viewStyle?.paddingLeft ?? "",
      textLeft: Math.round(textLeft * 10) / 10,
      titleLeft: Math.round(titleLeft * 10) / 10,
      numberSize: rows[0]?.querySelector("span") ? getComputedStyle(rows[0].querySelector("span")).fontSize : "",
      currentCount: current.length,
      currentColour: current[0] ? getComputedStyle(current[0]).color : "",
      otherColour: other ? getComputedStyle(other).color : "",
      textColour: viewStyle?.color ?? "",
      handle: handleBox ? { left: Math.round(handleBox.left), right: Math.round(handleBox.right), width: Math.round(handleBox.width), height: Math.round(handleBox.height) } : null,
      mainLeft: main ? Math.round(main.left) : 0,
    }
  })
}

// The left edge of the number of the block under the pointer.
function numberLeftOf(page, index) {
  return page.evaluate((at) => {
    const label = document.querySelectorAll(".x-block-gutter .x-block-number")[at]?.querySelector("span")
    return label ? Math.round(label.getBoundingClientRect().left) : null
  }, index)
}

async function typeSampleDocument(page) {
  const editable = page.locator("#editor-root .milkdown [contenteditable='true']").first()
  await editable.click()
  await page.keyboard.type("First paragraph of the sample")
  await page.keyboard.press("Enter")
  await page.keyboard.type("## A heading of level two")
  await page.keyboard.press("Enter")
  await page.keyboard.type("A third block with enough words to be a real line of text")
  await page.keyboard.press("Enter")
  await page.keyboard.type("- a list item")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.keyboard.type("Last paragraph")
}

// Sets the margin through Settings, Theme, the way a user does: the gear,
// the list, and the close button.
async function setMargin(page, value) {
  await page.locator(".x-sidebar-settings-button").click()
  const dialog = page.getByRole("dialog", { name: "Settings" })
  await dialog.waitFor({ state: "visible", timeout: 5000 })
  await page.locator(".x-settings-nav-item", { hasText: "Theme" }).click()
  await page.getByRole("combobox", { name: "Left margin" }).selectOption(value)
  await page.locator(".x-settings-close").click()
  await dialog.waitFor({ state: "hidden", timeout: 5000 })
  await page.waitForTimeout(300)
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/editor", "build"], { cwd: REPO_ROOT, stdio: "inherit" })
    if (build.status !== 0) throw new Error("the editor build failed")
  }
  const outIndex = process.argv.indexOf("--out")
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-line-numbers-"))
  await mkdir(outDir, { recursive: true })
  const results = []
  const record = (check, passed, evidence) => {
    results.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }

  const previewPort = await freePort()
  let preview
  const browsers = []
  try {
    preview = spawn(path.join(EDITOR_DIR, "node_modules/.bin/vite"), ["preview", "--host", "localhost", "--port", String(previewPort), "--strictPort"], {
      cwd: EDITOR_DIR,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    await waitForOutput(preview, new RegExp(`localhost:${previewPort}`), TIMEOUT_MS)
    console.log(`Preview http://localhost:${previewPort}/ (no hub). Screenshots in ${outDir}`)

    const chromiumBrowser = await chromium.launch()
    const webkitBrowser = await webkit.launch()
    browsers.push(chromiumBrowser, webkitBrowser)
    const profiles = [
      { name: "Chromium 1280x860", browser: chromiumBrowser, options: { viewport: { width: 1280, height: 860 } }, tag: "chromium" },
      { name: "WebKit iPad Pro 11 landscape", browser: webkitBrowser, options: { ...devices["iPad Pro 11 landscape"] }, tag: "ipad" },
    ]

    for (const profile of profiles) {
      for (const theme of ["default", "nord"]) {
        const label = `${profile.name}, theme ${theme}`
        const context = await profile.browser.newContext(profile.options)
        const page = await context.newPage()
        const consoleErrors = []
        page.on("console", (message) => {
          if (message.type() === "error") consoleErrors.push(message.text())
        })
        page.on("pageerror", (error) => consoleErrors.push(String(error)))
        await page.goto(`http://localhost:${previewPort}/`)
        await page.locator("#editor-root .milkdown").first().waitFor({ timeout: TIMEOUT_MS })
        const isMac = await page.evaluate(() => /Mac|iP(hone|[oa]d)/.test(navigator.platform))
        const mod = isMac ? "Meta" : "Control"
        await page.evaluate((name) => document.documentElement.setAttribute("data-x-theme", name), theme)
        await typeSampleDocument(page)
        await page.waitForTimeout(300)

        // Normal, numbers off, then on.
        const off = await readLayout(page)
        await page.locator(".x-toolbar").getByRole("button", { name: "Toggle line numbers" }).click()
        // The cursor goes into the third block, so its number is the current one.
        await page.locator("#editor-root .ProseMirror > p").nth(1).click()
        await page.waitForTimeout(400)
        const normal = await readLayout(page)
        await page.locator("#editor-root .ProseMirror > p").nth(1).hover({ position: { x: 20, y: 8 } })
        await page.waitForTimeout(600)
        const normalHover = await readLayout(page)
        const thirdNumberLeft = await numberLeftOf(page, 2)
        await page.screenshot({ path: path.join(outDir, `${profile.tag}-${theme}-normal.png`) })
        const gapsOk = (layout) => layout.gaps.length >= 4 && layout.gaps.every((entry) => Math.abs(entry.gap - GAP_PX) <= GAP_TOLERANCE_PX)
        record(
          `${label}: Normal margin, each number sits about ${GAP_PX} px left of the first letter of its block, at 0.8rem, and the text and the title do not move when the numbers turn on`,
          gapsOk(normal) && normal.paddingLeft === "88px" && Math.abs(normal.textLeft - off.textLeft) <= 0.5 && Math.abs(normal.titleLeft - normal.textLeft) <= 0.5 && normal.numberSize === "12.8px",
          `gaps ${JSON.stringify(normal.gaps)}, padding ${normal.paddingLeft}, text left off=${off.textLeft} on=${normal.textLeft}, title left ${normal.titleLeft}, number size ${normal.numberSize}`,
        )
        record(
          `${label}: the number of the cursor block shows in the text colour, and the other numbers in the muted colour`,
          normal.currentCount === 1 && normal.currentColour === normal.textColour && normal.otherColour !== normal.currentColour,
          `current rows ${normal.currentCount}, current ${normal.currentColour}, text ${normal.textColour}, other ${normal.otherColour}`,
        )
        record(
          `${label}: Normal margin, the block handle shows left of the numbers, inside the main column`,
          normalHover.handle !== null && thirdNumberLeft !== null && normalHover.handle.right <= thirdNumberLeft && normalHover.handle.left >= normalHover.mainLeft && normalHover.handle.width >= 60,
          `handle ${JSON.stringify(normalHover.handle)}, left edge of the number ${thirdNumberLeft}, main column left ${normalHover.mainLeft}`,
        )

        // Minimal, through Settings.
        await setMargin(page, "minimal")
        await page.locator("#editor-root .ProseMirror > p").nth(1).click()
        await page.waitForTimeout(300)
        const minimal = await readLayout(page)
        await page.locator("#editor-root .ProseMirror > p").nth(1).hover({ position: { x: 20, y: 8 } })
        await page.waitForTimeout(600)
        const minimalHover = await readLayout(page)
        await page.screenshot({ path: path.join(outDir, `${profile.tag}-${theme}-minimal.png`) })
        const stored = await page.evaluate(() => localStorage.getItem("x-editor.left-margin"))
        const minimalPadding = Number.parseFloat(minimal.paddingLeft)
        record(
          `${label}: Minimal margin, the strip is only as wide as the numbers, each number stays about ${GAP_PX} px from its text, and the title keeps the text edge`,
          stored === "minimal" && gapsOk(minimal) && minimalPadding >= 24 && minimalPadding <= 32 && minimal.textLeft < normal.textLeft - 50 && Math.abs(minimal.titleLeft - minimal.textLeft) <= 0.5,
          `stored ${stored}, padding ${minimal.paddingLeft}, gaps ${JSON.stringify(minimal.gaps)}, text left ${minimal.textLeft} (Normal ${normal.textLeft}), title left ${minimal.titleLeft}`,
        )
        record(
          `${label}: Minimal margin, the block handle shows over the number area with its two buttons stacked, next to the text and inside the main column`,
          minimalHover.handle !== null && minimalHover.handle.width <= 34 && minimalHover.handle.height >= 60 && minimalHover.handle.right <= minimalHover.textLeft && minimalHover.handle.left >= minimalHover.mainLeft,
          `handle ${JSON.stringify(minimalHover.handle)}, text left ${minimalHover.textLeft}, main column left ${minimalHover.mainLeft}`,
        )
        await page.locator(".x-toolbar").getByRole("button", { name: "Toggle line numbers" }).click()
        await page.waitForTimeout(300)
        const minimalOff = await readLayout(page)
        record(
          `${label}: Minimal margin with the numbers off keeps a 1.5rem strip, and Normal brings back 88 px`,
          minimalOff.numbers === 0 && minimalOff.paddingLeft === "24px" && Math.abs(minimalOff.titleLeft - minimalOff.textLeft) <= 0.5,
          `numbers ${minimalOff.numbers}, padding ${minimalOff.paddingLeft}, title left ${minimalOff.titleLeft}, text left ${minimalOff.textLeft}`,
        )
        await setMargin(page, "normal")
        const back = await readLayout(page)
        if (back.paddingLeft !== "88px") record(`${label}: Normal again`, false, `padding ${back.paddingLeft}`)

        if (profile.tag === "chromium" && theme === "default") {
          // The code block numbers and the numbers of the Markdown source
          // (Unit 28B, Side by side) still follow the one toggle.
          await page.locator(".x-toolbar").getByRole("button", { name: "Toggle line numbers" }).click()
          await page.locator("#editor-root .ProseMirror > p").last().click()
          await page.keyboard.press("End")
          await page.keyboard.press("Enter")
          await page.locator(".x-toolbar").getByRole("button", { name: "Fenced code block" }).click()
          await page.locator(".milkdown-code-block .cm-content").first().click()
          await page.keyboard.type("code line one")
          await page.keyboard.press("Enter")
          await page.keyboard.type("code line two")
          await page.getByRole("radio", { name: "Side by side" }).click()
          await page.waitForTimeout(500)
          const extra = await page.evaluate(() => ({
            codeNumbers: [...document.querySelectorAll(".milkdown-code-block .cm-lineNumbers .cm-gutterElement")].filter((element) => element.getBoundingClientRect().height > 0).map((element) => element.textContent),
            sourceNumbers: [...document.querySelectorAll(".x-source .cm-lineNumbers .cm-gutterElement")].filter((element) => element.getBoundingClientRect().height > 0).map((element) => element.textContent),
          }))
          await page.getByRole("radio", { name: "Editor" }).click()
          record(
            `${label}: the code block numbers and the numbers of the Markdown source still show with the toggle on`,
            extra.codeNumbers.includes("1") && extra.codeNumbers.includes("2") && extra.sourceNumbers.includes("1") && extra.sourceNumbers.includes("5"),
            JSON.stringify(extra),
          )

          // The one list of Mod-p.
          await page.locator(".x-title-input").click()
          await page.locator(".x-title-input").fill("Verify One List Document")
          await page.keyboard.press("Enter")
          await page.keyboard.type("The rare word onelistzebra lives here. ")
          await page.locator(".x-sidebar-new-button").click()
          await page.waitForTimeout(800)
          const rowsOf = () =>
            page.locator(".x-palette-list > li").evaluateAll((items) =>
              items.map((item) => ({
                group: item.classList.contains("x-palette-group"),
                label: item.querySelector(".x-palette-option-label")?.textContent ?? item.textContent,
                shortcut: item.querySelector(".x-palette-option-shortcut")?.textContent ?? null,
                mark: item.querySelector("mark")?.textContent ?? null,
              })),
            )
          await page.locator("#editor-root .milkdown [contenteditable='true']").first().click()
          await page.keyboard.press(`${mod}+p`)
          const opened = await settled(page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }))
          await page.keyboard.type("one list")
          const titleRows = await rowsOf()
          // The text of a closed document reaches the search after the
          // offline copy queue reads it. The queue waits 3 s after the last
          // key press, and a Playwright fill presses keys, so the check sets
          // the field with an input event and no key.
          let textRows = []
          for (let attempt = 0; attempt < 40 && !textRows.some((row) => row.mark === "onelistzebra"); attempt += 1) {
            await page.locator(".x-palette-input").evaluate((input, value) => {
              input.value = value
              input.dispatchEvent(new Event("input"))
            }, "onelistzebra")
            textRows = await rowsOf()
            if (!textRows.some((row) => row.mark === "onelistzebra")) await page.waitForTimeout(500)
          }
          await page.locator(".x-palette-input").fill("open settings")
          const commandRows = await rowsOf()
          await page.locator(".x-palette-input").fill(">one list")
          const filtered = await rowsOf()
          const emptyShown = await page.locator(".x-palette-empty").isVisible()
          const otherRoom = await page.evaluate(() => new URL(location.href).searchParams.get("room"))
          await page.locator(".x-palette-input").fill("onelistzebra")
          await page.keyboard.press("Enter")
          // The row opens its document and selects the word. Unit 27B: before
          // the fix, the word stayed not selected in this document, because
          // the list item view of Crepe put the old selection back one frame
          // after the reveal (`search/reveal-match.ts`).
          const switched = await settled(page.waitForFunction((room) => new URL(location.href).searchParams.get("room") !== room, otherRoom, { timeout: 5000 }))
          const title = await page.locator(".x-title-input").inputValue()
          await settled(page.waitForFunction(() => window.getSelection()?.toString() === "onelistzebra", undefined, { timeout: 3000 }))
          await page.waitForTimeout(300)
          const selection = await page.evaluate(() => window.getSelection()?.toString() ?? "")
          const keyText = isMac ? "Cmd+," : "Ctrl+,"
          record(
            `${label}: ${isMac ? "Cmd+P" : "Ctrl+P"} opens one list with a Commands group (with keys), a Documents group, and a Text matches group, > keeps commands only, and Enter on a text match selects the word in a document with a list`,
            opened &&
              titleRows.some((row) => row.group && row.label === "Documents") &&
              titleRows.some((row) => !row.group && row.label === "Verify One List Document") &&
              textRows.some((row) => row.group && row.label === "Text matches") &&
              textRows.some((row) => row.mark === "onelistzebra") &&
              commandRows[0]?.label === "Commands" &&
              commandRows.some((row) => row.label === "Open settings" && row.shortcut === keyText) &&
              filtered.length === 0 &&
              emptyShown &&
              switched &&
              title === "Verify One List Document" &&
              selection === "onelistzebra",
            `title rows ${JSON.stringify(titleRows)}, text rows ${JSON.stringify(textRows)}, command rows ${JSON.stringify(commandRows)}, rows for ">one list" ${JSON.stringify(filtered)} (empty text shown=${emptyShown}), Enter on the text match opened the document=${switched} (title "${title}"), selection after it ${JSON.stringify(selection)}`,
          )

          await page.keyboard.press(`${mod}+Shift+P`)
          const commandMode = await settled(page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }))
          const typed = await page.locator(".x-palette-input").inputValue()
          const allCommands = await rowsOf()
          await page.keyboard.type("bold")
          const boldRows = await rowsOf()
          await page.keyboard.press("Escape")
          await page.locator(".x-sidebar-palette-row").click()
          const byRow = await settled(page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 }))
          const rowValue = await page.locator(".x-palette-input").inputValue()
          await page.keyboard.press("Escape")
          record(
            `${label}: ${isMac ? "Cmd+Shift+P" : "Ctrl+Shift+P"} opens the same list with > typed and only commands, and the sidebar row Search and commands opens the full list`,
            commandMode &&
              typed === ">" &&
              allCommands.filter((row) => row.group).map((row) => row.label).join() === "Commands" &&
              allCommands.length > 40 &&
              boldRows.some((row) => row.label === "Bold" && row.shortcut === (isMac ? "Cmd+B" : "Ctrl+B")) &&
              byRow &&
              rowValue === "",
            `opened=${commandMode}, field "${typed}", groups ${JSON.stringify(allCommands.filter((row) => row.group).map((row) => row.label))}, rows ${allCommands.length}, Bold rows ${JSON.stringify(boldRows)}, sidebar row opened=${byRow} with field "${rowValue}"`,
          )
          await page.screenshot({ path: path.join(outDir, `${profile.tag}-${theme}-palette.png`) })
        }

        record(`${label}: no console error`, consoleErrors.length === 0, consoleErrors.length === 0 ? "none" : JSON.stringify(consoleErrors))
        await context.close()
      }
    }
  } finally {
    for (const browser of browsers) await browser.close().catch(() => {})
    await stop(preview)
  }
  const passed = results.filter((entry) => entry.passed).length
  const failed = results.length - passed
  console.log(`Screenshots: ${outDir}`)
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
}

main().catch((error) => {
  console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  console.log("RESULT: 0 passed, 1 failed")
  process.exitCode = 1
})
