import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["example.vitest.ts"],
    name: "unit",
    retry: 1,
    watch: false,
    reporters: [
      "default",
      [fileURLToPath(new URL("../../../src/vitest.ts", import.meta.url)), { finalFlushTimeoutMs: 3500 }],
    ],
  },
});
