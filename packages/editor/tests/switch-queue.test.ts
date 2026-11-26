import { describe, expect, it } from "vitest"
import { createSwitchQueue } from "../src/workspace/switch-queue"

// A promise the test resolves by hand, so a task can stay "in flight"
// while the test queues more work behind it.
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

// Round 18 audit race: one session at a time in `#editor-root`. These
// tests prove the ordering rules `main.ts` depends on, with no DOM.
describe("createSwitchQueue", () => {
  it("never starts a task before the previous task settles", async () => {
    const queue = createSwitchQueue()
    const events: string[] = []
    const firstGate = deferred()

    const first = queue.runSwitch(async () => {
      events.push("first start")
      await firstGate.promise
      events.push("first end")
    }, false)
    const second = queue.run(async () => {
      events.push("second start")
    })

    // Let every microtask run. The second task must still wait.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(events).toEqual(["first start"])

    firstGate.resolve()
    await Promise.all([first, second])
    expect(events).toEqual(["first start", "first end", "second start"])
  })

  it("skips a skippable switch when a newer switch arrives before it starts", async () => {
    const queue = createSwitchQueue()
    const mounted: string[] = []
    const gate = deferred()

    const blocker = queue.run(() => gate.promise)
    const toA = queue.runSwitch(async () => {
      mounted.push("A")
    }, true)
    const toB = queue.runSwitch(async () => {
      mounted.push("B")
    }, true)

    gate.resolve()
    await blocker
    expect(await toA).toBe("skipped")
    expect(await toB).toBe("ran")
    expect(mounted).toEqual(["B"])
  })

  it("still runs a switch that is not skippable, for example an import that carries its text", async () => {
    const queue = createSwitchQueue()
    const mounted: string[] = []
    const gate = deferred()

    const blocker = queue.run(() => gate.promise)
    const importSwitch = queue.runSwitch(async () => {
      mounted.push("imported")
    }, false)
    const laterSwitch = queue.runSwitch(async () => {
      mounted.push("later")
    }, true)

    gate.resolve()
    await blocker
    expect(await importSwitch).toBe("ran")
    expect(await laterSwitch).toBe("ran")
    expect(mounted).toEqual(["imported", "later"])
  })

  it("rejects the promise of a failed task and still runs the next task", async () => {
    const queue = createSwitchQueue()
    const failing = queue.runSwitch(async () => {
      throw new Error("mount failed")
    }, false)
    const next = queue.runSwitch(async () => {}, true)

    await expect(failing).rejects.toThrow("mount failed")
    expect(await next).toBe("ran")
  })

  it("does not count a plain task as a switch, so it never makes a switch skip", async () => {
    const queue = createSwitchQueue()
    const gate = deferred()
    const blocker = queue.run(() => gate.promise)
    const toA = queue.runSwitch(async () => {}, true)
    const cleanup = queue.run(async () => {})

    gate.resolve()
    await Promise.all([blocker, cleanup])
    expect(await toA).toBe("ran")
  })
  // Unit 38C: each pane of the split view is a lane.
  it("a newer switch of another lane does not skip an older switch", async () => {
    const queue = createSwitchQueue()
    const gate = deferred()
    const mounted: string[] = []
    const blocker = queue.run(() => gate.promise)
    const toPaneA = queue.runSwitch(async () => void mounted.push("a"), true, "a")
    const toPaneB = queue.runSwitch(async () => void mounted.push("b"), true, "b")

    gate.resolve()
    await blocker
    expect(await toPaneA).toBe("ran")
    expect(await toPaneB).toBe("ran")
    expect(mounted).toEqual(["a", "b"])
  })

  it("a newer switch of the same lane still skips an older switch", async () => {
    const queue = createSwitchQueue()
    const gate = deferred()
    const mounted: string[] = []
    const blocker = queue.run(() => gate.promise)
    const first = queue.runSwitch(async () => void mounted.push("first"), true, "a")
    const second = queue.runSwitch(async () => void mounted.push("second"), true, "a")

    gate.resolve()
    await blocker
    expect(await first).toBe("skipped")
    expect(await second).toBe("ran")
    expect(mounted).toEqual(["second"])
  })
})
