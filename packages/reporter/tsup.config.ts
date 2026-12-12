import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/playwright.ts", "src/vitest.ts"],
  format: ["esm", "cjs"],
  platform: "node",
  target: "node24",
  clean: true,
  dts: { compilerOptions: { ignoreDeprecations: "6.0" } },
  noExternal: ["@testpulse/shared", "zod"],
  // Vitest types are only referenced; users of the Vitest reporter already have Vitest installed.
  external: ["vitest", "vitest/node"],
});
