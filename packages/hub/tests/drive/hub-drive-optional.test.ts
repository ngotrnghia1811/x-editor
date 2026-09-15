import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../../src/server"
import { waitForState, wsPolyfill } from "../test-helpers"

// Part 5, test 11: the hub starts and serves normally with no `drive`
// option passed at all, proving Drive stays optional (Part 4.4 of the
// brief: "Drive is OFF by default").
describe("hub with Drive unset", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-drive-optional-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("syncs a client with no drive configuration involved", async () => {
    const room = randomUUID()
    const client = createSyncClient({
      room,
      initialHubUrl: `ws://127.0.0.1:${hub.port}`,
      webSocketPolyfill: wsPolyfill,
    })

    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "drive stays optional")
    expect(client.doc.getText("body").toString()).toBe("drive stays optional")

    await client.destroy()
  })
})
