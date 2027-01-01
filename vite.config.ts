import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  pack: {
    entry: ["src/index.ts", "src/lint.ts", "src/oxlint-plugin.ts"],
    dts: {
      generator: "tsrs",
    },
  },
});
