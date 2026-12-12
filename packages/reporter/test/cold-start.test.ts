import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResultsBatchBodySchema } from "@testpulse/shared";
import { playwrightRun } from "../src/config";
import { ReporterSession } from "../src/session";

const runId = "01950000-0000-7000-8000-000000000031";
const endpoint = "http://127.0.0.1:4000/api/v1/ingest/runs";
// The reporter's default final-flush timeout.
const config = { apiKey: "test-key", runsUrl: endpoint, finalFlushTimeoutMs: 30_000 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  // Request timeouts follow the same fake clock, so the reporter's own limits are what's tested.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
    return controller.signal;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A local API whose first request only answers after `wakeMs`, as a sleeping host does. */
function coldApi(wakeMs: number) {
  const requests: string[] = [];
  const delivered: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((input, options) => {
      if (typeof input !== "string") throw new Error("Expected the reporter to pass a URL string");
      requests.push(input);
      if (input.endsWith("/results") && typeof options?.body === "string") {
        for (const result of ResultsBatchBodySchema.parse(JSON.parse(options.body)).results) {
          delivered.push(result.titlePath.join(" > "));
        }
      }
      if (input !== endpoint) return Promise.resolve(new Response(null, { status: 204 }));
      return new Promise<Response>((resolve, reject) => {
        const wake = setTimeout(() => {
          resolve(
            Response.json({
              success: true,
              data: { runId, runNumber: 1, created: true, dashboardUrl: "http://localhost/runs/1" },
            }),
          );
        }, wakeMs);
        options?.signal?.addEventListener("abort", () => {
          clearTimeout(wake);
          reject(new Error("Request aborted", { cause: options.signal?.reason }));
        });
      });
    }),
  );
  return { requests, delivered };
}

function addResults(session: ReporterSession, from: number, count: number): void {
  for (let i = from; i < from + count; i += 1) {
    session.add({ filePath: "cold.spec.ts", titlePath: [`test ${i}`], status: "passed", retryCount: 0, durationMs: 1 });
  }
}

it("[SC-REP-007] buffers results through a 45 s cold start, then delivers them all and completes", async () => {
  const api = coldApi(45_000);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const session = new ReporterSession(config, playwrightRun({}, {}, null, 300, "1.63.0"));

  // The suite runs for 30 s while the API is still waking up.
  for (let second = 0; second < 30; second += 1) {
    addResults(session, second * 10, 10);
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(api.requests).toEqual([endpoint]);
  expect(api.delivered).toEqual([]);

  const finishedAt = Date.now();
  const finishing = session.finish("passed");
  await vi.advanceTimersByTimeAsync(15_000);
  await expect(finishing).resolves.toBe(runId);

  // The run finished 15 s after the suite, inside the 30 s final-flush timeout.
  expect(Date.now() - finishedAt).toBeLessThanOrEqual(config.finalFlushTimeoutMs);
  expect(api.delivered).toEqual(Array.from({ length: 300 }, (_, i) => `test ${i}`));
  expect(api.requests.filter((url) => url === endpoint)).toHaveLength(1);
  expect(api.requests.at(-1)).toBe(`${endpoint}/${runId}/complete`);
  expect(warn).not.toHaveBeenCalled();
});

it("[SC-REP-007] gives up at the final-flush timeout with one warning when the API never wakes in time", async () => {
  const api = coldApi(90_000);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const session = new ReporterSession(config, playwrightRun({}, {}, null, 1, "1.63.0"));
  addResults(session, 0, 5);

  const finishedAt = Date.now();
  const finishing = session.finish("passed");
  await vi.advanceTimersByTimeAsync(config.finalFlushTimeoutMs);
  await expect(finishing).resolves.toBeUndefined();

  expect(Date.now() - finishedAt).toBe(config.finalFlushTimeoutMs);
  expect(api.requests).toEqual([endpoint]);
  expect(api.delivered).toEqual([]);
  expect(warn).toHaveBeenCalledTimes(1);
});
