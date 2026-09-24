// Round 18 audit minor race: before this module, two overlapping document
// switches both ran `openDocumentSession` at the same time. A token check
// after each `await` stopped the older one from staying current, but for a
// short time two sessions could both be mounted in `#editor-root`.
//
// This queue runs one task at a time, in call order. Every change to the
// mounted session (a switch, a delete, a removal cleanup) goes through it,
// so a new switch always waits until the previous mount or teardown ends.
export type SwitchOutcome = "ran" | "skipped"

export interface SwitchQueue {
  // Runs `task` after every earlier task settles. The task always runs.
  run(task: () => Promise<void>): Promise<void>
  // Runs a document switch after every earlier task settles. When
  // `skippable` is true and a newer switch arrived before this one
  // started, this switch does not run, because the user already asked for
  // a different document. The result tells the caller which case applied.
  runSwitch(task: () => Promise<void>, skippable: boolean): Promise<SwitchOutcome>
}

export function createSwitchQueue(): SwitchQueue {
  let tail: Promise<unknown> = Promise.resolve()
  let latestSwitch = 0

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task)
    // WHY the chain continues from a settled copy: a failed task rejects
    // its own promise for its own caller. The next task must still run, so
    // the chain waits for the failure to settle and then moves on.
    tail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  return {
    run(task) {
      return enqueue(task)
    },

    runSwitch(task, skippable) {
      const token = ++latestSwitch
      return enqueue(async (): Promise<SwitchOutcome> => {
        if (skippable && token !== latestSwitch) return "skipped"
        await task()
        return "ran"
      })
    },
  }
}
