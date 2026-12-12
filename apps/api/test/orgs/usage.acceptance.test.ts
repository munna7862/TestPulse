/**
 * Acceptance s-135 (planning/slices/s-135-org-usage.md): GET /api/v1/orgs/:orgId/usage reports the plan's limits
 * and what counts against them, the same way ingest, invitations and project creation enforce them.
 */
import crypto from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { OrgUsage } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OrgService } from "../../src/modules/orgs";
import { callAs, createOrgTestApp, createUser, type TestUser } from "./helpers";

const testDb = useTestDatabase();
let app: FastifyInstance;

beforeAll(async () => {
  app = await createOrgTestApp(testDb.db);
});
afterAll(async () => {
  await app.close();
});

async function createOrg(owner: TestUser, name: string): Promise<string> {
  const res = await callAs(app, owner, "POST", "/api/v1/orgs", { name });
  if (res.statusCode !== 201) throw new Error(`create org failed: ${res.statusCode} ${res.body}`);
  return res.json<{ data: { id: string } }>().data.id;
}

function monthStart(offsetMonths = 0): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));
}

async function usageOf(user: TestUser, orgId: string): Promise<OrgUsage> {
  const res = await callAs(app, user, "GET", `/api/v1/orgs/${orgId}/usage`);
  expect(res.statusCode).toBe(200);
  return res.json<{ data: OrgUsage }>().data;
}

describe("Acceptance s-135: org usage", () => {
  it("[SC-PLAN-003] reports used and limit for runs before and after the monthly quota is exceeded", async () => {
    const owner = await createUser(app, testDb.db, "usage-owner@example.com");
    const orgId = await createOrg(owner, "Usage Org");

    const fresh = await usageOf(owner, orgId);
    expect(fresh).toEqual({
      planTier: "FREE",
      runs: {
        used: 0,
        limit: 500,
        periodStart: monthStart().toISOString(),
        resetsAt: monthStart(1).toISOString(),
      },
      members: { used: 1, limit: 3 },
      projects: { used: 0, limit: 2 },
      retentionDays: 7,
    });

    await testDb.db.organization.update({
      where: { id: orgId },
      data: { runQuotaMonth: monthStart(), runQuotaCount: 500 },
    });
    const full = await usageOf(owner, orgId);
    expect(full.runs).toMatchObject({ used: 500, limit: 500 });

    // A counter left over from an earlier month does not count: ingest resets it on the next run.
    await testDb.db.organization.update({
      where: { id: orgId },
      data: { runQuotaMonth: monthStart(-1), runQuotaCount: 500 },
    });
    expect((await usageOf(owner, orgId)).runs.used).toBe(0);

    await testDb.db.organization.update({ where: { id: orgId }, data: { planTier: "ENTERPRISE" } });
    const unlimited = await usageOf(owner, orgId);
    expect(unlimited).toMatchObject({
      planTier: "ENTERPRISE",
      runs: { limit: null },
      members: { limit: null },
      projects: { limit: null },
      retentionDays: 365,
    });
  });

  it("[SC-PLAN-003] counts members with active invitations and only live projects, for any member", async () => {
    const owner = await createUser(app, testDb.db, "usage-count-owner@example.com");
    const viewer = await createUser(app, testDb.db, "usage-count-viewer@example.com");
    const orgId = await createOrg(owner, "Usage Count Org");
    await testDb.db.orgMember.create({ data: { orgId, userId: viewer.id, role: "VIEWER" } });

    const now = Date.now();
    const invite = (email: string, extra: { expiresAt?: Date; revokedAt?: Date; acceptedAt?: Date } = {}) =>
      testDb.db.invitation.create({
        data: {
          orgId,
          email,
          role: "MEMBER",
          tokenHash: crypto.randomUUID(),
          invitedById: owner.id,
          expiresAt: new Date(now + 86_400_000),
          ...extra,
        },
      });
    await invite("pending@example.com");
    await invite("expired@example.com", { expiresAt: new Date(now - 1_000) });
    await invite("revoked@example.com", { revokedAt: new Date(now - 1_000) });
    await invite("accepted@example.com", { acceptedAt: new Date(now - 1_000) });

    await testDb.db.project.create({ data: { orgId, name: "Live", slug: "live" } });
    await testDb.db.project.create({ data: { orgId, name: "Gone", slug: "gone", deletedAt: new Date() } });

    const usage = await usageOf(viewer, orgId);
    expect(usage.members).toEqual({ used: 3, limit: 3 });
    expect(usage.projects).toEqual({ used: 1, limit: 2 });
  });

  it("[SC-PLAN-003] hides another org's usage and reports a deleted org as not found", async () => {
    const owner = await createUser(app, testDb.db, "usage-tenant-owner@example.com");
    const outsider = await createUser(app, testDb.db, "usage-tenant-outsider@example.com");
    const orgId = await createOrg(owner, "Usage Tenant Org");

    const denied = await callAs(app, outsider, "GET", `/api/v1/orgs/${orgId}/usage`);
    expect(denied.statusCode).toBe(404);
    const anonymous = await callAs(app, null, "GET", `/api/v1/orgs/${orgId}/usage`);
    expect(anonymous.statusCode).toBe(401);

    const service = new OrgService(testDb.db);
    await testDb.db.organization.update({ where: { id: orgId }, data: { deletedAt: new Date() } });
    await expect(service.usage({ orgId, userId: owner.id, role: "OWNER", minRole: "VIEWER" })).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
