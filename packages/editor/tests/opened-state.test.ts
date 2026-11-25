import { describe, expect, it } from "vitest"
import { createOpenedState, openedIdOfRoom, openedRoomName } from "../src/opened/opened-state"

// Unit 35B: the page copy of the list of listed files, with a fake bridge.

function harness(first: unknown) {
  let answer: unknown = first
  let announce: () => void = () => undefined
  let unsubscribed = 0
  const logs: string[] = []
  const state = createOpenedState(
    {
      list: () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)),
      onListChanged: (callback) => {
        announce = callback
        return () => {
          unsubscribed += 1
        }
      },
    },
    (message) => logs.push(message),
  )
  return {
    state,
    logs,
    unsubscribed: () => unsubscribed,
    set(next: unknown): void {
      answer = next
    },
    announce: () => announce(),
  }
}

const OPENED = { id: "row-1", kind: "opened", name: "report.md", message: null }
const LINKED = { id: "doc-1", kind: "linked", name: "plan.md", message: "The file is not there any more." }

describe("opened state (unit 35B)", () => {
  it("names the local-only room of a row, and reads the id back", () => {
    expect(openedRoomName("row-1")).toBe("__opened-row-1")
    expect(openedIdOfRoom("__opened-row-1")).toBe("row-1")
    expect(openedIdOfRoom("a-normal-room")).toBeNull()
    expect(openedIdOfRoom("__index")).toBeNull()
  })

  it("shows only the opened entries as rows, and knows the linked ones", async () => {
    const { state } = harness([OPENED, LINKED])
    await state.refresh()
    expect(state.rows().map((row) => row.id)).toEqual(["row-1"])
    expect(state.isLinked("doc-1")).toBe(true)
    expect(state.isLinked("row-1")).toBe(false)
    expect(state.kindOf("doc-1")).toBe("linked")
    expect(state.entry("doc-1")?.message).toBe("The file is not there any more.")
  })

  it("gives the link of a room: a row by its local-only room, a document by its id", async () => {
    const { state } = harness([OPENED, LINKED])
    await state.refresh()
    expect(state.linkOfRoom("__opened-row-1")).toBe("row-1")
    expect(state.linkOfRoom("doc-1")).toBe("doc-1")
    expect(state.linkOfRoom("doc-2")).toBeNull()
    // A local-only room of an entry that the list does not hold has no link.
    expect(state.linkOfRoom("__opened-row-9")).toBeNull()
    // A document id that matches a row id is not a link of kind linked.
    expect(state.linkOfRoom("row-1")).toBeNull()
  })

  it("tells the listeners only when the list changed", async () => {
    const { state, set } = harness([OPENED])
    let calls = 0
    state.subscribe(() => (calls += 1))
    await state.refresh()
    expect(calls).toBe(1)
    await state.refresh()
    expect(calls).toBe(1)
    set([OPENED, LINKED])
    await state.refresh()
    expect(calls).toBe(2)
  })

  it("follows an announcement of the main process", async () => {
    const { state, set, announce } = harness([])
    await state.refresh()
    set([OPENED])
    announce()
    await state.refresh()
    expect(state.rows()).toHaveLength(1)
  })

  it("drops an entry of a shape that it does not know", async () => {
    const { state } = harness([OPENED, { id: 5 }, "text", { id: "x", kind: "other", name: "a", message: null }, { id: "y", kind: "opened", name: "b", message: 3 }])
    await state.refresh()
    expect(state.rows().map((row) => row.id)).toEqual(["row-1"])
  })

  it("keeps the old list and logs when the list does not load", async () => {
    const { state, set, logs } = harness([OPENED])
    await state.refresh()
    set(new Error("The window closed."))
    await state.refresh()
    expect(state.rows()).toHaveLength(1)
    expect(logs).toEqual(["[x-editor] opened files: the list did not load: The window closed."])
  })

  it("stops after destroy", async () => {
    const { state, unsubscribed } = harness([OPENED])
    let calls = 0
    state.subscribe(() => (calls += 1))
    state.destroy()
    await state.refresh()
    expect(calls).toBe(0)
    expect(unsubscribed()).toBe(1)
  })
})
