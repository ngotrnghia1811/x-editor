import { describe, expect, it } from "vitest"
import type { OpenedChange, OpenedOutcome } from "../src/opened/host-opened-bridge"
import { createOpenedChangeRunner, NOT_IN_APP } from "../src/opened/opened-changes"

// Unit 35B: the runner of the outside edits of listed files, with a fake
// bridge. The merge is a fake dependency here. `opened-merge.test.ts` checks
// the merge.

function change(token: string, id: string, extra: Partial<OpenedChange> = {}): OpenedChange {
  return { token, kind: "edit", id, entryKind: "opened", text: "file text\n", base: "base text\n", ...extra }
}

function harness(rounds: unknown[][], options: { hasTarget?: (c: OpenedChange) => boolean; merge?: (c: OpenedChange) => Promise<OpenedOutcome> } = {}) {
  const answers: { token: string; outcome: OpenedOutcome }[] = []
  const merged: string[] = []
  const logs: string[] = []
  let take = 0
  const runner = createOpenedChangeRunner({
    bridge: {
      takeChanges: () => Promise.resolve(rounds[take++] ?? []),
      changeDone: (token, outcome) => {
        answers.push({ token, outcome })
        return Promise.resolve(true)
      },
    },
    hasTarget: options.hasTarget ?? (() => true),
    mergeEdit:
      options.merge ??
      ((c) => {
        merged.push(c.id)
        return Promise.resolve({ outcome: "done", text: "merged\n", before: "before\n" })
      }),
    log: (message) => logs.push(message),
  })
  return { runner, answers, merged, logs, takes: () => take }
}

describe("opened change runner (unit 35B)", () => {
  it("merges each change and answers it with its token", async () => {
    const { runner, answers, merged } = harness([[change("t1", "a"), change("t2", "b")], []])
    await runner.run()
    expect(merged).toEqual(["a", "b"])
    expect(answers.map((answer) => answer.token)).toEqual(["t1", "t2"])
    expect(answers[0]?.outcome).toEqual({ outcome: "done", text: "merged\n", before: "before\n" })
  })

  it("answers failed for a document that is not in x-editor, and merges nothing", async () => {
    const { runner, answers, merged } = harness([[change("t1", "gone")], []], { hasTarget: () => false })
    await runner.run()
    expect(merged).toEqual([])
    expect(answers).toEqual([{ token: "t1", outcome: { outcome: "failed", reason: NOT_IN_APP } }])
  })

  it("answers failed when the merge throws, and goes on with the next change", async () => {
    const { runner, answers, logs } = harness([[change("t1", "a"), change("t2", "b")], []], {
      merge: (c) => (c.id === "a" ? Promise.reject(new Error("The editor is gone.")) : Promise.resolve({ outcome: "done", text: "ok\n", before: "ok\n" })),
    })
    await runner.run()
    expect(answers[0]?.outcome).toEqual({ outcome: "failed", reason: "x-editor could not take the change: The editor is gone." })
    expect(answers[1]?.outcome).toMatchObject({ outcome: "done" })
    expect(logs).toHaveLength(1)
  })

  it("does not loop on a round where every change answered later", async () => {
    const later = (): Promise<OpenedOutcome> => Promise.resolve({ outcome: "later" })
    const same = [change("t1", "a")]
    const { runner, takes } = harness([same, same, same, same], { merge: later })
    await runner.run()
    expect(takes()).toBe(1)
  })

  it("takes again after a round that settled a change", async () => {
    const { runner, takes } = harness([[change("t1", "a")], [change("t2", "b")], []])
    await runner.run()
    expect(takes()).toBe(3)
  })

  it("leaves out a change of an unknown shape", async () => {
    const { runner, answers } = harness([[{ token: "x", kind: "rename" }, change("t1", "a"), "text"], []])
    await runner.run()
    expect(answers.map((answer) => answer.token)).toEqual(["t1"])
  })

  it("runs once more when a call arrives during a run", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let first = true
    const { runner, takes } = harness([[change("t1", "a")], [], []], {
      merge: async () => {
        if (first) {
          first = false
          await gate
        }
        return { outcome: "done", text: "x\n", before: "x\n" }
      },
    })
    const running = runner.run()
    await Promise.resolve()
    const second = runner.run()
    release()
    await Promise.all([running, second])
    expect(takes()).toBeGreaterThanOrEqual(3)
  })

  it("logs a take that fails and stays usable", async () => {
    const logs: string[] = []
    let calls = 0
    const runner = createOpenedChangeRunner({
      bridge: {
        takeChanges: () => {
          calls += 1
          return calls === 1 ? Promise.reject(new Error("The window closed.")) : Promise.resolve([])
        },
        changeDone: () => Promise.resolve(true),
      },
      hasTarget: () => true,
      mergeEdit: () => Promise.resolve({ outcome: "later" }),
      log: (message) => logs.push(message),
    })
    await runner.run()
    expect(logs).toEqual(["[x-editor] opened files: the changes did not arrive: The window closed."])
    await runner.run()
    expect(calls).toBe(2)
  })
})
