import type { ConnectionState } from "@x-editor/sync"
import { aboutLines } from "../about/about"
import type { SettingsSection } from "./settings-registry"

// Unit 26A: the "About" section of Settings, with the version and the hub
// state. The palette command "About x-editor" opens Settings here.

export const ABOUT_SECTION_ID = "about"

export interface AboutSectionOptions {
  version: string
  hubUrl(): string | null
  state(): ConnectionState
  // Runs the callback after each change of the connection state. Returns
  // the unsubscribe function.
  subscribe(callback: () => void): () => void
}

export function createAboutSection(options: AboutSectionOptions): SettingsSection {
  const root = document.createElement("div")
  root.className = "x-settings-about"

  const version = document.createElement("p")
  version.className = "x-settings-about-version"
  const hub = document.createElement("p")
  hub.className = "x-settings-about-hub"
  root.append(version, hub)

  function paint(): void {
    const [versionLine = "", hubLine = ""] = aboutLines({ version: options.version, hubUrl: options.hubUrl(), state: options.state() })
    version.textContent = versionLine
    hub.textContent = hubLine
  }

  options.subscribe(paint)
  paint()

  return { id: ABOUT_SECTION_ID, label: "About", render: () => root, onShow: paint }
}
