import { afterEach, expect, it, vi } from "vitest";
import { listProjectQuarantines, quarantineDashboardPath, quarantineViewPath, readQuarantineView } from "./quarantines";

const request = vi.hoisted(() => vi.fn());
vi.mock("./api-client", () => ({ createApiClient: () => request }));
afterEach(() => request.mockReset());

it("encodes the project dashboard path by segment", () => {
  expect(quarantineDashboardPath("acme labs", "web/admin")).toBe("/o/acme%20labs/p/web%2Fadmin/quarantines");
});

it("passes an exact status filter, cursor and abort signal", async () => {
  const signal = new AbortController().signal;
  const page = { success: true, data: [], meta: { cursor: null, limit: 25 } };
  request.mockResolvedValueOnce(page);
  await expect(listProjectQuarantines("project", "ACTIVE", "page-id", signal)).resolves.toEqual(page);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: "/api/v1/projects/project/quarantines?status=ACTIVE&cursor=page-id",
      parseEnvelope: true,
      signal,
    }),
  );
});

it("rejects an unexpected status group or project before rendering", async () => {
  request.mockResolvedValueOnce({ data: [{ projectId: "project", status: "INVESTIGATING" }] });
  request.mockResolvedValueOnce({ data: [{ projectId: "other", status: "ACTIVE" }] });
  for (let i = 0; i < 2; i++) {
    await expect(listProjectQuarantines("project", "ACTIVE", null, new AbortController().signal)).rejects.toThrow(
      "Mismatched quarantine page",
    );
  }
});

it("sanitizes repeated and incompatible filters and keeps a false marker", () => {
  expect(
    readQuarantineView({
      view: "closed",
      status: "ACTIVE",
      assigneeId: "invalid",
      overdue: "false",
      escalated: ["true", "false"],
      cursor: "foreign",
    }),
  ).toEqual({ view: "closed", status: undefined, assigneeId: undefined, escalated: undefined, overdue: false });
});

it("drops a status from the other view but keeps compatible filters in the URL", () => {
  expect(
    quarantineViewPath("/quarantines", { view: "closed", status: "ACTIVE", assigneeId: "unassigned", overdue: false }),
  ).toBe("/quarantines?view=closed&assigneeId=unassigned&overdue=false");
});
