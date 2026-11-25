import { describe, expect, it, vi } from "vitest"
import { createConnectionStateStore, type ConnectionState } from "@x-editor/sync"
import type { HostImagesBridge } from "../src/images/host-images-bridge"
import { startImageHostSync } from "../src/images/image-host-sync"
import { createImageVisibility } from "../src/images/image-visibility"

// Unit 35A: what the page tells the desktop app about the hub address and
// "Show images".
function fakeBridge(): HostImagesBridge & { toggle: () => void; hubCalls: Array<string | null>; shownCalls: boolean[] } {
  let toggle: () => void = () => undefined
  const hubCalls: Array<string | null> = []
  const shownCalls: boolean[] = []
  return {
    hubCalls,
    shownCalls,
    toggle: () => toggle(),
    importImage: vi.fn(),
    useHub: (hubUrl) => {
      hubCalls.push(hubUrl)
      return Promise.resolve()
    },
    syncNow: vi.fn(),
    setShown: (shown) => {
      shownCalls.push(shown)
      return Promise.resolve()
    },
    onToggleShown: (callback) => {
      toggle = callback
      return () => {
        toggle = () => undefined
      }
    },
    pathForFile: () => "",
    openFile: vi.fn(),
    setPictureReferences: vi.fn(),
    documentFolder: vi.fn(),
    onPictureChanged: () => () => undefined,
  }
}

describe("startImageHostSync", () => {
  it("does nothing with no bridge (the web app and the iPad)", () => {
    const stop = startImageHostSync(undefined, {
      connection: createConnectionStateStore("offline" as ConnectionState),
      getHubUrl: () => "ws://hub",
      visibility: createImageVisibility(null),
    })
    expect(typeof stop).toBe("function")
  })

  it("sends the hub address only while synced, and only on a change", () => {
    const bridge = fakeBridge()
    const connection = createConnectionStateStore("offline" as ConnectionState)
    startImageHostSync(bridge, { connection, getHubUrl: () => "ws://192.0.2.20:17017", visibility: createImageVisibility(null) })
    expect(bridge.hubCalls).toEqual([null])
    connection.setState("synced")
    expect(bridge.hubCalls).toEqual([null, "ws://192.0.2.20:17017"])
    connection.setState("synced")
    expect(bridge.hubCalls).toHaveLength(2)
    connection.setState("offline")
    expect(bridge.hubCalls).toEqual([null, "ws://192.0.2.20:17017", null])
  })

  it("reports the state of Show images, and flips it from the menu", () => {
    const bridge = fakeBridge()
    const visibility = createImageVisibility(null)
    const stop = startImageHostSync(bridge, { connection: createConnectionStateStore("offline" as ConnectionState), getHubUrl: () => null, visibility })
    expect(bridge.shownCalls).toEqual([true])
    bridge.toggle()
    expect(visibility.showAll()).toBe(false)
    expect(bridge.shownCalls).toEqual([true, false])
    visibility.setShowAll(true)
    expect(bridge.shownCalls).toEqual([true, false, true])
    stop()
    bridge.toggle()
    expect(visibility.showAll()).toBe(true)
  })
})
