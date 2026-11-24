import { describe, expect, it } from "vitest"
import { IMAGES_FOLDER_NAME } from "@x-editor/hub"
import { isGroupFolderName } from "../src/main/folder-link/folder-scan"
import { groupFolderName, planFolder, RESERVED_IMAGES_FOLDER } from "../src/main/folder-link/folder-plan"
import { imageNameFromSchemeUrl, imageSchemePrivilege, imageSchemeUrl, IMAGE_SCHEME } from "../src/main/images/image-scheme"

// Unit 35A (Q-A 14.4): the scheme address of a dropped image, and the rule
// that the images folder is never a group.
describe("image scheme address", () => {
  it("round-trips a name with a space and a bracket", () => {
    const url = imageSchemeUrl("my photo (1).png")
    expect(url).toBe("x-editor-image://local/my%20photo%20(1).png")
    expect(imageNameFromSchemeUrl(url)).toBe("my photo (1).png")
  })

  it("gives null for another scheme, another host, a folder part, a dot-dot, and a wrong extension", () => {
    expect(imageNameFromSchemeUrl("file:///etc/passwd")).toBeNull()
    expect(imageNameFromSchemeUrl("x-editor-image://other/a.png")).toBeNull()
    expect(imageNameFromSchemeUrl("x-editor-image://local/sub%2Fa.png")).toBeNull()
    expect(imageNameFromSchemeUrl("x-editor-image://local/..%2Fa.png")).toBeNull()
    expect(imageNameFromSchemeUrl("x-editor-image://local/notes.txt")).toBeNull()
    expect(imageNameFromSchemeUrl("x-editor-image://local/%zz.png")).toBeNull()
    expect(imageNameFromSchemeUrl("not a url")).toBeNull()
  })

  it("asks for a standard, secure scheme that serves fetch", () => {
    expect(imageSchemePrivilege()).toEqual({ scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } })
  })
})

describe("the images folder is not a group (unit 35A)", () => {
  it("keeps the folder name of the desktop app and of the hub equal", () => {
    expect(RESERVED_IMAGES_FOLDER).toBe(IMAGES_FOLDER_NAME)
  })

  it("never reads the images folder as a group, in any letter case", () => {
    expect(isGroupFolderName("images")).toBe(false)
    expect(isGroupFolderName("Images")).toBe(false)
    expect(isGroupFolderName("IMAGES")).toBe(false)
    expect(isGroupFolderName("images 2")).toBe(true)
    expect(isGroupFolderName("My images")).toBe(true)
  })

  it("gives a group named images the next free folder name", () => {
    const plan = planFolder(
      { groups: [{ id: "g1", name: "images", order: 0 }], documents: [] },
      () => "free",
    )
    expect(groupFolderName("images")).toBe("images")
    expect(plan.groups.get("g1")).toBe("images 2")
  })
})
