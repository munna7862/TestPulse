import { useTestDatabase } from "@testpulse/db/testing";
import { fingerprintTest } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import { MemoryRateLimitStore } from "../../src/modules/auth/rate-limiter";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";

// FR-ING-06: the reporter's quarantine list holds only open quarantines of the key's own project.
const database = useTestDatabase();
const now = new Date("2026-12-27T00:00:00Z");
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test", APP_URL: "https://testpulse.example" }),
    db: database.db,
    rateLimitStore: new MemoryRateLimitStore(),
    ingestClock: () => now,
  });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

async function projectWithKey(orgId: string, userId: string, slug: string) {
  const { db } = database;
  const project = await db.project.create({ data: { orgId, name: slug, slug } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  await db.apiKey.create({ data: { ...hashed, orgId, projectId: project.id, createdById: userId, name: "CI" } });
  return { ctx: { orgId, userId, projectId: project.id }, key: plaintextKey };
}

async function testCase(projectId: string, title: string) {
  const { db } = database;
  const filePath = `${title}.spec.ts`;
  const suite = await db.testSuite.create({ data: { projectId, filePath, name: title } });
  const identifier = await fingerprintTest({ filePath, titlePath: [title] });
  return db.testCase.create({
    data: {
      projectId,
      suiteId: suite.id,
      identifier,
      title,
      titlePath: [title],
      lastStatus: "FAILED",
      lastSeenAt: now,
    },
  });
}

it("[SC-ING-012] lists only the open quarantines of the key's project, not closed ones or another project's", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Ingest quarantine", slug: "ingest-quarantine" } });
  const user = await db.user.create({ data: { name: "Member", email: "ingest-quarantine@example.test" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  const mine = await projectWithKey(org.id, user.id, "mine");
  const other = await projectWithKey(org.id, user.id, "other");

  const [open, dismissed, resolved, reopened, otherOpen] = await Promise.all([
    testCase(mine.ctx.projectId, "open"),
    testCase(mine.ctx.projectId, "dismissed"),
    testCase(mine.ctx.projectId, "resolved"),
    testCase(mine.ctx.projectId, "reopened"),
    testCase(other.ctx.projectId, "other-open"),
  ]);
  const reason = { reason: "Times out on CI" };
  await openQuarantine(db, mine.ctx, open.id, reason, now);
  const dismissedRecord = await openQuarantine(db, mine.ctx, dismissed.id, reason, now);
  await changeQuarantine(db, mine.ctx, dismissedRecord.id, { status: "DISMISSED", note: "Not flaky" }, now);
  const resolvedRecord = await openQuarantine(db, mine.ctx, resolved.id, reason, now);
  await changeQuarantine(db, mine.ctx, resolvedRecord.id, { status: "RESOLVED", note: "Fixed" }, now);
  const firstRecord = await openQuarantine(db, mine.ctx, reopened.id, reason, now);
  await changeQuarantine(db, mine.ctx, firstRecord.id, { status: "RESOLVED", note: "Fixed once" }, now);
  await openQuarantine(db, mine.ctx, reopened.id, reason, now);
  await openQuarantine(db, other.ctx, otherOpen.id, reason, now);

  const response = await app.inject({
    method: "GET",
    url: "/api/v1/ingest/quarantined-tests",
    headers: { authorization: `Bearer ${mine.key}` },
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    identifiers: [open.identifier, reopened.identifier].sort(),
    generatedAt: now.toISOString(),
  });
});
