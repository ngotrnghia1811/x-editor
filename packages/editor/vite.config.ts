import { defineConfig } from "vitest/config"

// The editor package is a plain web page. Vite serves it in dev and builds
// a static bundle. Vitest reuses this same config for the idempotency test.
export default defineConfig(({ command }) => ({
  // WHY a relative base only for `build`, never for `serve`: the desktop
  // shell's production window loads this bundle's `index.html` through
  // `file://` (`packages/desktop/src/main/create-window.ts`), and a
  // `file://` document resolves an absolute asset path such as
  // `/assets/x.js` against the filesystem root, not against the HTML
  // file's own folder, so the built page loaded with a `net::
  // ERR_FILE_NOT_FOUND` before this change. A real Electron launch
  // caught this, a typecheck or a browser-only test could not. Vite's
  // dev server does not support a relative base the same way, so this
  // only changes the `build` command's output, and `pnpm dev` is
  // unaffected.
  base: command === "build" ? "./" : "/",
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
}))
