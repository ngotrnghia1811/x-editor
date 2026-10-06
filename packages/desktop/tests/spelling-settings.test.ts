import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { DEFAULT_SPELLING_SETTINGS, isLanguageCode, languagesToApply, loadSpellingSettings, saveSpellingSettings, spellingSettingsFilePath } from "../src/main/spelling-settings"

// Unit 28D, D2: the Spelling settings of this machine (`src/main/spelling-settings.ts`).

describe("spelling settings (unit 28D)", () => {
  let folder = ""
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), "x-editor-spelling-test-"))
  })
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true })
  })

  it("is on by default, with the language of Electron", () => {
    expect(DEFAULT_SPELLING_SETTINGS).toEqual({ enabled: true, language: null })
    expect(loadSpellingSettings(folder)).toEqual(DEFAULT_SPELLING_SETTINGS)
  })

  it("keeps a saved value across a load", async () => {
    saveSpellingSettings(folder, { enabled: false, language: "de-DE" })
    expect(loadSpellingSettings(folder)).toEqual({ enabled: false, language: "de-DE" })
    expect(JSON.parse(await readFile(spellingSettingsFilePath(folder), "utf-8"))).toEqual({ enabled: false, language: "de-DE" })
  })

  it("gives the defaults for a broken file, and drops a value of the wrong type", async () => {
    await writeFile(spellingSettingsFilePath(folder), "{ not json")
    expect(loadSpellingSettings(folder)).toEqual(DEFAULT_SPELLING_SETTINGS)
    await writeFile(spellingSettingsFilePath(folder), JSON.stringify({ enabled: "no", language: "../../x" }))
    expect(loadSpellingSettings(folder)).toEqual(DEFAULT_SPELLING_SETTINGS)
  })

  it("accepts a language code of Chromium only", () => {
    expect(isLanguageCode("en-US")).toBe(true)
    expect(isLanguageCode("pt-BR")).toBe(true)
    expect(isLanguageCode("de")).toBe(true)
    expect(isLanguageCode("EN")).toBe(false)
    expect(isLanguageCode("en US")).toBe(false)
    expect(isLanguageCode(7)).toBe(false)
  })

  it("applies the saved language only when Electron has its dictionary", () => {
    expect(languagesToApply({ enabled: true, language: null }, ["en-US"])).toBeNull()
    expect(languagesToApply({ enabled: true, language: "de-DE" }, ["en-US", "de-DE"])).toEqual(["de-DE"])
    expect(languagesToApply({ enabled: true, language: "xx" }, ["en-US"])).toBeNull()
  })
})
