import { describe, expect, it } from "vitest"
import { createRoomPool, type PooledClient } from "../src/workspace/room-pool"

// Unit 38C: two panes of one room use one connection (`room-pool.ts`).

interface FakeClient extends PooledClient {
  readonly room: string
  destroyed: boolean
  destroyCalls: number
}

function harness(destroyDelay: Promise<void> = Promise.resolve()) {
  const made: FakeClient[] = []
  const errors: unknown[] = []
  const pool = createRoomPool<FakeClient>(
    (room) => {
      const client: FakeClient = {
        room,
        destroyed: false,
        destroyCalls: 0,
        async destroy() {
          client.destroyCalls += 1
          await destroyDelay
          client.destroyed = true
        },
      }
      made.push(client)
      return client
    },
    (error) => errors.push(error),
  )
  return { pool, made, errors }
}

describe("the room pool", () => {
  it("gives two panes of one room the same client", async () => {
    const { pool, made } = harness()
    const first = await pool.acquire("room-a")
    const second = await pool.acquire("room-a")
    expect(second.client).toBe(first.client)
    expect(made).toHaveLength(1)
    expect(pool.holders("room-a")).toBe(2)
  })

  it("gives two rooms two clients", async () => {
    const { pool, made } = harness()
    const a = await pool.acquire("room-a")
    const b = await pool.acquire("room-b")
    expect(b.client).not.toBe(a.client)
    expect(made).toHaveLength(2)
    expect(pool.rooms().sort()).toEqual(["room-a", "room-b"])
  })

  it("keeps the client while one pane still holds the room", async () => {
    const { pool, made } = harness()
    const first = await pool.acquire("room-a")
    const second = await pool.acquire("room-a")
    await first.release()
    expect(made[0]?.destroyCalls).toBe(0)
    expect(pool.holders("room-a")).toBe(1)
    await second.release()
    expect(made[0]?.destroyed).toBe(true)
    expect(pool.holders("room-a")).toBe(0)
  })

  it("destroys the client once, even when a lease is released twice", async () => {
    const { pool, made } = harness()
    const first = await pool.acquire("room-a")
    const second = await pool.acquire("room-a")
    await first.release()
    await first.release()
    expect(made[0]?.destroyCalls).toBe(0)
    expect(pool.holders("room-a")).toBe(1)
    await second.release()
    expect(made[0]?.destroyCalls).toBe(1)
  })

  it("waits for a closing client before it opens the same room again", async () => {
    let finish: () => void = () => {}
    const slow = new Promise<void>((resolve) => {
      finish = resolve
    })
    const { pool, made } = harness(slow)
    const first = await pool.acquire("room-a")
    const closing = first.release()
    let reopened = false
    const again = pool.acquire("room-a").then((lease) => {
      reopened = true
      return lease
    })
    await Promise.resolve()
    await Promise.resolve()
    // The old client still holds the database. No new client yet.
    expect(reopened).toBe(false)
    expect(made).toHaveLength(1)
    finish()
    await closing
    const lease = await again
    expect(made).toHaveLength(2)
    expect(lease.client).toBe(made[1])
    expect(lease.client).not.toBe(first.client)
  })

  it("reports a failing destroy and still frees the room", async () => {
    const errors: unknown[] = []
    const pool = createRoomPool<PooledClient>(
      () => ({
        destroy: () => Promise.reject(new Error("close failed")),
      }),
      (error) => errors.push(error),
    )
    const lease = await pool.acquire("room-a")
    await lease.release()
    expect(errors).toHaveLength(1)
    const next = await pool.acquire("room-a")
    expect(pool.holders("room-a")).toBe(1)
    expect(next.client).not.toBe(lease.client)
  })
})
