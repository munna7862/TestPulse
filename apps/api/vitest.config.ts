import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["../../packages/db/test/global-setup.ts"],
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    exclude: ["**/*.contract.test.ts", "**/*.soak.test.ts", "**/node_modules/**"],
    testTimeout: 30_000,
    hookTimeout: 180_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/*.test.tsx"],
      reporter: ["text-summary", "lcov"],
      // Floors measured on 2026-10-02. Raise after each slice; never lower without a written reason.
      thresholds: { lines: 78, statements: 77, functions: 75, branches: 72 },
    },
  },
});
