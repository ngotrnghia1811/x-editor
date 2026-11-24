import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { BACKGROUND_ENV_NAME as APP_SWITCH_NAME, QUIET_START_FLAG } from "../src/main/window-present"
import { backgroundEnv, BACKGROUND_ENV_NAME } from "../../../scripts/lib/desktop-launch.mjs"
import {
  appsOfExecutable,
  looksLikeXEditorApp,
  parseAppList,
  parseLsAppInfoValue,
  readFrontmostApp,
  startSampling,
  type FrontmostApp,
} from "../../../scripts/lib/frontmost-app.mjs"
import { buildLaunchCheckScript, buildStartScript, installPlan } from "../../../scripts/lib/install-core.mjs"

// Unit 34F: the script side of the background switch. Relative paths,
// because `scripts/lib/` is not part of a workspace package. The app side is
// in `window-present.test.ts`. The Electron side is checked by
// `scripts/verify-background-desktop.mjs`.

const SCRIPTS_DIR = path.resolve(__dirname, "../../../scripts")

describe("backgroundEnv (scripts/lib/desktop-launch.mjs)", () => {
  it("uses the same switch name as the app", () => {
    expect(BACKGROUND_ENV_NAME).toBe(APP_SWITCH_NAME)
  })

  it("turns the switch on and keeps the other values", () => {
    expect(backgroundEnv({ PATH: "/bin", X_EDITOR_DRIVE: "0" })).toEqual({ PATH: "/bin", X_EDITOR_DRIVE: "0", [BACKGROUND_ENV_NAME]: "1" })
  })

  it("turns the switch off for the break test, even when the input carries it", () => {
    const env = backgroundEnv({ PATH: "/bin", [BACKGROUND_ENV_NAME]: "1" }, { background: false })
    expect(env).toEqual({ PATH: "/bin" })
    expect(BACKGROUND_ENV_NAME in env).toBe(false)
  })

  it("does not change the input object", () => {
    const input = { PATH: "/bin" }
    backgroundEnv(input)
    expect(input).toEqual({ PATH: "/bin" })
  })

  it("is used by every script that starts the Electron app", () => {
    for (const file of ["verify-desktop.mjs", "verify-folder-desktop.mjs", "verify-background-desktop.mjs"]) {
      const source = readFileSync(path.join(SCRIPTS_DIR, file), "utf8")
      expect(source, file).toContain("backgroundEnv(")
    }
  })

  it("covers each launch site of verify-desktop.mjs", () => {
    const source = readFileSync(path.join(SCRIPTS_DIR, "verify-desktop.mjs"), "utf8")
    // The second start (spawn) and two `_electron.launch` calls.
    expect(source.match(/_electron\.launch\(/g)?.length).toBe(2)
    expect(source.match(/spawn\(electronExecutablePath/g)?.length).toBe(1)
    expect(source.match(/backgroundEnv\(/g)?.length).toBe(3)
  })
})

const LIST_OUTPUT = [
  ' 1) "loginwindow" ASN:0x0-0x2002: ',
  '    bundleID="com.apple.loginwindow"',
  '    bundle path="/System/Library/CoreServices/loginwindow.app"',
  '    executable path="/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow"',
  '    pid = 408 type="UIElement" flavor=3 Version="3037.6.3" fileType="APPL" creator="lgnw" Arch=ARM64 ',
  "    checkin time = 2026/11/22 02:53:13 ( 2 days, 28 minutes, 31.3925 seconds ago )",
  "",
  ' 2) "universalaccessd" ASN:0x0-0x8008: ',
  "    bundleID=[ NULL ] ",
  '    bundle path="/usr/sbin/universalaccessd"',
  '    executable path="/usr/sbin/universalaccessd"',
  '    pid = 628 !signalled type="BackgroundOnly" flavor=3 Version=[ NULL ]  fileType="????" creator="????" Arch=ARM64 ',
  "",
  '95) "Arc" ASN:0x0-0x1c7ac79: (in front) ',
  '    bundleID="company.thebrowser.Browser"',
  '    bundle path="/Applications/Arc.app"',
  '    executable path="/Applications/Arc.app/Contents/MacOS/Arc"',
  '    pid = 40960 type="Foreground" flavor=3 Version="91442" fileType="APPL" creator="????" Arch=ARM64 ',
  "",
  '103) "Electron" ASN:0x0-0x1d25d24: ',
  '    bundleID="com.github.Electron"',
  '    bundle path="/repo/packages/desktop/node_modules/electron/dist/Electron.app"',
  '    executable path="/repo/packages/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"',
  '    pid = 53017 type="UIElement" flavor=3 Version="44.4.3" fileType="APPL" creator="????" Arch=ARM64 ',
  "",
].join("\n")

const INFO_OUTPUT = [
  '"LSDisplayName"="Arc"',
  '"pid"=40960',
  '"LSBundlePath"="/Applications/Arc.app"',
  '"CFBundleExecutablePath"="/Applications/Arc.app/Contents/MacOS/Arc"',
  '"ApplicationType"="Foreground"',
  "",
].join("\n")

describe("frontmost-app (scripts/lib/frontmost-app.mjs)", () => {
  it("reads a quoted and a number value of lsappinfo", () => {
    expect(parseLsAppInfoValue(INFO_OUTPUT, "LSDisplayName")).toBe("Arc")
    expect(parseLsAppInfoValue(INFO_OUTPUT, "pid")).toBe("40960")
    expect(parseLsAppInfoValue(INFO_OUTPUT, "missing")).toBeNull()
  })

  it("reads each entry of lsappinfo list, with the type and the pid", () => {
    const apps = parseAppList(LIST_OUTPUT)
    expect(apps.map((app) => [app.name, app.pid, app.type])).toEqual([
      ["loginwindow", 408, "UIElement"],
      ["universalaccessd", 628, "BackgroundOnly"],
      ["Arc", 40960, "Foreground"],
      ["Electron", 53017, "UIElement"],
    ])
    expect(apps[3]?.executablePath).toBe("/repo/packages/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron")
  })

  it("finds the entries of one executable, so a Dock check sees its type", () => {
    const apps = parseAppList(LIST_OUTPUT)
    const found = appsOfExecutable(apps, "/repo/packages/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron")
    expect(found.map((app) => app.type)).toEqual(["UIElement"])
    expect(appsOfExecutable(apps, "/nowhere")).toEqual([])
  })

  it("reads the frontmost app through a fake lsappinfo", () => {
    const calls: string[][] = []
    const front = readFrontmostApp((args) => {
      calls.push(args)
      return args[0] === "front" ? "ASN:0x0-0x1c7ac79:\n" : INFO_OUTPUT
    })
    expect(front).toEqual({ name: "Arc", pid: 40960, bundlePath: "/Applications/Arc.app", executablePath: "/Applications/Arc.app/Contents/MacOS/Arc", type: "Foreground" })
    expect(calls[1]?.at(-1)).toBe("ASN:0x0-0x1c7ac79:")
  })

  it("returns null when no app is in front", () => {
    expect(readFrontmostApp(() => "\n")).toBeNull()
  })

  it("names the apps that a check must keep out of the front", () => {
    const app = (name: string, bundlePath: string, executablePath: string) => ({ name, bundlePath, executablePath })
    expect(looksLikeXEditorApp(app("Electron", "/repo/node_modules/electron/dist/Electron.app", "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"))).toBe(true)
    expect(looksLikeXEditorApp(app("x-editor", "/Applications/x-editor.app", "/Applications/x-editor.app/Contents/MacOS/x-editor"))).toBe(true)
    expect(looksLikeXEditorApp(app("Arc", "/Applications/Arc.app", "/Applications/Arc.app/Contents/MacOS/Arc"))).toBe(false)
    expect(looksLikeXEditorApp(null)).toBe(false)
  })

  it("samples at once, keeps sampling, and stops", async () => {
    const seen: Array<string | null> = []
    const apps: Array<FrontmostApp | null> = [
      { name: "Arc", pid: 1, bundlePath: "", executablePath: "", type: "Foreground" },
      null,
      { name: "Terminal", pid: 2, bundlePath: "", executablePath: "", type: "Foreground" },
    ]
    let index = 0
    const sampler = startSampling(
      5,
      (app) => seen.push(app?.name ?? null),
      () => apps[Math.min(index++, apps.length - 1)] ?? null,
    )
    expect(seen).toEqual(["Arc"])
    await new Promise((resolve) => setTimeout(resolve, 60))
    sampler.stop()
    const count = seen.length
    expect(count).toBeGreaterThanOrEqual(3)
    expect(seen.slice(0, 3)).toEqual(["Arc", null, "Terminal"])
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(seen.length).toBe(count)
  })

  it("keeps sampling after a failed read", async () => {
    let calls = 0
    const seen: string[] = []
    const sampler = startSampling(
      5,
      (app) => seen.push(app?.name ?? "none"),
      () => {
        calls += 1
        if (calls === 2) throw new Error("lsappinfo failed")
        return { name: "Arc", pid: 1, bundlePath: "", executablePath: "", type: "Foreground" }
      },
    )
    await new Promise((resolve) => setTimeout(resolve, 60))
    sampler.stop()
    expect(calls).toBeGreaterThanOrEqual(3)
    expect(seen.length).toBe(calls - 1)
  })
})

describe("install restart (scripts/lib/install-core.mjs)", () => {
  const macPlan = installPlan({ unameS: "Darwin", dest: null })
  const linuxPlan = installPlan({ unameS: "Linux", dest: null })

  it("starts the app on macOS with open -g, so it stays in the background", () => {
    if (!macPlan) throw new Error("no plan")
    const script = buildStartScript({ plan: macPlan, guiExports: "" })
    expect(script).toContain("open -g ")
    expect(script).toContain("|| exit 70")
    // The old command (open without -g) must be gone.
    expect(script).not.toMatch(/(^|\n)open (?!-g)/)
  })

  it("passes the start flag of the app after --args on macOS (unit 35A)", () => {
    if (!macPlan) throw new Error("no plan")
    const script = buildStartScript({ plan: macPlan, guiExports: "" })
    expect(script).toContain(` --args ${QUIET_START_FLAG} || exit 70`)
    // The app path comes before --args, so `open` reads the flag as an argument of the app.
    expect(script.indexOf(macPlan.targetExpr)).toBeLessThan(script.indexOf("--args"))
  })

  it("keeps the Ubuntu start command with no flag (unit 35A)", () => {
    if (!linuxPlan) throw new Error("no plan")
    expect(buildStartScript({ plan: linuxPlan, guiExports: "" })).not.toContain(QUIET_START_FLAG)
  })

  it("starts the app on Ubuntu as before, with setsid and no open", () => {
    if (!linuxPlan) throw new Error("no plan")
    const script = buildStartScript({ plan: linuxPlan, guiExports: "export DISPLAY=':0'" })
    expect(script).toContain("setsid ")
    expect(script).not.toMatch(/(^|\n)open /)
  })

  it("keeps the probe lines after the start", () => {
    if (!macPlan) throw new Error("no plan")
    const lines = buildStartScript({ plan: macPlan, guiExports: "" }).split("\n")
    expect(lines[1]).toBe("sleep 5")
    expect(lines.length).toBeGreaterThan(2)
  })

  it("sets the test switch for the launch check on both platforms", () => {
    if (!macPlan || !linuxPlan) throw new Error("no plan")
    for (const plan of [macPlan, linuxPlan]) {
      const script = buildLaunchCheckScript({ plan, tmp: "/tmp/x-editor-install.abc", guiExports: "" })
      expect(script).toContain(`export ${APP_SWITCH_NAME}=1`)
    }
  })
})
