import base from "./vitest.config.ts";
import { defineConfig } from "vitest/config";

// Temporary, isolated test transform. Leave the production sources and budget intact.
function before(code, marker, statement) {
  if (code.split(marker).length !== 2) throw new Error("Ambiguous probe: " + marker);
  return code.replace(marker, () => statement + ";\n" + marker);
}
export default defineConfig({
  ...base,
  // Instrument the single test with V8. The ordinary suite enforces repository-wide floors.
  test: {
    globalSetup: base.test.globalSetup,
    hookTimeout: base.test.hookTimeout,
    coverage: { provider: "v8", reporter: ["text-summary"] },
    setupFiles: ["./profile.setup.mjs"],
  },
  plugins: [
    {
      name: "ingestion-profile",
      enforce: "pre",
      transform(code, id) {
        if (id.endsWith("/modules/ingest/run-results.service.ts")) {
          for (const key of [
            "const results = await prepareResults",
            "const stored = await withResultRunLocks",
            "const cases = await discoverTestCases",
            "const rows = results.map",
            "await store(",
            "const counters = await countResults",
          ])
            code = before(code, key, "globalThis.profile.stage()");
          return code;
        }
        if (id.endsWith("/ingest/ingest-throughput.int.test.ts")) {
          code = before(code, "const begin = performance.now()", "globalThis.profile.start()");
          code = before(code, "const response = await app.inject", "globalThis.profile.batch()");
          return before(code, "expect(await db.testResult.count", "globalThis.profile.report(elapsedMs)");
        }
      },
    },
  ],
});
