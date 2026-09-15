import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // The hub-restart and offline-reconnect tests open real sockets and
    // write real files with debounced timers, so they need more headroom
    // than Vitest's default 5s per test.
    testTimeout: 15000,
  },
})
