import { readChooseAnswer, readFolderStatus, readRevealAnswer, type FolderStatus, type HostFolderBridge } from "../folder-link/host-folder-bridge"
import { readBackupFolder, readRevealAnswer as readOpenedRevealAnswer, type HostOpenedBridge } from "../opened/host-opened-bridge"
import { revealLabelFor } from "../sidebar/row-menu-logic"
import type { SettingsSection } from "./settings-registry"

// Unit 34C-1: the "Folder" section of Settings, in the desktop app only. A
// browser tab and the iPad web app have no bridge, and `main.ts` registers
// no section there, the rule of the Spelling section.
// - The path of the linked folder, with Change... and Show in Finder.
// - The error of a folder that is gone.
// - The files that x-editor did not write, because another app changed
//   them (Q-A 9.2).
// - Unit 34D: the folder of the backups of opened files, with Show in
//   Finder (Q-A 18.2). WHY here and not in the row menu of an Opened row:
//   the folder holds the backups of every opened file, so it has one fixed
//   place that the user finds also after a Close of the row.

export const FOLDER_SECTION_ID = "folder"

export interface FolderSetting {
  current(): FolderStatus | null
  // Opens the folder picker. Resolves true when the user picked a folder.
  choose(): Promise<boolean>
  // Opens the linked folder in Finder. Resolves the message of a failure,
  // or null.
  revealRoot(): Promise<string | null>
  subscribe(listener: () => void): () => void
}

// Unit 34D, Q-A 18.2 "Add a backup": the folder where x-editor keeps a copy
// of each opened file before its first save.
export interface OpenedBackupSetting {
  // The path of the folder, or null when the main process did not answer.
  folder(): Promise<string | null>
  // Opens the folder in Finder. Resolves the message of a failure, or null.
  reveal(): Promise<string | null>
}

export function createOpenedBackupSetting(bridge: Pick<HostOpenedBridge, "backupFolder" | "revealBackupFolder">): OpenedBackupSetting {
  return {
    folder: async () => readBackupFolder(await bridge.backupFolder()),
    async reveal(): Promise<string | null> {
      const answer = readOpenedRevealAnswer(await bridge.revealBackupFolder())
      return answer.ok ? null : answer.message
    },
  }
}

export const BACKUP_NOTE = [
  "x-editor keeps a copy of each file that you open from Finder in this folder.",
  "It makes the copy before its first save of the file, so the original bytes stay.",
  "x-editor never deletes these copies.",
].join(" ")

