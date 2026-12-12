import { describe, expect, it, vi } from "vitest";
import { ProjectRunListResponseSchema, RealtimeTicketResponseSchema } from "@testpulse/shared";
import { z } from "zod";
import { ApiClientError, createApiClient } from "./api-client";
import { isServerWaking, subscribeServerWaking } from "./server-waking";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("api client", () => {
  it("preserves and validates pagination metadata when the caller requests the envelope", async () => {
    const page = { success: true, data: [], meta: { cursor: "older", limit: 25 } };
    const request = createApiClient({ fetch: async () => jsonResponse(200, page) });
    const options = { path: "/api/v1/projects/p1/runs", schema: ProjectRunListResponseSchema, parseEnvelope: true };
    await expect(request(options)).resolves.toEqual(page);

    const invalid = createApiClient({
      fetch: async () => jsonResponse(200, { ...page, meta: { cursor: 5, limit: 25 } }),
    });
    await expect(invalid(options)).rejects.toMatchObject({ error: { code: "INTERNAL" } });
  });

  it("returns typed data for a success envelope and sends cookies", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { success: true, data: { id: "p1" } }));
    const request = createApiClient({ fetch: fetchMock });

    const data = await request({ path: "/api/v1/projects/p1", schema: z.object({ id: z.string() }) });

    expect(data).toEqual({ id: "p1" });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/projects/p1", expect.objectContaining({ credentials: "include" }));
  });

  it("validates the realtime ticket's documented unwrapped success body without accepting raw errors", async () => {
    const ticket = { ticket: "a".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" };
    const request = createApiClient({
      fetch: vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(200, ticket))
        .mockResolvedValueOnce(jsonResponse(503, ticket))
        .mockResolvedValueOnce(jsonResponse(200, { ...ticket, ticket: "invalid" }))
        .mockResolvedValueOnce(jsonResponse(403, { success: false, error: { code: "FORBIDDEN", message: "Denied" } })),
    });
    const options = {
      path: "/api/v1/realtime/ticket",
      method: "POST",
      schema: RealtimeTicketResponseSchema,
      rawSuccess: true,
    } as const;
    await expect(request(options)).resolves.toEqual(ticket);
    await expect(request(options)).rejects.toMatchObject({ status: 503, error: { code: "INTERNAL" } });
    await expect(request(options)).rejects.toMatchObject({ status: 200, error: { code: "INTERNAL" } });
    await expect(request(options)).rejects.toMatchObject({ status: 403, error: { code: "FORBIDDEN" } });
  });

  it("throws ApiClientError with the shared error code", async () => {
    const request = createApiClient({
      fetch: async () =>
        jsonResponse(404, { success: false, error: { code: "NOT_FOUND", message: "Not found", requestId: "req_1" } }),
    });

    await expect(request({ path: "/api/v1/x", schema: z.object({}) })).rejects.toMatchObject({
      status: 404,
      error: { code: "NOT_FOUND", requestId: "req_1" },
    });
  });

  it("treats unexpected payloads as INTERNAL errors", async () => {
    const request = createApiClient({
      fetch: async () => new Response("<html>bad gateway</html>", { status: 502 }),
      wake: { budgetMs: 0 },
    });

    const promise = request({ path: "/api/v1/x", schema: z.object({}) });
    await expect(promise).rejects.toBeInstanceOf(ApiClientError);
    await expect(promise).rejects.toMatchObject({ status: 502, error: { code: "INTERNAL" } });
  });

  it("returns undefined for 204 No Content when schema permits undefined", async () => {
    const request = createApiClient({ fetch: async () => new Response(null, { status: 204 }) });
    await expect(
      request({ path: "/api/v1/projects/p1", method: "DELETE", schema: z.undefined() }),
    ).resolves.toBeUndefined();
  });

  it("throws INTERNAL when a 204 No Content response violates a non-empty schema", async () => {
    const request = createApiClient({ fetch: async () => new Response(null, { status: 204 }) });
    await expect(request({ path: "/api/v1/projects/p1", schema: z.object({ id: z.string() }) })).rejects.toMatchObject({
      status: 204,
      error: { code: "INTERNAL" },
    });
  });
});

