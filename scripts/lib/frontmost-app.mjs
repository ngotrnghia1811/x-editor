// Unit 34F: read the frontmost app of the user (macOS) and sample it during a
// run. The checks use it to prove that a test app never takes the focus.
//
// WHY `lsappinfo`: it needs no Automation permission. `osascript` with System
// Events works on this Mac too, but it can ask for a permission on another one.
//
// CLI: node scripts/lib/frontmost-app.mjs --log <file> [--every 2000] -- <command...>
//   Runs the command in the foreground, samples the frontmost app every
//   `--every` ms into the log, prints a count line, and exits with the exit
//   code of the command. The count line splits the samples that showed the
//   test Electron (the goal is 0) from the samples that showed the installed
//   x-editor app (the user may work in it).

import { execFileSync, spawn } from "node:child_process"
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

// Reads `"key"="text"` or `"key"=123` from lsappinfo output.
export function parseLsAppInfoValue(text, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = new RegExp(`"${escaped}"=(?:"([^"]*)"|(\\d+))`).exec(text)
  if (!match) return null
  return match[1] !== undefined ? match[1] : match[2] ?? null
}

// Reads the entries of `lsappinfo list`. One entry looks like:
//   95) "Arc" ASN:0x0-0x1c7ac79: (in front)
//       bundle path="/Applications/Arc.app"
//       executable path="/Applications/Arc.app/Contents/MacOS/Arc"
//       pid = 40960 type="Foreground" flavor=3 ...
export function parseAppList(text) {
  const apps = []
  let current = null
  for (const line of text.split("\n")) {
    const head = /^\s*\d+\)\s+"(.*)"\s+(ASN:\S+)/.exec(line)
    if (head) {
      current = { name: head[1], asn: head[2], bundlePath: "", executablePath: "", pid: 0, type: "" }
      apps.push(current)
      continue
    }
    if (!current) continue
    const bundle = /^\s*bundle path="(.*)"\s*$/.exec(line)
    if (bundle) current.bundlePath = bundle[1] ?? ""
    const exe = /^\s*executable path="(.*)"\s*$/.exec(line)
    if (exe) current.executablePath = exe[1] ?? ""
    const pid = /^\s*pid = (\d+)(?:\s+!\w+)*\s+type="(\w+)"/.exec(line)
    if (pid) {
      current.pid = Number(pid[1])
      current.type = pid[2] ?? ""
    }
  }
  return apps
}

function lsappinfo(args) {
  return execFileSync("lsappinfo", args, { encoding: "utf8", timeout: 5000 })
}

export function frontmostSupported() {
  return process.platform === "darwin"
}

// Returns { name, pid, bundlePath, executablePath, type } or null when no app
// is in front (for example a locked screen) or the platform is not macOS.
export function readFrontmostApp(run = lsappinfo) {
  if (run === lsappinfo && !frontmostSupported()) return null
  const asn = run(["front"]).trim()
  if (!asn) return null
  const info = run(["info", "-only", "name", "-only", "pid", "-only", "bundlepath", "-only", "executablepath", "-only", "applicationType", asn])
  const name = parseLsAppInfoValue(info, "LSDisplayName")
  if (name === null) return null
  return {
    name,
    pid: Number(parseLsAppInfoValue(info, "pid") ?? 0),
    bundlePath: parseLsAppInfoValue(info, "LSBundlePath") ?? "",
    executablePath: parseLsAppInfoValue(info, "CFBundleExecutablePath") ?? "",
    type: parseLsAppInfoValue(info, "ApplicationType") ?? "",
  }
}

export function listApps(run = lsappinfo) {
  return parseAppList(run(["list"]))
}

// The apps of the Dock: type "Foreground". An app with the activation policy
// "accessory" shows as "UIElement" and has no Dock icon.
export function appsOfExecutable(apps, executablePath) {
  return apps.filter((app) => app.executablePath === executablePath)
}

// True for an app that the checks must keep out of the front: the Electron of
// the test run and the installed x-editor app.
export function looksLikeXEditorApp(app) {
  if (!app) return false
  if (/^(x-editor|electron)$/i.test(app.name)) return true
  return /\/x-editor\.app\//i.test(app.bundlePath + "/") || /node_modules\/electron\/dist\//.test(app.executablePath)
}

// Samples the frontmost app every `intervalMs`. `onSample(app, time)` gets each
// sample. Call `stop()` to end the sampling. A read error counts as no sample.
export function startSampling(intervalMs, onSample, read = readFrontmostApp) {
  let stopped = false
  const tick = () => {
    if (stopped) return
    try {
      onSample(read(), new Date())
    } catch {
      // A failed read ends no run: the next tick tries again.
    }
  }
  tick()
  const timer = setInterval(tick, intervalMs)
  return {
    stop() {
      stopped = true
      clearInterval(timer)
    },
  }
}

function parseCliArgs(argv) {
  const split = argv.indexOf("--")
  const flags = split === -1 ? argv : argv.slice(0, split)
  const command = split === -1 ? [] : argv.slice(split + 1)
  let log = ""
  let every = 2000
  for (let index = 0; index < flags.length; index += 1) {
    if (flags[index] === "--log") log = flags[(index += 1)] ?? ""
    else if (flags[index] === "--every") every = Number(flags[(index += 1)] ?? "")
  }
  if (!log || !Number.isFinite(every) || every < 100 || command.length === 0) {
    throw new Error("usage: frontmost-app.mjs --log <file> [--every <ms>] -- <command...>")
  }
  return { log, every, command }
}

async function runCli(argv) {
  const { log, every, command } = parseCliArgs(argv)
  mkdirSync(path.dirname(log), { recursive: true })
  writeFileSync(log, `# frontmost app samples every ${every} ms, command: ${command.join(" ")}\n`)
  let total = 0
  let testElectron = 0
  let installed = 0
  let unread = 0
  let last = ""
  const sampler = startSampling(every, (app, time) => {
    total += 1
    if (!app) {
      unread += 1
      appendFileSync(log, `${time.toISOString()}\t(none)\n`)
      return
    }
    // WHY two counts: the test app is the Electron under node_modules. The
    // installed x-editor app is the app of the user, who may work in it.
    const isTest = looksLikeXEditorApp(app) && /node_modules\/electron\/dist\//.test(app.executablePath)
    const isInstalled = looksLikeXEditorApp(app) && !isTest
    if (isTest) testElectron += 1
    if (isInstalled) installed += 1
    last = app.name
    appendFileSync(log, `${time.toISOString()}\t${isTest ? "TEST-ELECTRON" : isInstalled ? "installed-x-editor" : "ok"}\t${app.name}\tpid=${app.pid}\t${app.executablePath}\n`)
  })
  const child = spawn(command[0], command.slice(1), { stdio: "inherit", env: process.env })
  const code = await new Promise((resolve) => {
    child.on("error", () => resolve(127))
    child.on("exit", (exitCode, signal) => resolve(exitCode ?? (signal ? 128 : 1)))
  })
  sampler.stop()
  const summary = `FRONTMOST SAMPLES: ${total} taken, ${testElectron} showed the test Electron, ${installed} showed the installed x-editor app, ${unread} unread, last app ${last || "(none)"}`
  appendFileSync(log, `# ${summary}\n`)
  console.log(summary)
  console.log(`FRONTMOST LOG: ${log}`)
  return code
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(2)
    },
  )
}
