import { readOpenedChanges, type HostOpenedBridge, type OpenedChange, type OpenedOutcome } from "./host-opened-bridge"

// Unit 35B: the page side of an outside edit of a listed file (Q-A 14.7).
// The main process watches each file and gives the changes. This runner
// merges each one into its document and answers it with its token. The merge
// itself is a dependency (`opened-merge.ts` and `main.ts`), so
// `tests/opened-changes.test.ts` checks the order of the steps under Node.

export interface OpenedChangeDependencies {
  bridge: Pick<HostOpenedBridge, "takeChanges" | "changeDone">
  // True when the page can merge into this id now: an Opened room, or a
  // document in the index.
  hasTarget(change: OpenedChange): boolean
  // The merge of the file text into the document. "later" when the page
  // cannot apply it now.
  mergeEdit(change: OpenedChange): Promise<OpenedOutcome>
  log(message: string): void
}

export interface OpenedChangeRunner {
  // Takes the changes of the files and merges them. A call while a run works
  // starts one more run after it.
  run(): Promise<void>
}

// The most takes of one run. WHY a limit: a change that comes back at each
// take must not keep the page busy.
const MAX_ROUNDS = 20

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const NOT_IN_APP = "The document is not in x-editor any more."

export function createOpenedChangeRunner(deps: OpenedChangeDependencies): OpenedChangeRunner {
  let running: Promise<void> | null = null
  let again = false

  async function apply(change: OpenedChange): Promise<OpenedOutcome> {
    if (!deps.hasTarget(change)) return { outcome: "failed", reason: NOT_IN_APP }
    return deps.mergeEdit(change)
  }

  async function runOnce(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const changes = readOpenedChanges(await deps.bridge.takeChanges())
      if (changes.length === 0) return
      let settled = 0
      for (const change of changes) {
        let outcome: OpenedOutcome
        try {
          outcome = await apply(change)
        } catch (error) {
          deps.log(`[x-editor] opened files: a change failed: ${describe(error)}`)
          outcome = { outcome: "failed", reason: `x-editor could not take the change: ${describe(error)}` }
        }
        if (outcome.outcome !== "later") settled += 1
        await deps.bridge.changeDone(change.token, outcome)
      }
      // WHY stop on a round of "later" only: the next scan gives the same
      // changes again, and the page must not loop on them now.
      if (settled === 0) return
    }
  }

  return {
    run() {
      if (running) {
        again = true
        return running
      }
      running = (async () => {
        try {
          do {
            again = false
            await runOnce()
          } while (again)
        } catch (error) {
          deps.log(`[x-editor] opened files: the changes did not arrive: ${describe(error)}`)
        } finally {
          running = null
        }
      })()
      return running
    },
  }
}
