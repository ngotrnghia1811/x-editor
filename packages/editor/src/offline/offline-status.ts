import { TYPING_IDLE_MS, type ReplicationStatus } from "./replication-queue"

// Unit 24C, S1: one quiet line below the document list that says how many
// documents this machine can show with no hub. The line has no live region,
// because a first pass changes the count once per document, and a screen
// reader would read each change.

export type OfflineStatusState = "paused" | "copying" | "idle"

export interface OfflineStatusView {
  // `null` hides the line.
  text: string | null
  detail: string
  state: OfflineStatusState
}

// Pure, for `tests/offline-status.test.ts`. WHY hidden with no hub address:
// with no hub, every document already lives on this machine only, so a
// count adds nothing.
export function offlineStatusView(status: ReplicationStatus, hubConfigured: boolean): OfflineStatusView {
  const state: OfflineStatusState = status.paused && status.pending > 0 ? "paused" : status.pending > 0 ? "copying" : "idle"
  const detail =
    state === "paused"
      ? `Copying pauses while you type, and goes on after ${TYPING_IDLE_MS / 1000} seconds with no typing.`
      : state === "copying"
        ? "Copying the other documents to this machine in the background."
        : "This machine keeps a copy of each document that it could reach."
  if (!hubConfigured || status.total === 0) return { text: null, detail, state }
  const noun = status.total === 1 ? "document" : "documents"
  const text =
    status.available === status.total
      ? status.total === 1
        ? "1 document available offline"
        : `All ${status.total} documents available offline`
      : `${status.available} of ${status.total} ${noun} available offline`
  return { text, detail, state }
}

export interface OfflineStatus {
  element: HTMLElement
  update(status: ReplicationStatus, hubConfigured: boolean): void
}

export function createOfflineStatus(): OfflineStatus {
  const element = document.createElement("p")
  element.className = "x-sidebar-offline"
  element.hidden = true

  return {
    element,
    update(status, hubConfigured): void {
      const view = offlineStatusView(status, hubConfigured)
      element.hidden = view.text === null
      element.textContent = view.text ?? ""
      element.title = view.detail
      // The desktop and browser checks read these.
      element.dataset["state"] = view.state
      element.dataset["available"] = String(status.available)
      element.dataset["total"] = String(status.total)
      element.dataset["pending"] = String(status.pending)
    },
  }
}
