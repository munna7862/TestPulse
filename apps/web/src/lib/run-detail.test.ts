import type { Org, Project } from "@testpulse/shared";
import { describe, expect, it, vi } from "vitest";
import { ApiClientError } from "./api-client";
import { failureText, isRunAccessError, readRunNumber, resolveRunProject } from "./run-detail";

const org = {
  id: "org-id",
  name: "Example",
  slug: "example",
  planTier: "FREE",
  role: "VIEWER",
  createdAt: "2026-12-08T00:00:00.000Z",
} satisfies Org;
const project = {
  id: "project-id",
  orgId: org.id,
  name: "Web",
  slug: "web",
  description: null,
  defaultBranch: "main",
  slaDays: 14,
  retentionDays: 30,
  flakyWindow: 10,
  flakyThreshold: 3,
  trackedBranches: ["main"],
  role: "VIEWER",
  createdAt: org.createdAt,
  updatedAt: org.createdAt,
} satisfies Project;

describe("run detail helpers", () => {
  it("accepts only canonical positive 32-bit run numbers", () => {
    expect(readRunNumber("1")).toBe(1);
    expect(readRunNumber("2147483647")).toBe(2147483647);
    for (const value of ["0", "01", "12abc", "-1", "2147483648", "10000000000", "1\n"]) {
      expect(readRunNumber(value)).toBeNull();
    }
  });

  it("resolves only the URL's exact organization and its own project's slug", async () => {
    const signal = new AbortController().signal;
    const listOrgs = vi.fn().mockResolvedValue([{ ...org, id: "other-org", slug: "other" }, org]);
    const listProjects = vi.fn().mockResolvedValue([{ ...project, orgId: "other-org" }, project]);
    expect(await resolveRunProject("missing", "web", signal, { listOrgs, listProjects })).toBeNull();
    expect(listProjects).not.toHaveBeenCalled();
    expect(await resolveRunProject("example", "web", signal, { listOrgs, listProjects })).toEqual({ org, project });
    expect(listProjects).toHaveBeenCalledWith(org.id, signal);
    expect(await resolveRunProject("example", "missing", signal, { listOrgs, listProjects })).toBeNull();
  });

  it("strips ANSI without treating markup as HTML and handles absent fields", () => {
    expect(failureText("\u001b[31m<strong>Failure</strong>\u001b[0m", null)).toEqual({
      message: "<strong>Failure</strong>",
      stack: "",
    });
    expect(failureText(null, "at test\n  at runner").stack).toBe("at test\n  at runner");
  });

  it("distinguishes denied or missing access from transient failures", () => {
    for (const status of [401, 403, 404]) {
      expect(isRunAccessError(new ApiClientError(status, { code: "INTERNAL", message: "Failed" }))).toBe(true);
    }
    expect(isRunAccessError(new ApiClientError(500, { code: "INTERNAL", message: "Failed" }))).toBe(false);
    expect(isRunAccessError(new Error("offline"))).toBe(false);
  });
});
