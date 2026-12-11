import { afterEach, expect, it, vi } from "vitest";
import {
  changeProjectQuarantines,
  listProjectQuarantines,
  quarantineDashboardPath,
  quarantineViewPath,
  readQuarantineView,
} from "./quarantines";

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

it("posts canonical selections once to the encoded project and preserves a mixed result", async () => {
  const id = "01950000-0000-7000-8000-000000000abc";
  const item = { id, ok: false, error: { code: "CONFLICT", message: "Already closed." } };
  const signal = new AbortController().signal;
  request.mockResolvedValueOnce({ success: true, data: [item] });
  await expect(
    changeProjectQuarantines("one/two", { quarantineIds: [id.toUpperCase()], action: { assigneeId: null } }, signal),
  ).resolves.toEqual([item]);
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: "/api/v1/projects/one%2Ftwo/quarantines/bulk",
      method: "POST",
      parseEnvelope: true,
      signal,
      body: { quarantineIds: [id], action: { assigneeId: null } },
    }),
  );
});

it("refuses unexpected result IDs or a missing result without trying the write again", async () => {
  const id = "01950000-0000-7000-8000-000000000abc";
  const other = "01950000-0000-7000-8000-000000000def";
  request.mockResolvedValueOnce({ data: [{ id: other }] }).mockResolvedValueOnce({ data: [] });
  for (let i = 0; i < 2; i++) {
    await expect(
      changeProjectQuarantines(
        "project",
        { quarantineIds: [id], action: { assigneeId: null } },
        new AbortController().signal,
      ),
    ).rejects.toThrow("Mismatched bulk quarantine response");
    expect(request).toHaveBeenCalledTimes(i + 1);
  }
});
