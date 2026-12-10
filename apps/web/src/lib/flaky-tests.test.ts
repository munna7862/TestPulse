import { afterEach, describe, expect, it, vi } from "vitest";
import { flakyTestsDashboardPath, listFlakyTests } from "./flaky-tests";

const request = vi.hoisted(() => vi.fn());
vi.mock("./api-client", () => ({ createApiClient: () => request }));
afterEach(() => request.mockReset());

describe("project flaky-test client", () => {
  it("encodes both workspace URL segments", () => {
    expect(flakyTestsDashboardPath("acme labs", "web/admin")).toBe("/o/acme%20labs/p/web%2Fadmin/flaky");
  });

  it("forwards the exact cursor and abort signal to the scoped endpoint", async () => {
    const signal = new AbortController().signal;
    const page = { success: true, data: [], meta: { cursor: null, limit: 25 } };
    request.mockResolvedValueOnce(page);
    await expect(listFlakyTests("project", "a_b-d", signal)).resolves.toEqual(page);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/api/v1/projects/project/flaky-tests?cursor=a_b-d",
        parseEnvelope: true,
        signal,
      }),
    );
  });

  it("rejects the entire response if a row claims a different project", async () => {
    request.mockResolvedValueOnce({ data: [{ projectId: "other" }] });
    await expect(listFlakyTests("project", null, new AbortController().signal)).rejects.toThrow(
      "Mismatched flaky-test project",
    );
  });
});
