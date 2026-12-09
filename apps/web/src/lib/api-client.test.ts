import { describe, expect, it, vi } from "vitest";
import { ProjectRunListResponseSchema, RealtimeTicketResponseSchema } from "@testpulse/shared";
import { z } from "zod";
import { ApiClientError, createApiClient } from "./api-client";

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
    const request = createApiClient({ fetch: async () => new Response("<html>bad gateway</html>", { status: 502 }) });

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
