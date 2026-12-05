import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/playwright.ts"],
  format: ["esm", "cjs"],
  platform: "node",
  target: "node24",
  clean: true,
  dts: { compilerOptions: { ignoreDeprecations: "6.0" } },
  noExternal: ["@testpulse/shared", "zod"],
});
