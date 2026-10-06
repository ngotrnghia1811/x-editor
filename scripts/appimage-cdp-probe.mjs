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
//
// Unit 25A: `--action launch` is the launch check of `install-fleet.mjs`, on
// macOS and on Ubuntu. It reloads the page with the listeners on, reads the
// window, the editor, the page URL, and the hub address of the profile, and
// prints the same result line. It types nothing, reads no clipboard, and
// takes no screenshot. `install-fleet.mjs` runs this file from the clone in
// its build folder on each machine.
//
// Unit 24A, Q1: each console error carries its frame type (main frame,
// iframe, worker, and the world of its execution context) and the address
// of its page, so the FUSE-only preload error can be traced to its frame.
import { writeFile } from "node:fs/promises"
import {
  buildTypingEvents,
  describeConsoleError,
  describeErrorSource,
  errorContextId,
  errorScriptUrl,
  findPageTarget,
  formatErrorWithSource,
  parseProbeArgs,
  PROBE_RESULT_PREFIX,
} from "./lib/appimage-core.mjs"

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
      // `sessionId` is set for an event of a child target (a worker, or an
      // out-of-process iframe) that `Target.setAutoAttach` attached.
      for (const listener of listeners) listener(message.method, message.params, message.sessionId ?? null)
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
          send(method, params = {}, sessionId = null) {
            const id = nextId
            nextId += 1
            return new Promise((resolveSend, rejectSend) => {
              pending.set(id, { resolve: resolveSend, reject: rejectSend })
              socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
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

async function runCheck(session, interact) {
  const result = { ok: false, stage: "attach", consoleErrors: [] }
  // Unit 24A, Q1: what the probe knows about the source of each error.
  // Execution contexts are per session, so the key holds the session id.
  const contexts = new Map()
  const frames = {}
  const targets = new Map()
  let mainFrameId = null
  const contextKey = (sessionId, id) => `${sessionId ?? "page"}:${id}`
  session.onEvent((method, params, sessionId) => {
    if (method === "Runtime.executionContextCreated" && params?.context) {
      contexts.set(contextKey(sessionId, params.context.id), params.context)
      return
    }
    if (method === "Page.frameNavigated" && params?.frame && !sessionId) {
      frames[params.frame.id] = { url: params.frame.url, parentId: params.frame.parentId ?? null }
      if (!params.frame.parentId) mainFrameId = params.frame.id
      return
    }
    if (method === "Target.attachedToTarget" && params?.sessionId) {
      targets.set(params.sessionId, { type: params.targetInfo?.type, url: params.targetInfo?.url })
      // WHY no await: this runs in the event listener. A failure only
      // means that this target reports no error, and the probe says so.
      for (const domain of ["Runtime.enable", "Log.enable"]) {
        session.send(domain, {}, params.sessionId).catch((error) => {
          result.consoleErrors.push(`probe: could not enable ${domain} on the ${params.targetInfo?.type ?? "unknown"} target ${params.targetInfo?.url ?? ""}: ${describe(error)}`)
        })
      }
      return
    }
    const text = describeConsoleError(method, params)
    if (!text) return
    const contextId = errorContextId(method, params)
    const source = describeErrorSource({
      target: sessionId ? (targets.get(sessionId) ?? { type: "unknown child target" }) : null,
      context: contextId === null ? null : (contexts.get(contextKey(sessionId, contextId)) ?? null),
      contextId,
      frames,
      mainFrameId,
    })
    result.consoleErrors.push(formatErrorWithSource(text, source, errorScriptUrl(method, params)))
  })
  try {
    // Unit 28D: the address of the main frame when the probe attached. An
    // empty address or "about:blank" means that the probe attached before
    // the first navigation of the window, for example on a machine under a
    // heavy load.
    result.urlAtAttach = await evaluate(session, "location.href").catch((error) => `(no answer: ${describe(error)})`)
    const ready = `document.readyState === "complete" && document.querySelector(${JSON.stringify(EDITABLE)}) !== null`
    // Unit 28D: the first load ends BEFORE the probe turns on any listener.
    // WHY: the window starts with the initial empty document of Chromium
    // (origin "://"), and Electron runs its sandboxed preload bundle in the
    // "Electron Isolated Context" world of that document with no startup
    // data, which logs "sandboxed_renderer.bundle.js script failed to run"
    // and "Cannot destructure property 'preloadScripts' of
    // 'binding.startupData' as it is null". That document never shows, and
    // the real page gets its preload (the bridges of `window.xEditorHost*`).
    // A probe with its listeners on before the first navigation saw those
    // two errors: install-fleet --restart at 6938d54, load average 43, and
    // Unit 24A Q1 under a FUSE launch. `Runtime.evaluate` needs no listener,
    // so the wait below sees no console message. The reload after it still
    // runs a whole page load with every listener on.
    result.stage = "first load"
    await waitForExpression(session, ready, "the editor of the first load")
    // Unit 24A, Q1: the order of these calls changes the result under a
    // FUSE launch. The order before Unit 24A (Runtime, Log, then Page)
    // logged two Electron preload errors ("sandboxed_renderer.bundle.js
    // script failed to run" and "binding.startupData is null") during the
    // reload below. Both came from the "Electron Isolated Context" world of
    // a frame that never navigated, with the origin "://". This order logs
    // none, with the app of 1a54269 and with the app of Unit 24A. The
    // committed page itself logged no error in any run.
    await session.send("Page.enable")
    // The frames that exist before the reload. `Page.frameNavigated` adds
    // the frames of the reload.
    const tree = await session.send("Page.getFrameTree")
    const addTree = (node) => {
      if (!node?.frame) return
      frames[node.frame.id] = { url: node.frame.url, parentId: node.frame.parentId ?? null }
      for (const child of node.childFrames ?? []) addTree(child)
    }
    addTree(tree?.frameTree)
    mainFrameId = tree?.frameTree?.frame?.id ?? null
    // Workers and out-of-process iframes run in targets of their own. Auto
    // attach reports them as child sessions, with no pause at their start.
    await session.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    await session.send("Runtime.enable")
    await session.send("Log.enable")
    // WHY a reload: the page loaded before the listeners were on, so its
    // first console messages are gone. The reload runs the whole load again
    // with the listeners on. WHY the wait first (above): a reload during the
    // first load stops that load, and the main process logs the stopped load.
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
          hubUrl: localStorage.getItem("x-editor.hub-url"),
          // Unit 28D: the preload of the real page ran when its bridges exist.
          bridges: ["xEditorHostClipboard", "xEditorHostDiscovery", "xEditorHostHub", "xEditorHostMenu", "xEditorHostFiles", "xEditorHostOpenFile", "xEditorHostPrint", "xEditorHostSpelling"].filter((name) => typeof window[name] === "object" && window[name] !== null),
        })`,
      ),
    )

    if (!interact) {
      // A short wait catches an error that a late task of the load throws.
      await sleep(1500)
      result.stage = "done"
      result.ok = true
      return result
    }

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
  output = args.action === "quit" ? await runQuit(session) : await runCheck(session, args.action === "check")
} catch (error) {
  output = { ok: false, stage: "connect", error: describe(error), consoleErrors: [] }
} finally {
  session?.close()
}
console.log(`${PROBE_RESULT_PREFIX}${JSON.stringify(output)}`)
process.exitCode = output.ok ? 0 : 1
