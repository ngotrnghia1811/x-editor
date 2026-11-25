import { describe, expect, it } from "vitest"
import { readChooseAnswer, readFolderStatus, readRevealAnswer, type FolderStatus } from "../src/folder-link/host-folder-bridge"
import { readBackupFolder } from "../src/opened/host-opened-bridge"
import { BACKUP_NOTE, createOpenedBackupSetting, folderNote, skippedHeading } from "../src/settings/folder-section"
import { matchesWords, searchWords } from "../src/settings/settings-search-logic"

// Unit 34C-1: the text of Settings > Folder and the readers of the answers
// of the desktop app.

const linked: FolderStatus = { root: "/tmp/x-editor", state: "linked", error: null, skipped: [], files: 3, platform: "darwin" }

describe("the note of Settings > Folder", () => {
  it("says what the folder holds and that Finder changes come back (unit 34C-2)", () => {
    const note = folderNote(linked)
    expect(note).toContain("Markdown file (.md)")
    expect(note).toContain("Each group is one subfolder.")
    expect(note).toContain("come back into x-editor")
    expect(note).toContain("An edit merges into the document.")
    expect(note).not.toContain("not come back")
  })

  it("lets Settings search find the section by folder, sync folder, Finder, and files on disk", () => {
    const text = `Folder ${folderNote(linked)}`
    for (const query of ["folder", "sync folder", "Finder", "files on disk"]) {
      expect(matchesWords(searchWords(query), text), query).toBe(true)
    }
  })

  it("says that no folder is linked, and that the state is read", () => {
    expect(folderNote({ ...linked, root: null, state: "none" })).toContain("No folder is linked")
    expect(folderNote(null)).toBe("Reading the folder of this machine.")
  })

  it("counts the skipped files in the heading", () => {
    expect(skippedHeading(1)).toBe("1 file is left alone")
    expect(skippedHeading(2)).toBe("2 files are left alone")
  })
})

describe("the readers of the answers of the desktop app", () => {
  it("reads a status field by field and drops bad skipped entries", () => {
    const status = readFolderStatus({ ...linked, skipped: [{ path: "Notes.md", reason: "Changed by another app" }, { path: 3 }, null] })
    expect(status).toEqual({ ...linked, skipped: [{ path: "Notes.md", reason: "Changed by another app" }] })
  })

  it("gives null for a value that is not a status", () => {
    expect(readFolderStatus(null)).toBeNull()
    expect(readFolderStatus("linked")).toBeNull()
    expect(readFolderStatus({ state: "lost" })).toBeNull()
  })

  it("fills safe values for missing fields", () => {
    expect(readFolderStatus({ state: "missing" })).toEqual({ root: null, state: "missing", error: null, skipped: [], files: 0, platform: "" })
  })

  it("reads the answer of Show in Finder", () => {
    expect(readRevealAnswer({ ok: true, path: "/tmp/a.md" })).toEqual({ ok: true })
    expect(readRevealAnswer({ ok: false, message: "Not written yet." })).toEqual({ ok: false, message: "Not written yet." })
    expect(readRevealAnswer(undefined)).toEqual({ ok: false, message: "The folder did not answer." })
  })

  it("reads the answer of Change...", () => {
    expect(readChooseAnswer({ changed: true, status: linked })).toEqual({ changed: true, status: linked })
    expect(readChooseAnswer({ changed: false })).toEqual({ changed: false, status: null })
    expect(readChooseAnswer(7)).toEqual({ changed: false, status: null })
  })
})

describe("the backups of opened files in Settings > Folder (unit 34D)", () => {
  it("reads the path of the backup folder, and null for a bad answer", () => {
    expect(readBackupFolder({ path: "/Users/me/Library/Application Support/@x-editor/desktop/opened-backup" })).toBe("/Users/me/Library/Application Support/@x-editor/desktop/opened-backup")
    for (const value of [null, "path", { path: "" }, { path: 7 }, {}]) expect(readBackupFolder(value)).toBeNull()
  })

  it("asks the bridge for the folder and for Show in Finder, and gives the message of a failure", async () => {
    const calls: string[] = []
    let revealAnswer: unknown = { ok: true }
    const setting = createOpenedBackupSetting({
      backupFolder: async () => {
        calls.push("folder")
        return { path: "/tmp/opened-backup" }
      },
      revealBackupFolder: async () => {
        calls.push("reveal")
        return revealAnswer
      },
    })
    expect(await setting.folder()).toBe("/tmp/opened-backup")
    expect(await setting.reveal()).toBeNull()
    revealAnswer = { ok: false, message: "Finder cannot open the folder." }
    expect(await setting.reveal()).toBe("Finder cannot open the folder.")
    revealAnswer = "bad"
    expect(await setting.reveal()).toBe("x-editor cannot show the file.")
    expect(calls).toEqual(["folder", "reveal", "reveal", "reveal"])
  })

  it("says that the copy comes before the first save and that x-editor never deletes it, in short sentences", () => {
    expect(BACKUP_NOTE).toContain("before its first save")
    expect(BACKUP_NOTE).toContain("never deletes these copies")
    expect(matchesWords(searchWords("backup"), `Backups ${BACKUP_NOTE}`)).toBe(true)
    for (const sentence of BACKUP_NOTE.split(". ")) expect(sentence.split(" ").length).toBeLessThanOrEqual(25)
  })
})
