import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

// Unit 28D, D2: the "Spelling" settings of this machine, in Electron's
// `userData` folder as JSON, the same way as `./hub-settings.ts`.
// - `enabled`: the red lines and the suggestions of the right-click menu.
//   On by default, as the user chose.
// - `language`: the dictionary on Linux, one of
//   `session.availableSpellCheckerLanguages`, or null for the language that
//   Electron picks from the locale of the system. macOS uses the
//   spellchecker of the system, which follows the languages of macOS, so
//   the value has no effect there.
export interface SpellingSettings {
  enabled: boolean
  language: string | null
}

export const DEFAULT_SPELLING_SETTINGS: SpellingSettings = { enabled: true, language: null }

const SETTINGS_FILE_NAME = "spelling-settings.json"

// A language code of Chromium, for example "en-US" or "de".
const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

export function spellingSettingsFilePath(userDataDir: string): string {
  return path.join(userDataDir, SETTINGS_FILE_NAME)
}

export function isLanguageCode(value: unknown): value is string {
  return typeof value === "string" && value.length <= 32 && LANGUAGE_PATTERN.test(value)
}

function normalize(value: unknown): SpellingSettings {
  if (typeof value !== "object" || value === null) return DEFAULT_SPELLING_SETTINGS
  const record = value as Record<string, unknown>
  return {
    enabled: typeof record["enabled"] === "boolean" ? record["enabled"] : DEFAULT_SPELLING_SETTINGS.enabled,
    language: isLanguageCode(record["language"]) ? record["language"] : null,
  }
}

// Never throws. A missing or broken file gives the defaults.
export function loadSpellingSettings(userDataDir: string): SpellingSettings {
  try {
    return normalize(JSON.parse(readFileSync(spellingSettingsFilePath(userDataDir), "utf-8")))
  } catch {
    return DEFAULT_SPELLING_SETTINGS
  }
}

export function saveSpellingSettings(userDataDir: string, settings: SpellingSettings): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(spellingSettingsFilePath(userDataDir), `${JSON.stringify(normalize(settings), null, 2)}\n`, "utf-8")
}

// The languages to give `session.setSpellCheckerLanguages` on Linux: the
// saved language when Electron has a dictionary for it, else null (keep the
// language of Electron).
export function languagesToApply(settings: SpellingSettings, available: readonly string[]): string[] | null {
  if (settings.language === null) return null
  return available.includes(settings.language) ? [settings.language] : null
}
