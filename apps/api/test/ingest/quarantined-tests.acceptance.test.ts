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

const database = useTestDatabase();
const now = new Date("2026-12-11T08:00:00Z");
const endpoint = "/api/v1/ingest/quarantined-tests";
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

async function organization(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const user = await db.user.create({ data: { name: "Member", email: slug + "@example.test" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  return { orgId: org.id, userId: user.id };
}

async function project(ctx: Awaited<ReturnType<typeof organization>>, slug: string) {
  const { db } = database;
  const created = await db.project.create({ data: { orgId: ctx.orgId, name: slug, slug } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  const key = await db.apiKey.create({
    data: { ...hashed, orgId: ctx.orgId, projectId: created.id, createdById: ctx.userId, name: "CI" },
  });
  return { ctx: { ...ctx, projectId: created.id }, key: plaintextKey, keyId: key.id };
}

async function makeCase(ctx: { projectId: string }, title: string) {
  const { db } = database;
  const filePath = title + ".spec.ts";
  const suite = await db.testSuite.create({ data: { projectId: ctx.projectId, filePath, name: title } });
  const identifier = await fingerprintTest({ filePath, titlePath: [title] });
  return db.testCase.create({
    data: {
      projectId: ctx.projectId,
      suiteId: suite.id,
      identifier,
      title,
      titlePath: [title],
      lastStatus: "FAILED",
      lastSeenAt: now,
    },
  });
}

function read(key?: string, url = endpoint) {
  return app.inject({ method: "GET", url, headers: key ? { authorization: "Bearer " + key } : {} });
}

it("[SC-QUA-035] returns only actual open fingerprints from the key's exact project", async () => {
  const db = database.db;
  const org = await organization("open-fingerprints");
  const primary = await project(org, "primary");
  const sibling = await project(org, "sibling");
  const other = await project(await organization("other-org"), "primary");
  const [active, investigating, closed, stale, foreign, outside] = await Promise.all([
    makeCase(primary.ctx, "active"),
    makeCase(primary.ctx, "investigating"),
    makeCase(primary.ctx, "closed"),
    makeCase(primary.ctx, "stale-flag"),
    makeCase(sibling.ctx, "sibling"),
    makeCase(other.ctx, "outside"),
  ]);
  const body = { reason: "Private quarantine reason" };
  await openQuarantine(db, primary.ctx, active.id, body, now);
  const investigatingRecord = await openQuarantine(db, primary.ctx, investigating.id, body, now);
  await changeQuarantine(db, primary.ctx, investigatingRecord.id, { status: "INVESTIGATING" }, now);
  const closedRecord = await openQuarantine(db, primary.ctx, closed.id, body, now);
  await changeQuarantine(db, primary.ctx, closedRecord.id, { status: "RESOLVED", note: "Fixed" }, now);
  await db.testCase.update({ where: { id: stale.id }, data: { isQuarantined: true } });
  await openQuarantine(db, sibling.ctx, foreign.id, body, now);
  await openQuarantine(db, other.ctx, outside.id, body, now);

  const [main, separate, foreignOrg] = await Promise.all([read(primary.key), read(sibling.key), read(other.key)]);
  expect([main.statusCode, separate.statusCode, foreignOrg.statusCode]).toEqual([200, 200, 200]);
  expect(main.json()).toEqual({
    identifiers: [active.identifier, investigating.identifier].sort(),
    generatedAt: now.toISOString(),
  });
  expect(main.headers["cache-control"]).toBe("private, no-store");
  expect(separate.json()).toEqual({ identifiers: [foreign.identifier], generatedAt: now.toISOString() });
  expect(foreignOrg.json()).toEqual({ identifiers: [outside.identifier], generatedAt: now.toISOString() });
});

it("[SC-QUA-036] returns an empty list for a valid unused project and rejects bad or spoofed requests", async () => {
  const db = database.db;
  const org = await organization("empty-fingerprints");
  const empty = await project(org, "empty");
  const invalid = generateApiKeySecret().plaintextKey;
  const revoked = await project(org, "revoked");
  const expired = await project(org, "expired");
  const deleted = await project(org, "deleted");
  await db.apiKey.update({ where: { id: revoked.keyId }, data: { revokedAt: now } });
  await db.apiKey.update({ where: { id: expired.keyId }, data: { expiresAt: now } });
  await db.project.update({ where: { id: deleted.ctx.projectId }, data: { deletedAt: now } });

  const response = await read(empty.key);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ identifiers: [], generatedAt: now.toISOString() });
  const rejected = await Promise.all([read(), read(invalid), read(revoked.key), read(expired.key), read(deleted.key)]);
  expect(rejected.map((r) => r.statusCode)).toEqual([401, 401, 401, 401, 401]);
  for (const error of rejected) expect(error.json()).toMatchObject({ error: { code: "INVALID_API_KEY" } });
  expect((await read(empty.key, endpoint + "?projectId=" + revoked.ctx.projectId)).statusCode).toBe(400);
});
