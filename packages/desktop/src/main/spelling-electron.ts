import { app, clipboard, Menu, session, type BrowserWindow, type MenuItemConstructorOptions } from "electron"
import { IPC_MENU_CONTEXT_COMMAND, IPC_SPELLING_GET_STATE, IPC_SPELLING_SET_ENABLED, IPC_SPELLING_SET_LANGUAGE } from "../shared/ipc-channels"
import { buildContextMenuTemplate, templateLabels, type ContextMenuFacts } from "./context-menu"
import { openExternalIfSafe } from "./create-window"
import { isLanguageCode, languagesToApply, loadSpellingSettings, saveSpellingSettings, type SpellingSettings } from "./spelling-settings"
import { handleTrusted } from "./trusted-ipc"

// Unit 28D, D2: the spellchecker and the right-click menu of the desktop
// app. `./context-menu.ts` holds the menu, `./spelling-settings.ts` the
// saved settings.
//
// The spellchecker of Chromium is on by default in Electron
// (`webPreferences.spellcheck`). On macOS it uses the spellchecker of the
// system. On Linux, Electron downloads a Hunspell dictionary for each
// language from a Google address the first time, and keeps it in the user
// data folder. Electron cannot read the `.aff` and `.dic` files of the
// system, so x-editor allows that download. "Spelling: Off" in Settings
// stops the spellchecker.

// What the Spelling section of Settings shows. The shape must match
// `packages/editor/src/spelling/host-spelling-bridge.ts`.
export interface SpellingState {
  enabled: boolean
  language: string | null
  // The languages that Electron has a dictionary for, on Linux. Empty on
  // macOS, where the system decides.
  languages: string[]
  // The languages that the spellchecker uses now.
  active: string[]
  platform: NodeJS.Platform
}

// The command that the page runs for a menu item. The shape must match
// `packages/editor/src/spelling/host-spelling-bridge.ts`.
export type ContextMenuCommand = { kind: "paste-plain-text" } | { kind: "open-document-link"; id: string }

// `scripts/verify-desktop.mjs` sets this. The menu then does not show, and
// the last template waits in `globalThis.__xEditorLastContextMenu` for the
// check, because a native menu on the screen blocks the test run.
const TEST_MENU = process.env["X_EDITOR_TEST_CONTEXT_MENU"] === "1"

function applySettings(settings: SpellingSettings): void {
  const target = session.defaultSession
  target.setSpellCheckerEnabled(settings.enabled)
  if (process.platform !== "darwin") {
    const languages = languagesToApply(settings, target.availableSpellCheckerLanguages)
    if (languages !== null) target.setSpellCheckerLanguages(languages)
  }
}

function readState(settings: SpellingSettings): SpellingState {
  const target = session.defaultSession
  const linux = process.platform !== "darwin"
  return {
    enabled: target.isSpellCheckerEnabled(),
    language: settings.language,
    languages: linux ? [...target.availableSpellCheckerLanguages] : [],
    active: linux ? target.getSpellCheckerLanguages() : [],
    platform: process.platform,
  }
}

// Must run after `app` is ready.
export function startSpelling(getWindow: () => BrowserWindow | null): { watchWindow(window: BrowserWindow): void } {
  const userDataDir = app.getPath("userData")
  let settings = loadSpellingSettings(userDataDir)
  applySettings(settings)

  const refused = "x-editor refused a spelling request from a frame that is not the app page."
  handleTrusted(IPC_SPELLING_GET_STATE, getWindow, refused, (): SpellingState => readState(settings))
  handleTrusted(IPC_SPELLING_SET_ENABLED, getWindow, refused, (_event, enabled: unknown): SpellingState => {
    if (typeof enabled !== "boolean") return readState(settings)
    settings = { ...settings, enabled }
    saveSpellingSettings(userDataDir, settings)
    applySettings(settings)
    return readState(settings)
  })
  handleTrusted(IPC_SPELLING_SET_LANGUAGE, getWindow, refused, (_event, language: unknown): SpellingState => {
    if (language !== null && !isLanguageCode(language)) return readState(settings)
    if (language !== null && !session.defaultSession.availableSpellCheckerLanguages.includes(language)) return readState(settings)
    settings = { ...settings, language }
    saveSpellingSettings(userDataDir, settings)
    applySettings(settings)
    return readState(settings)
  })

  return {
    watchWindow(window: BrowserWindow): void {
      const contents = window.webContents
      const sendCommand = (command: ContextMenuCommand): void => {
        if (!contents.isDestroyed()) contents.send(IPC_MENU_CONTEXT_COMMAND, command)
      }
      contents.on("context-menu", (_event, params) => {
        const facts: ContextMenuFacts = {
          misspelledWord: params.misspelledWord,
          dictionarySuggestions: params.dictionarySuggestions,
          isEditable: params.isEditable,
          selectionText: params.selectionText,
          linkURL: params.linkURL,
          editFlags: params.editFlags,
        }
        const template: MenuItemConstructorOptions[] = buildContextMenuTemplate(facts, {
          replaceMisspelling: (word) => contents.replaceMisspelling(word),
          addToDictionary: (word) => {
            session.defaultSession.addWordToSpellCheckerDictionary(word)
          },
          pastePlainText: () => sendCommand({ kind: "paste-plain-text" }),
          openExternalLink: (url) => openExternalIfSafe(url),
          openDocumentLink: (id) => sendCommand({ kind: "open-document-link", id }),
          copyText: (text) => {
            void clipboard.writeText(text)
          },
        })
        if (TEST_MENU) {
          ;(globalThis as Record<string, unknown>)["__xEditorLastContextMenu"] = { facts, labels: templateLabels(template), template }
          return
        }
        if (template.length === 0) return
        Menu.buildFromTemplate(template).popup({ window })
      })
    },
  }
}
