import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Unit 36B: the desktop window allows `data:` images and no `blob:` images.
// The first crop run of the desktop check opened no crop box because the
// picture loaded from a `blob:` address. These tests keep the image code on
// the `data:` rule.

const IMAGES_DIR = path.resolve(import.meta.dirname, "../src/images")
// Unit 37D: the policy moved to a pure module of the desktop package.
const WINDOW_FILE = path.resolve(import.meta.dirname, "../../desktop/src/main/window-csp.ts")

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

describe("picture loading and the desktop Content-Security-Policy", () => {
  it("the policy of the desktop window lists data: but not blob: for images", () => {
    const source = readFileSync(WINDOW_FILE, "utf-8")
    const line = source.split("\n").find((entry) => entry.includes("img-src"))
    expect(line).toBeDefined()
    expect(line).toContain("data:")
    expect(line).not.toContain("blob:")
  })

  // Unit 37D, Q-A 28.1: a remote picture needs `https:` in the image source.
  it("the policy lists https: but not http: for images", () => {
    const source = readFileSync(WINDOW_FILE, "utf-8")
    const line = source.split("\n").find((entry) => entry.includes("img-src"))
    expect(line).toContain(" https:")
    expect(line).not.toContain("http:")
  })

  it("no file of the images folder makes a blob: address", () => {
    const offenders = readdirSync(IMAGES_DIR)
      .filter((name) => name.endsWith(".ts"))
      .filter((name) => stripComments(readFileSync(path.join(IMAGES_DIR, name), "utf-8")).includes("createObjectURL"))
    expect(offenders).toEqual([])
  })
})
