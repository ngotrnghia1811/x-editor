#!/usr/bin/env node
// The Chrome DevTools Protocol client of `verify-appimage.mjs`. It runs on
// the Ubuntu machine, next to the packaged app, and talks to the DevTools
// port on 127.0.0.1 there. `verify-appimage.mjs` copies this file and
// `lib/appimage-core.mjs` into the temporary folder of the run, so it needs
// no `node_modules`: Node.js 22 and later has a global `WebSocket`.
//
// `--action check` reloads the page with the console listeners on, checks
// the window, the editor, the clipboard bridge, and the page URL, types a
// text, takes a screenshot, and prints one `APPIMAGE_PROBE_RESULT {json}`
// line. `--action quit` closes the window the way a user does.
import { writeFile } from "node:fs/promises"
import { buildTypingEvents, describeConsoleError, findPageTarget, parseProbeArgs, PROBE_RESULT_PREFIX } from "./lib/appimage-core.mjs"

const parsed = parseProbeArgs(process.argv.slice(2))
if (!parsed.ok) {
  console.error(parsed.error)
  process.exit(2)
}
const args = parsed.args
const deadline = Date.now() + args.timeoutMs

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function describe(error) {
  return error instanceof Error ? error.message : String(error)
}

// Waits for the app window among the DevTools targets.
async function waitForPageTarget() {
  let lastError = "no answer yet"
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${args.port}/json/list`)
      const target = findPageTarget(await response.json())
      if (target) return target
      lastError = "no page target yet"
    } catch (error) {
      lastError = describe(error)
    }
    await sleep(250)
  }
  throw new Error(`no app window on the DevTools port ${args.port} within ${args.timeoutMs} ms: ${lastError}`)
}

// A minimal DevTools protocol session over one WebSocket.
function openSession(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const pending = new Map()
    const listeners = []
    let nextId = 1
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data))
      if (message.id !== undefined) {
        const waiter = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) waiter?.reject(new Error(`${message.error.message} (${message.error.code})`))
        else waiter?.resolve(message.result)
        return
      }
      for (const listener of listeners) listener(message.method, message.params)
    })
    socket.addEventListener("close", () => {
      for (const waiter of pending.values()) waiter.reject(new Error("the DevTools connection closed"))
      pending.clear()
    })
    socket.addEventListener("error", () => reject(new Error(`could not open ${url}`)), { once: true })
    socket.addEventListener(
      "open",
      () =>
        resolve({
          send(method, params = {}) {
            const id = nextId
            nextId += 1
            return new Promise((resolveSend, rejectSend) => {
              pending.set(id, { resolve: resolveSend, reject: rejectSend })
              socket.send(JSON.stringify({ id, method, params }))
            })
          },
          onEvent(listener) {
            listeners.push(listener)
          },
          close() {
            socket.close()
          },
        }),
      { once: true },
    )
  })
}

async function evaluate(session, expression) {
  const result = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}

async function waitForExpression(session, expression, label) {
  while (Date.now() < deadline) {
    if (await evaluate(session, expression).catch(() => false)) return
    await sleep(200)
  }
  throw new Error(`timed out waiting for ${label}`)
}

const EDITABLE = "#editor-root .milkdown [contenteditable='true']"

async function runCheck(session) {
  const result = { ok: false, stage: "attach", consoleErrors: [] }
  session.onEvent((method, params) => {
    const text = describeConsoleError(method, params)
    if (text) result.consoleErrors.push(text)
  })
  try {
    await session.send("Runtime.enable")
    await session.send("Log.enable")
    await session.send("Page.enable")
    // WHY a reload: the page loaded before this probe attached, so its
    // first console messages are gone. The reload runs the whole load again
    // with the listeners on. WHY the wait first: a reload during the first
    // load stops that load, and the main process logs the stopped load.
    const ready = `document.readyState === "complete" && document.querySelector(${JSON.stringify(EDITABLE)}) !== null`
    result.stage = "first load"
    await waitForExpression(session, ready, "the editor of the first load")
    result.stage = "reload"
    // The marker goes away with the old page, so the wait below never reads
    // the editor of the page before the reload.
    await evaluate(session, "window.__xEditorProbeOldPage = true")
    await session.send("Page.reload", { ignoreCache: true })
    await waitForExpression(session, `window.__xEditorProbeOldPage !== true && ${ready}`, "the editor after the reload")
    // The title follows the open document a moment after the mount.
    await waitForExpression(session, `document.title.endsWith("x-editor")`, "the window title").catch(() => {})

    result.stage = "read the page"
    Object.assign(
      result,
      await evaluate(
        session,
        `({
          title: document.title,
          href: location.href,
          milkdown: document.querySelector("#editor-root .milkdown") !== null,
          connectionLabel: document.querySelector(".x-connection-label")?.textContent ?? null,
        })`,
      ),
    )

    result.stage = "type"
    await evaluate(
      session,
      `(() => {
        const editable = document.querySelector(${JSON.stringify(EDITABLE)})
        editable.focus()
        const range = document.createRange()
        range.selectNodeContents(editable)
        range.collapse(false)
        const selection = getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        return true
      })()`,
    )
    for (const event of buildTypingEvents(args.text)) await session.send("Input.dispatchKeyEvent", event)
    await sleep(300)
    const editorText = await evaluate(session, `document.querySelector(${JSON.stringify(EDITABLE)}).textContent`)
    result.typed = { text: args.text, found: String(editorText).includes(args.text) }

    result.stage = "clipboard"
    const token = `x-editor AppImage clipboard check ${Date.now()}`
    result.bridge = await evaluate(
      session,
      `(async () => {
        const bridge = window.xEditorHostClipboard
        if (!bridge || typeof bridge.writeText !== "function" || typeof bridge.readText !== "function") return { present: false }
        const before = await bridge.readText()
        const writeOk = await bridge.writeText(${JSON.stringify(token)})
        const back = await bridge.readText()
        const restored = await bridge.writeText(before)
        return { present: true, writeOk, roundTrip: back === ${JSON.stringify(token)}, restored }
      })()`,
    )

    result.stage = "screenshot"
    const shot = await session.send("Page.captureScreenshot", { format: "png" })
    const png = Buffer.from(shot.data, "base64")
    await writeFile(args.screenshot, png)
    result.screenshotBytes = png.length

    // A short wait catches an error that a late task of the load throws.
    await sleep(500)
    result.stage = "done"
    result.ok = true
  } catch (error) {
    result.error = describe(error)
  }
  return result
}

async function runQuit(session) {
  // WHY `window.close()`: it closes the one window, the same path as the
  // close button of the window. On Linux, `main/index.ts` then quits the
  // app from `window-all-closed`. WHY the delay: the answer to this call
  // must arrive before the window, and this connection with it, closes.
  await session.send("Runtime.evaluate", { expression: "setTimeout(() => window.close(), 250), true", returnByValue: true })
  return { ok: true, stage: "quit sent" }
}

let session = null
let output
try {
  const target = await waitForPageTarget()
  session = await openSession(target.webSocketDebuggerUrl)
  output = args.action === "check" ? await runCheck(session) : await runQuit(session)
} catch (error) {
  output = { ok: false, stage: "connect", error: describe(error), consoleErrors: [] }
} finally {
  session?.close()
}
console.log(`${PROBE_RESULT_PREFIX}${JSON.stringify(output)}`)
process.exitCode = output.ok ? 0 : 1