describe("api client while the API wakes up", () => {
  const ok = jsonResponse(200, { success: true, data: { id: "p1" } });
  const schema = z.object({ id: z.string() });
  function clock() {
    let time = 0;
    const waits: number[] = [];
    const waking: boolean[] = [];
    return {
      waits,
      waking,
      now: () => time,
      sleep: async (ms: number) => {
        waking.push(isServerWaking());
        waits.push(ms);
        time += ms;
      },
    };
  }

  it("[SC-DASH-006] retries a GET through gateway errors and lost connections, then returns the data", async () => {
    const fake = clock();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("<html>Service waking up</html>", { status: 503 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Starting" } }), {
          status: 504,
          headers: { "retry-after": "5" },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(ok);
    const changes: boolean[] = [];
    const unsubscribe = subscribeServerWaking(() => changes.push(isServerWaking()));
    const request = createApiClient({ fetch: fetchMock, wake: fake });

    await expect(request({ path: "/api/v1/projects/p1", schema })).resolves.toEqual({ id: "p1" });
    unsubscribe();
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fake.waits).toEqual([1_000, 2_000, 4_000, 5_000]);
    expect(fake.waking).toEqual([true, true, true, true]);
    expect(changes).toEqual([true, false]);
    expect(isServerWaking()).toBe(false);
  });

  it("[SC-DASH-006] gives up after the wake budget and reports the last answer", async () => {
    const fake = clock();
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("<html>Bad gateway</html>", { status: 502 }));
    const request = createApiClient({ fetch: fetchMock, wake: { ...fake, budgetMs: 10_000 } });

    await expect(request({ path: "/api/v1/projects/p1", schema })).rejects.toMatchObject({
      status: 502,
      error: { code: "INTERNAL" },
    });
    expect(fake.waits).toEqual([1_000, 2_000, 4_000]);
    expect(isServerWaking()).toBe(false);

    const offline = createApiClient({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
      wake: { ...clock(), budgetMs: 2_500 },
    });
    await expect(offline({ path: "/api/v1/projects/p1", schema })).rejects.toThrow("Failed to fetch");
    expect(isServerWaking()).toBe(false);
  });

  it("[SC-DASH-006] never retries writes, API errors without Retry-After, or cancelled requests", async () => {
    const fake = clock();
    const post = vi.fn<typeof fetch>(async () => new Response("<html>Bad gateway</html>", { status: 502 }));
    const write = createApiClient({ fetch: post, wake: fake });
    await expect(write({ path: "/api/v1/x", method: "POST", body: {}, schema })).rejects.toMatchObject({
      status: 502,
    });
    expect(post).toHaveBeenCalledTimes(1);

    const unavailable = vi.fn<typeof fetch>(async () =>
      jsonResponse(503, { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Try again." } }),
    );
    await expect(
      createApiClient({ fetch: unavailable, wake: fake })({ path: "/api/v1/x", schema }),
    ).rejects.toMatchObject({
      status: 503,
      error: { code: "SERVICE_UNAVAILABLE" },
    });
    expect(unavailable).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    const aborted = vi.fn<typeof fetch>(async () => {
      controller.abort();
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    await expect(
      createApiClient({ fetch: aborted, wake: fake })({ path: "/api/v1/x", schema, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(fake.waits).toEqual([]);
  });

  it("[SC-DASH-006] stops waiting as soon as the request is cancelled", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
    const request = createApiClient({ fetch: fetchMock });
    const pending = request({ path: "/api/v1/x", schema, signal: controller.signal });
    await vi.waitFor(() => expect(isServerWaking()).toBe(true));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isServerWaking()).toBe(false);
  });
});
