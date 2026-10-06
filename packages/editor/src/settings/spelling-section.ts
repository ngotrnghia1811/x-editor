import { readSpellingState, type HostSpellingBridge, type SpellingState } from "../spelling/host-spelling-bridge"
import type { SettingsSection } from "./settings-registry"

// Unit 28D, D2: the "Spelling" section of Settings, in the desktop app only.
// - Spelling: On or Off, On by default, for this machine.
// - On Linux, the language of the dictionary, from the languages that
//   Electron has a dictionary for. macOS uses the spellchecker of the
//   system, which follows the languages of macOS.
// The main process keeps both values (`packages/desktop/src/main/spelling-settings.ts`).

export const SPELLING_SECTION_ID = "spelling"

// The value of the language list for the language that Electron picks.
const SYSTEM_LANGUAGE_VALUE = ""

export interface SpellingSetting {
  // The last state of the main process, or null before the first answer.
  current(): SpellingState | null
  setEnabled(enabled: boolean): Promise<void>
  setLanguage(language: string | null): Promise<void>
  subscribe(listener: () => void): () => void
}

export function createSpellingSetting(bridge: HostSpellingBridge): SpellingSetting {
  let state: SpellingState | null = null
  const listeners = new Set<() => void>()
  const take = (value: unknown): void => {
    const next = readSpellingState(value)
    if (next === null) return
    state = next
    for (const listener of listeners) listener()
  }
  void bridge.getState().then(take, (error: unknown) => console.error(`[x-editor] could not read the spelling state: ${String(error)}`))
  return {
    current: () => state,
    async setEnabled(enabled): Promise<void> {
      take(await bridge.setEnabled(enabled))
    },
    async setLanguage(language): Promise<void> {
      take(await bridge.setLanguage(language))
    },
    subscribe(listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// The text of the note below the rows. Pure, for `tests/settings-sections.test.ts`.
export function spellingNote(state: SpellingState | null): string {
  if (state === null) return "Reading the spelling state of this machine."
  const first = "Spelling applies to this machine only. Right-click a word with a red line for suggestions. Code, inline code, and the Markdown source show no red lines."
  if (state.platform === "darwin") return `${first} macOS checks the spelling in the languages of System Settings, Keyboard, Text Input.`
  return `${first} On Linux, the app downloads the dictionary of a language from Google the first time it uses the language, and keeps it on this machine.`
}

export function createSpellingSection(setting: SpellingSetting): SettingsSection {
  const root = document.createElement("div")
  root.className = "x-settings-spelling"

  const row = document.createElement("div")
  row.className = "x-settings-row"
  const label = document.createElement("label")
  label.className = "x-settings-label"
  label.htmlFor = "x-settings-spelling-enabled"
  label.textContent = "Spelling"
  const select = document.createElement("select")
  select.className = "x-settings-select x-settings-spelling-enabled"
  select.id = "x-settings-spelling-enabled"
  for (const [value, text] of [
    ["on", "On"],
    ["off", "Off"],
  ] as const) {
    const option = document.createElement("option")
    option.value = value
    option.textContent = text
    select.appendChild(option)
  }
  row.append(label, select)

  const languageRow = document.createElement("div")
  languageRow.className = "x-settings-row x-settings-spelling-language-row"
  const languageLabel = document.createElement("label")
  languageLabel.className = "x-settings-label"
  languageLabel.htmlFor = "x-settings-spelling-language"
  languageLabel.textContent = "Language"
  const languageSelect = document.createElement("select")
  languageSelect.className = "x-settings-select x-settings-spelling-language"
  languageSelect.id = "x-settings-spelling-language"
  languageRow.append(languageLabel, languageSelect)

  const note = document.createElement("p")
  note.className = "x-settings-note"

  root.append(row, languageRow, note)

  function paint(): void {
    const state = setting.current()
    select.disabled = state === null
    select.value = state?.enabled === false ? "off" : "on"
    const linux = state !== null && state.platform !== "darwin"
    languageRow.hidden = !linux
    // WHY the style too: the rule of `.x-settings-row` sets `display`, which
    // wins over the `hidden` attribute.
    languageRow.style.display = linux ? "" : "none"
    if (linux) {
      const values = [SYSTEM_LANGUAGE_VALUE, ...state.languages]
      const current = [...languageSelect.options].map((option) => option.value)
      if (current.join("\n") !== values.join("\n")) {
        languageSelect.replaceChildren(
          ...values.map((value) => {
            const option = document.createElement("option")
            option.value = value
            option.textContent = value === SYSTEM_LANGUAGE_VALUE ? `Language of the system${state.active.length > 0 ? ` (${state.active.join(", ")})` : ""}` : value
            return option
          }),
        )
      }
      languageSelect.value = state.language ?? SYSTEM_LANGUAGE_VALUE
      languageSelect.disabled = !state.enabled
    }
    note.textContent = spellingNote(state)
    root.dataset["enabled"] = state === null ? "" : String(state.enabled)
  }

  select.addEventListener("change", () => {
    void setting.setEnabled(select.value === "on")
  })
  languageSelect.addEventListener("change", () => {
    void setting.setLanguage(languageSelect.value === SYSTEM_LANGUAGE_VALUE ? null : languageSelect.value)
  })
  setting.subscribe(paint)
  paint()

  return { id: SPELLING_SECTION_ID, label: "Spelling", render: () => root, onShow: paint }
}
