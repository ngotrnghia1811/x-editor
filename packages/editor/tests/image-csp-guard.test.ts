import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Unit 36B: the desktop window allows `data:` images and no `blob:` images.
// The first crop run of the desktop check opened no crop box because the
// picture loaded from a `blob:` address. These tests keep the image code on
// the `data:` rule.

const IMAGES_DIR = path.resolve(import.meta.dirname, "../src/images")
const WINDOW_FILE = path.resolve(import.meta.dirname, "../../desktop/src/main/create-window.ts")

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

describe("picture loading and the desktop Content-Security-Policy", () => {
  it("the policy of the desktop window lists data: but not blob: for images", () => {
    const source = readFileSync(WINDOW_FILE, "utf-8")
    const line = source.split("\n").find((entry) => entry.includes("img-src"))
    expect(line).toBeDefined()
    expect(line).toContain("data:")
    expect(line).not.toContain("blob:")
  })

  it("no file of the images folder makes a blob: address", () => {
    const offenders = readdirSync(IMAGES_DIR)
      .filter((name) => name.endsWith(".ts"))
      .filter((name) => stripComments(readFileSync(path.join(IMAGES_DIR, name), "utf-8")).includes("createObjectURL"))
    expect(offenders).toEqual([])
  })
})
