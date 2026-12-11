import { afterEach, expect, it, vi } from "vitest";
import {
  changeProjectQuarantines,
  fetchQuarantineCsv,
  formatQuarantineDuration,
  formatQuarantineRate,
  listProjectQuarantines,
  quarantineDashboardPath,
  quarantineHistoryPath,
  quarantineViewPath,
  readProjectQuarantine,
  readQuarantineMetrics,
  readQuarantineView,
} from "./quarantines";

const request = vi.hoisted(() => vi.fn());
vi.mock("./api-client", async (loadOriginal) => ({
  ...(await loadOriginal<Record<string, unknown>>()),
  createApiClient: () => request,
}));
afterEach(() => {
  request.mockReset();
  vi.unstubAllGlobals();
});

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

it("fetches CSV only from the scoped project with the export filters and no cache", async () => {
  const requestCsv = vi
    .fn()
    .mockResolvedValueOnce(new Response('"id"\r\n', { headers: { "content-type": "text/csv; charset=utf-8" } }));
  vi.stubGlobal("fetch", requestCsv);
  const signal = new AbortController().signal;
  const blob = await fetchQuarantineCsv("one/two", { status: "RESOLVED", overdue: false }, signal);
  expect(await blob.text()).toBe('"id"\r\n');
  expect(requestCsv).toHaveBeenCalledOnce();
  expect(requestCsv).toHaveBeenCalledWith(
    "/api/v1/projects/one%2Ftwo/quarantines/export.csv?status=RESOLVED&overdue=false",
    {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { accept: "text/csv" },
      signal,
    },
  );
});

it("preserves status for failed exports and never saves a non-CSV response", async () => {
  const requestCsv = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { success: false, error: { code: "PAYLOAD_TOO_LARGE", message: "Limit exceeded." } },
        { status: 413 },
      ),
    )
    .mockResolvedValueOnce(new Response("<html></html>", { headers: { "content-type": "text/html" } }));
  vi.stubGlobal("fetch", requestCsv);
  const signal = new AbortController().signal;
  await expect(fetchQuarantineCsv("project", {}, signal)).rejects.toMatchObject({ status: 413 });
  await expect(fetchQuarantineCsv("project", {}, signal)).rejects.toThrow("The server did not return a CSV file.");
  expect(requestCsv).toHaveBeenCalledTimes(2);
});

it("generates history links only for a validated quarantine UUID", () => {
  const id = "01950000-0000-7000-8000-000000000abc";
  expect(quarantineHistoryPath("org name", "project/test", id.toUpperCase())).toBe(
    "/o/org%20name/p/project%2Ftest/quarantines/" + id,
  );
  expect(quarantineHistoryPath("org", "project", "../another")).toBeNull();
});

it("requests a cursor from the exact project record and rejects mismatched records", async () => {
  const signal = new AbortController().signal;
  const response = { data: { id: "record", projectId: "project/a" }, meta: { cursor: null, limit: 20 } };
  request.mockResolvedValueOnce(response);
  await expect(readProjectQuarantine("project/a", "record", "cursor+1", signal)).resolves.toEqual(response);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: "/api/v1/projects/project%2Fa/quarantines/record?cursor=cursor%2B1",
      parseEnvelope: true,
      signal,
    }),
  );
  for (const data of [
    { ...response.data, id: "other" },
    { ...response.data, projectId: "other" },
  ]) {
    request.mockResolvedValueOnce({ ...response, data });
    await expect(readProjectQuarantine("project/a", "record", null, signal)).rejects.toThrow(
      "Mismatched quarantine record",
    );
  }
});

it("[SC-QUA-074] reads project quarantine metrics through the encoded project path", async () => {
  const signal = new AbortController().signal;
  const data = {
    openCount: 1,
    escalatedOpenCount: 0,
    overdueOpenCount: 0,
    resolvedCount: 0,
    dismissedCount: 0,
    mttrMs: null,
    meanTimeToDismissMs: null,
    resolutionRate: null,
    resolvedWithinSlaRate: null,
  };
  request.mockResolvedValueOnce({ success: true, data });
  await expect(readQuarantineMetrics("project/1", signal)).resolves.toEqual(data);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({ path: "/api/v1/projects/project%2F1/quarantines/metrics", parseEnvelope: true, signal }),
  );
});

it("[SC-QUA-074] formats mean durations and rates, with a dash when there is no data", () => {
  const hour = 3_600_000;
  expect(formatQuarantineDuration(null)).toBe("—");
  expect(formatQuarantineDuration(59 * 60_000)).toBe("under 1 hour");
  expect(formatQuarantineDuration(hour)).toBe("1 hour");
  expect(formatQuarantineDuration(5.4 * hour)).toBe("5 hours");
  expect(formatQuarantineDuration(23.7 * hour)).toBe("1 day");
  expect(formatQuarantineDuration(24 * hour)).toBe("1 day");
  expect(formatQuarantineDuration(4.24 * 24 * hour)).toBe("4.2 days");
  expect(formatQuarantineRate(null)).toBe("—");
  expect(formatQuarantineRate(0)).toBe("0%");
  expect(formatQuarantineRate(0.6667)).toBe("67%");
  expect(formatQuarantineRate(1)).toBe("100%");
});
