import { defineConfig } from "vitest/config"

// The editor package is a plain web page. Vite serves it in dev and builds
// a static bundle. Vitest reuses this same config for the idempotency test.
export default defineConfig({
  // `@milkdown/crepe` ships the esm-bundler build of Vue. Without these
  // three flags Vue prints a console warning on every page load asking the
  // bundler to define them, so this config defines them here instead.
  define: {
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
})
