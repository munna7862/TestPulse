import { INGEST_RESULT_BATCH_BYTES, ResultsBatchBodySchema } from "@testpulse/shared";
import { afterEach, expect, it, vi } from "vitest";
import { playwrightRun } from "../src/config";
import { ReporterSession } from "../src/session";

const runId = "01950000-0000-7000-8000-000000000030";
const endpoint = "http://127.0.0.1:4000/api/v1/ingest/runs";
const config = { apiKey: "test-key", runsUrl: endpoint, finalFlushTimeoutMs: 1000 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function startResponse(): Response {
  return Response.json({
    success: true,
    data: { runId, runNumber: 1, created: true, dashboardUrl: "http://localhost/runs/1" },
  });
}

it("[SC-REP-001] batches wide results within both protocol limits and completes after delivery", async () => {
  const sent: string[] = [];
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, options) => {
      if (typeof input !== "string") throw new Error("Expected the reporter to pass a URL string");
      const url = input;
      requests.push(url);
      if (url === endpoint) return startResponse();
      if (url.endsWith("/results") && typeof options?.body === "string") sent.push(options.body);
      return new Response(null, { status: 204 });
    }),
  );
  const session = new ReporterSession(config, playwrightRun({}, {}, null, 240, "1.63.0"));
  for (let i = 0; i < 240; i += 1) {
    session.add({
      filePath: "wide.spec.ts",
      titlePath: [`test ${i}`],
      status: "failed",
      retryCount: 0,
      durationMs: 1,
      stackTrace: "x".repeat(32_768),
    });
  }
  await session.finish("failed");

  expect(requests.filter((url) => url === endpoint)).toHaveLength(1);
  expect(requests.at(-1)).toBe(`${endpoint}/${runId}/complete`);
  expect(sent).toHaveLength(2);
  for (const body of sent) expect(Buffer.byteLength(body)).toBeLessThanOrEqual(INGEST_RESULT_BATCH_BYTES);
  const results = sent.flatMap((body) => {
    const payload: unknown = JSON.parse(body);
    const batch = ResultsBatchBodySchema.parse(payload);
    expect(batch.results.length).toBeLessThanOrEqual(200);
    return batch.results;
  });
  expect(results.map(({ titlePath }) => titlePath[0])).toEqual(Array.from({ length: 240 }, (_, i) => `test ${i}`));
});

it("[SC-REP-006] stops on a quota response without retrying or reading test text into the warning", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(
      {
        success: false,
        error: { code: "QUOTA_EXCEEDED", message: "private server details" },
      },
      { status: 429 },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const session = new ReporterSession(config, playwrightRun({}, {}, null, 0, "1.63.0"));

  await session.finish("passed");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls).toEqual([["[TestPulse] Result delivery failed or was incomplete."]]);
});

it.each([
  { failure: "unreachable", attempts: 3, respond: () => Promise.reject(new TypeError("fetch failed")) },
  { failure: "500", attempts: 3, respond: async () => new Response("private stack", { status: 500 }) },
  {
    failure: "429",
    attempts: 3,
    respond: async () => new Response(null, { status: 429, headers: { "retry-after": "0" } }),
  },
  { failure: "401", attempts: 1, respond: async () => Response.json({ success: false }, { status: 401 }) },
])("[SC-REP-006] finishes with one warning and no run when the API is $failure", async ({ attempts, respond }) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const fetch = vi.fn<typeof globalThis.fetch>(respond);
  vi.stubGlobal("fetch", fetch);
  const session = new ReporterSession(config, playwrightRun({}, {}, null, 1, "1.63.0"));
  session.add({ filePath: "a.spec.ts", titlePath: ["a"], status: "failed", retryCount: 0, durationMs: 1 });

  await expect(session.finish("failed")).resolves.toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(attempts);
  expect(fetch.mock.calls.every(([url]) => url === endpoint)).toBe(true);
  expect(warn.mock.calls).toEqual([["[TestPulse] Result delivery failed or was incomplete."]]);
});
