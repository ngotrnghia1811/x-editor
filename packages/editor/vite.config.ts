import { defineConfig } from "vitest/config"

// Matches a module inside one of the named packages under `node_modules`.
// `[\\/]` matches both path separators, as the rolldown documentation
// requires for a Windows build.
function packages(names: string): RegExp {
  return new RegExp(`[\\\\/]node_modules[\\\\/](${names})[\\\\/]`)
}

// Round 18, part 2.7: before this, every statically imported module landed
// in one entry chunk of 1,644.87 kB (518.24 kB gzip), over Vite's 500 kB
// warning. These groups split that code into vendor chunks along library
// lines, and each chunk stays under 500 kB.
//
// Limit of this split: the page still loads every vendor chunk before the
// editor appears, in parallel, through `modulepreload`. The split makes
// the entry chunk small. It does not make the first load much smaller.
// Only a dynamic `import()` (the diagnostics panel in `src/main.ts`) takes
// code out of the first load.
//
// WHY `tags: ["$initial"]` on every group: the tag limits a group to
// modules that the entry imports statically. Without it, a group can pull
// the lazily loaded CodeMirror language modules
// (`@codemirror/language-data`) into a chunk that loads at startup.
//
// WHY the `priority` order: a group with a higher priority claims its
// modules first. The low-level libraries claim theirs before Milkdown, so
// the Milkdown group keeps only Milkdown and its small leftover helpers.
//
// WHY `build.rolldownOptions.output.codeSplitting`, not `manualChunks`:
// the installed Vite 8.3.0 marks `build.rollupOptions` as a deprecated
// alias of `build.rolldownOptions`, and the installed rolldown 1.2.8 marks
// `output.manualChunks` as deprecated in favour of `output.codeSplitting`.
const VENDOR_CHUNK_GROUPS = [
  // KaTeX draws the math of the Latex feature (`editor/create-editor.ts`,
  // Unit 37C). `@milkdown/crepe`'s entry file imports `katex` statically, so
  // the chunk loads at startup. A separate chunk keeps it out of the app
  // chunk.
  { name: "vendor-katex", test: packages("katex"), priority: 80 },
  // Unit 28B: the editable Markdown source (`view-mode/source-view.ts`).
  // `@codemirror/lang-markdown` imports the HTML language at the top, and
  // HTML imports CSS and JavaScript, so these load at startup. With them,
  // one CodeMirror chunk came to 637 kB. Three groups keep each chunk under
  // 500 kB. WHY the core group first: a group also takes the modules that
  // its modules import, so the core (view and state) must have its own
  // group with a higher priority, or the language group takes it.
  {
    name: "vendor-codemirror-core",
    test: packages("@codemirror[\\\\/](view|state)|crelt|style-mod|w3c-keyname"),
    priority: 72,
  },
  {
    name: "vendor-codemirror-markdown",
    test: packages("@codemirror[\\\\/]lang-(markdown|html|css|javascript)|@lezer[\\\\/](markdown|html|css|javascript)"),
    priority: 71,
  },
  {
    name: "vendor-codemirror",
    test: packages("@codemirror|@lezer|@marijn|codemirror|crelt|style-mod|w3c-keyname"),
    priority: 70,
  },
  { name: "vendor-prosemirror", test: packages("prosemirror-[^\\\\/]+|orderedmap|rope-sequence"), priority: 60 },
  { name: "vendor-yjs", test: packages("yjs|y-[^\\\\/]+|lib0"), priority: 50 },
  {
    name: "vendor-markdown",
    test: packages("micromark[^\\\\/]*|mdast-[^\\\\/]+|remark[^\\\\/]*|unified|unist-[^\\\\/]+|vfile[^\\\\/]*"),
    priority: 40,
  },
  { name: "vendor-vue", test: packages("@vue|vue"), priority: 30 },
  { name: "vendor-milkdown", test: packages("@milkdown"), priority: 20 },
  // Catches a future dependency that no group above names. Today it
  // receives no module, because the Milkdown group takes the leftovers
  // along with the Milkdown modules that import them.
  { name: "vendor", test: /[\\/]node_modules[\\/]/, priority: 10 },
].map((group) => ({ ...group, tags: ["$initial" as const] }))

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
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: VENDOR_CHUNK_GROUPS },
      },
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Unit 37A: the page of Export HTML imports its style with `?raw`.
    // WHY: vitest turns every CSS file into an empty string unless it is
    // listed here, and an empty style would hide a lost rule in the tests.
    css: { include: [/\.css\?raw$/] },
  },
}))
