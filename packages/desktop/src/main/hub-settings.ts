import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

// Section 2.1 of the brief (round 16): the "Act as hub" toggle persists
// across restarts, stored in Electron's `userData` directory as JSON.
// Default is OFF, because only one of the 3 machines this project
// serves must be the hub at a time (ADR Decision 1).
export interface HubSettings {
  actAsHub: boolean
}

export const DEFAULT_HUB_SETTINGS: HubSettings = { actAsHub: false }

const SETTINGS_FILE_NAME = "hub-settings.json"

export function hubSettingsFilePath(userDataDir: string): string {
  return path.join(userDataDir, SETTINGS_FILE_NAME)
}

function isHubSettings(value: unknown): value is HubSettings {
  return typeof value === "object" && value !== null && typeof (value as Record<string, unknown>)["actAsHub"] === "boolean"
}

// Never throws. A missing file (first launch), a corrupt file (a crash
// mid-write, or hand editing), or a file that no longer matches this
// shape (an older or newer build) all fall back to `DEFAULT_HUB_SETTINGS`
// instead of stopping the application from starting.
export function loadHubSettings(userDataDir: string): HubSettings {
  try {
    const raw = readFileSync(hubSettingsFilePath(userDataDir), "utf-8")
    const parsed: unknown = JSON.parse(raw)
    return isHubSettings(parsed) ? parsed : DEFAULT_HUB_SETTINGS
  } catch {
    return DEFAULT_HUB_SETTINGS
  }
}

export function saveHubSettings(userDataDir: string, settings: HubSettings): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(hubSettingsFilePath(userDataDir), `${JSON.stringify(settings, null, 2)}\n`, "utf-8")
}
