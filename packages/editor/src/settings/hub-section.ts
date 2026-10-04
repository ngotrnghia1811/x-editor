import type { SettingsSection } from "./settings-registry"

// Unit 26A: the "Hub connection" section of Settings. The hub controls
// belong to the open document, because each document has its own sync
// client (`workspace/document-session.ts`). Each session builds its
// controls (`collab/connection-panel.ts`), and `main.ts` attaches them here
// after each document switch.

export const HUB_SECTION_ID = "hub"

export interface HubSection {
  section: SettingsSection
  // Shows the hub controls of the open document, or a note when no
  // document is open.
  attach(controls: HTMLElement | null): void
}

export function createHubSection(): HubSection {
  const root = document.createElement("div")
  root.className = "x-settings-hub"

  const empty = document.createElement("p")
  empty.className = "x-settings-note"
  empty.textContent = "No document is open. The hub controls show when a document opens."

  root.appendChild(empty)

  return {
    section: { id: HUB_SECTION_ID, label: "Hub connection", render: () => root },
    attach(controls): void {
      root.replaceChildren(controls ?? empty)
    },
  }
}
