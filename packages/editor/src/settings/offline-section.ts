import type { OfflineStatus } from "../offline/offline-status"
import { offlineStatusView } from "../offline/offline-status"
import type { ReplicationStatus } from "../offline/replication-queue"
import type { SettingsSection } from "./settings-registry"

// Unit 26A: the "Offline copy" section of Settings. It shows the same count
// and the same state as the line below the document list
// (`offline/offline-status.ts`), and the sentence that the line shows only
// as a tooltip.

export const OFFLINE_SECTION_ID = "offline"

export interface OfflineSectionText {
  // The count, or the reason that no count shows.
  summary: string
  detail: string
}

// Pure, for `tests/settings-sections.test.ts`. The sidebar line hides with
// no hub address and with no document. This section names the reason.
export function offlineSectionText(current: { status: ReplicationStatus; hubConfigured: boolean } | null): OfflineSectionText {
  if (current === null) return { summary: "The offline copy has not started yet.", detail: "" }
  const view = offlineStatusView(current.status, current.hubConfigured)
  if (view.text !== null) return { summary: view.text, detail: view.detail }
  if (!current.hubConfigured) {
    return { summary: "No hub address is set. Every document stays on this machine only.", detail: "" }
  }
  return { summary: "No documents yet.", detail: view.detail }
}

export function createOfflineSection(offlineStatus: OfflineStatus): SettingsSection {
  const root = document.createElement("div")
  root.className = "x-settings-offline"

  const summary = document.createElement("p")
  summary.className = "x-settings-offline-summary"

  const detail = document.createElement("p")
  detail.className = "x-settings-note"

  root.append(summary, detail)

  function paint(): void {
    const current = offlineStatus.current()
    const text = offlineSectionText(current)
    summary.textContent = text.summary
    detail.textContent = text.detail
    detail.hidden = text.detail.length === 0
    // The same values as the sidebar line, for the browser checks.
    root.dataset["state"] = current ? offlineStatusView(current.status, current.hubConfigured).state : ""
    root.dataset["available"] = current ? String(current.status.available) : ""
    root.dataset["total"] = current ? String(current.status.total) : ""
  }

  offlineStatus.subscribe(paint)
  paint()

  return { id: OFFLINE_SECTION_ID, label: "Offline copy", render: () => root, onShow: paint }
}