export function createFolderSetting(bridge: HostFolderBridge, onChanged: () => void): FolderSetting {
  let status: FolderStatus | null = null
  const listeners = new Set<() => void>()
  const take = (value: FolderStatus | null): void => {
    if (value === null) return
    status = value
    for (const listener of listeners) listener()
  }
  bridge.onStatus((value) => take(readFolderStatus(value)))
  void bridge.getStatus().then(
    (value) => take(readFolderStatus(value)),
    (error: unknown) => console.error(`[x-editor] could not read the folder state: ${String(error)}`),
  )
  return {
    current: () => status,
    async choose(): Promise<boolean> {
      const answer = readChooseAnswer(await bridge.choose())
      take(answer.status)
      if (answer.changed) onChanged()
      return answer.changed
    },
    async revealRoot(): Promise<string | null> {
      const answer = readRevealAnswer(await bridge.reveal({ kind: "root" }))
      return answer.ok ? null : answer.message
    },
    subscribe(listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// The text below the buttons. Pure, for `tests/folder-section.test.ts`.
export function folderNote(status: FolderStatus | null): string {
  if (status === null) return "Reading the folder of this machine."
  if (status.state === "none") return "No folder is linked on this machine. Choose one with Change..."
  return [
    "x-editor writes your documents as files on disk into this sync folder. Each document is one Markdown file (.md).",
    "Each group is one subfolder. Each machine writes its own folder, with the same text as Export Markdown.",
    "Changes that you make in Finder or in another app come back into x-editor: new files and folders, renames, moves, deletes, and edits.",
    "An edit merges into the document. A file that x-editor cannot take stays as it is, and shows below.",
  ].join(" ")
}

export function skippedHeading(count: number): string {
  return count === 1 ? "1 file is left alone" : `${count} files are left alone`
}

function button(text: string, className: string): HTMLButtonElement {
  const element = document.createElement("button")
  element.type = "button"
  element.className = `x-settings-button ${className}`
  element.textContent = text
  return element
}

// The backup part of the section: the path, Show in Finder, a note, and the
// message of a failed click.
// WHY rows and no wrapper: Settings search reads the rows of a section
// one by one (`settings-search.ts`).
function createBackupPart(backups: OpenedBackupSetting): { elements: HTMLElement[]; paint: (platform: string) => void } {
  const row = document.createElement("div")
  row.className = "x-settings-row x-settings-folder-row"
  const label = document.createElement("span")
  label.className = "x-settings-label"
  label.textContent = "Backups"
  const pathText = document.createElement("code")
  pathText.className = "x-settings-folder-backup-path"
  pathText.textContent = "Reading the backup folder."
  row.append(label, pathText)
  const actions = document.createElement("div")
  actions.className = "x-settings-row x-settings-folder-actions"
  const reveal = button("Show in Finder", "x-settings-folder-backup-reveal")
  actions.append(reveal)
  const note = document.createElement("p")
  note.className = "x-settings-note x-settings-folder-backup-note"
  note.textContent = BACKUP_NOTE
  const message = document.createElement("p")
  message.className = "x-settings-note x-settings-folder-backup-message"
  message.setAttribute("aria-live", "polite")

  void backups.folder().then(
    (folder) => {
      pathText.textContent = folder ?? "x-editor cannot read the backup folder."
    },
    (failure: unknown) => {
      pathText.textContent = "x-editor cannot read the backup folder."
      console.error(`[x-editor] could not read the backup folder: ${String(failure)}`)
    },
  )
  reveal.addEventListener("click", () => {
    message.textContent = ""
    backups.reveal().then(
      (failure) => {
        if (failure !== null) message.textContent = failure
      },
      (failure: unknown) => {
        message.textContent = failure instanceof Error ? failure.message : String(failure)
      },
    )
  })
  return {
    elements: [row, actions, note, message],
    paint: (platform) => {
      reveal.textContent = revealLabelFor(platform)
    },
  }
}

export function createFolderSection(setting: FolderSetting, backups: OpenedBackupSetting | null = null): SettingsSection {
  const root = document.createElement("div")
  root.className = "x-settings-folder"

  const pathRow = document.createElement("div")
  pathRow.className = "x-settings-row x-settings-folder-row"
  const label = document.createElement("span")
  label.className = "x-settings-label"
  label.textContent = "Folder"
  const pathText = document.createElement("code")
  pathText.className = "x-settings-folder-path"
  pathRow.append(label, pathText)

  const actions = document.createElement("div")
  actions.className = "x-settings-row x-settings-folder-actions"
  const change = button("Change...", "x-settings-folder-change")
  const reveal = button("Show in Finder", "x-settings-folder-reveal")
  actions.append(change, reveal)

  const error = document.createElement("p")
  error.className = "x-settings-note x-settings-folder-error"
  error.setAttribute("role", "alert")
  // WHY its own line: a message of a click (a failed Change...) must not
  // hide the state of the folder.
  const message = document.createElement("p")
  message.className = "x-settings-note x-settings-folder-message"
  message.setAttribute("aria-live", "polite")

  const note = document.createElement("p")
  note.className = "x-settings-note x-settings-folder-note"

  const skippedTitle = document.createElement("p")
  skippedTitle.className = "x-settings-note x-settings-folder-skipped-title"
  skippedTitle.dataset["settingsSearch"] = "text"
  const skippedList = document.createElement("ul")
  skippedList.className = "x-settings-folder-skipped"
  skippedList.dataset["settingsSearch"] = "text"

  root.append(pathRow, actions, error, message, note, skippedTitle, skippedList)
  const backupPart = backups ? createBackupPart(backups) : null
  if (backupPart) root.append(...backupPart.elements)

  function paint(): void {
    const status = setting.current()
    backupPart?.paint(status?.platform ?? "")
    pathText.textContent = status?.root ?? "No folder"
    reveal.textContent = revealLabelFor(status?.platform ?? "")
    reveal.disabled = status?.state !== "linked"
    change.disabled = status === null
    error.textContent = status?.error ?? ""
    error.hidden = !status?.error
    note.textContent = folderNote(status)
    const skipped = status?.skipped ?? []
    skippedTitle.hidden = skipped.length === 0
    skippedTitle.textContent = skippedHeading(skipped.length)
    skippedList.hidden = skipped.length === 0
    skippedList.replaceChildren(
      ...skipped.map((file) => {
        const item = document.createElement("li")
        const name = document.createElement("code")
        name.textContent = file.path
        item.append(name, document.createTextNode(`: ${file.reason}`))
        return item
      }),
    )
    root.dataset["state"] = status?.state ?? ""
  }

  change.addEventListener("click", () => {
    message.textContent = ""
    setting.choose().then(
      (changed) => {
        if (changed) message.textContent = "x-editor now writes every document into this folder. The old folder stays as it is."
      },
      (failure: unknown) => {
        message.textContent = `The folder did not change. ${failure instanceof Error ? failure.message : String(failure)}`
      },
    )
  })
  reveal.addEventListener("click", () => {
    message.textContent = ""
    void setting.revealRoot().then((failure) => {
      if (failure !== null) message.textContent = failure
    })
  })
  setting.subscribe(paint)
  paint()

  return { id: FOLDER_SECTION_ID, label: "Folder", render: () => root, onShow: paint }
}
