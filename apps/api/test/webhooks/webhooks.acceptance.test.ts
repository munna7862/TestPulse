import crypto from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { CreatedWebhook, Webhook } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { decryptSecret } from "../../src/lib/secret-box";
import { TestMailer } from "../../src/lib/mailer";
import { callAs, createOrgTestApp, createUser, ORIGIN } from "../orgs/helpers";

const database = useTestDatabase();
const encryptionKey = crypto.randomBytes(32);
let app: FastifyInstance;
let unconfigured: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({
      NODE_ENV: "production",
      AUTH_RATE_LIMIT_LOGIN_PER_MINUTE: "1000",
      AUTH_RATE_LIMIT_LOGIN_PER_EMAIL_PER_15_MIN: "1000",
      AUTH_RATE_LIMIT_RECOVERY_PER_HOUR: "1000",
      AUTH_RATE_LIMIT_RECOVERY_PER_EMAIL_PER_HOUR: "1000",
      AUTH_GENERIC_RESPONSE_MIN_MS: "0",
      JWT_ACCESS_SECRET: "test-access-secret-at-least-32-chars-long",
      JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-chars-long",
      APP_URL: ORIGIN,
      WEB_ORIGIN: ORIGIN,
      WEBHOOK_SECRET_ENCRYPTION_KEY: encryptionKey.toString("base64"),
    }),
    db: database.db,
    mailer: new TestMailer(),
    logger: false,
  });
  await app.ready();
  unconfigured = await createOrgTestApp(database.db);
});
afterAll(async () => {
  await app.close();
  await unconfigured.close();
});

const listUrl = (projectId: string) => `/api/v1/projects/${projectId}/webhooks`;
const itemUrl = (projectId: string, webhookId: string) => `/api/v1/projects/${projectId}/webhooks/${webhookId}`;
const hook = { url: "https://hooks.example.com/testpulse?team=qa", events: ["run.failed", "quarantine.created"] };

async function prepare(slug: string) {
  const { db } = database;
  const owner = await createUser(app, db, `${slug}-owner@example.test`);
  const admin = await createUser(app, db, `${slug}-admin@example.test`);
  const member = await createUser(app, db, `${slug}-member@example.test`);
  const viewer = await createUser(app, db, `${slug}-viewer@example.test`);
  const outsider = await createUser(app, db, `${slug}-outsider@example.test`);
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  const other = await db.organization.create({ data: { name: "Other", slug: `${slug}-other` } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: owner.id, role: "OWNER" },
      { orgId: org.id, userId: admin.id, role: "ADMIN" },
      { orgId: org.id, userId: member.id, role: "MEMBER" },
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: other.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  const web = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const api = await db.project.create({ data: { orgId: org.id, name: "Api", slug: "api" } });
  const foreign = await db.project.create({ data: { orgId: other.id, name: "Foreign", slug: "foreign" } });
  return { db, owner, admin, member, viewer, outsider, web, api, foreign };
}

it("[SC-WH-001] shows the signing secret once, stores it encrypted, and keeps webhooks to admins", async () => {
  const { db, owner, admin, member, viewer, web } = await prepare("webhook-crud");
  const created = await callAs(app, admin, "POST", listUrl(web.id), hook);
  expect(created.statusCode).toBe(201);
  expect(created.headers["cache-control"]).toBe("no-store");
  const body = created.json<{ data: CreatedWebhook }>().data;
  expect(body).toMatchObject({
    url: hook.url,
    events: hook.events,
    active: true,
    projectId: web.id,
    createdById: admin.id,
  });
  expect(body.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);

  const row = await db.webhook.findFirstOrThrow({ where: { id: body.id } });
  expect(row.secretCiphertext).not.toContain(body.secret.slice(6, 20));
  expect(decryptSecret(encryptionKey, row.secretCiphertext, `webhook:${web.id}`)).toBe(body.secret);
  expect(() => decryptSecret(encryptionKey, row.secretCiphertext, "webhook:another-project")).toThrow();

  const listed = await callAs(app, owner, "GET", listUrl(web.id));
  expect(listed.statusCode).toBe(200);
  expect(listed.json<{ data: Webhook[] }>().data).toEqual([
    {
      id: body.id,
      projectId: web.id,
      url: hook.url,
      events: hook.events,
      active: true,
      createdById: admin.id,
      createdAt: body.createdAt,
      updatedAt: body.updatedAt,
    },
  ]);
  expect(listed.body).not.toContain("whsec_");

  for (const user of [member, viewer]) {
    expect((await callAs(app, user, "GET", listUrl(web.id))).statusCode).toBe(403);
    expect((await callAs(app, user, "POST", listUrl(web.id), hook)).statusCode).toBe(403);
    expect((await callAs(app, user, "PATCH", itemUrl(web.id, body.id), { active: false })).statusCode).toBe(403);
    expect((await callAs(app, user, "DELETE", itemUrl(web.id, body.id))).statusCode).toBe(403);
    expect((await callAs(app, user, "POST", `${itemUrl(web.id, body.id)}/rotate-secret`)).statusCode).toBe(403);
  }

  const audit = await db.auditEvent.findFirstOrThrow({ where: { action: "webhook.created", targetId: body.id } });
  expect(audit.metadata).toEqual({ host: "hooks.example.com", events: "run.failed,quarantine.created" });
  expect(JSON.stringify(audit)).not.toContain("whsec_");
});

it("[SC-WH-001] edits, rotates and deletes a webhook only inside its own project", async () => {
  const { db, admin, outsider, web, api, foreign } = await prepare("webhook-edit");
  const created = (await callAs(app, admin, "POST", listUrl(web.id), hook)).json<{ data: CreatedWebhook }>().data;

  const edited = await callAs(app, admin, "PATCH", itemUrl(web.id, created.id), {
    events: ["test.flaky_detected"],
    active: false,
  });
  expect(edited.statusCode).toBe(200);
  expect(edited.json<{ data: Webhook }>().data).toMatchObject({
    url: hook.url,
    events: ["test.flaky_detected"],
    active: false,
  });

  const rotated = await callAs(app, admin, "POST", `${itemUrl(web.id, created.id)}/rotate-secret`);
  expect(rotated.statusCode).toBe(200);
  expect(rotated.headers["cache-control"]).toBe("no-store");
  const secret = rotated.json<{ data: { secret: string } }>().data.secret;
  expect(secret).not.toBe(created.secret);
  const row = await db.webhook.findFirstOrThrow({ where: { id: created.id } });
  expect(decryptSecret(encryptionKey, row.secretCiphertext, `webhook:${web.id}`)).toBe(secret);

  // The sibling project, another org's project and malformed IDs all look like a missing webhook.
  for (const url of [
    itemUrl(api.id, created.id),
    itemUrl(web.id, crypto.randomUUID()),
    itemUrl(web.id, "not-a-uuid"),
  ]) {
    expect((await callAs(app, admin, "PATCH", url, { active: true })).statusCode).toBe(404);
    expect((await callAs(app, admin, "POST", `${url}/rotate-secret`)).statusCode).toBe(404);
    expect((await callAs(app, admin, "DELETE", url)).statusCode).toBe(404);
  }
  expect((await callAs(app, admin, "GET", listUrl(api.id))).json<{ data: Webhook[] }>().data).toEqual([]);
  expect((await callAs(app, outsider, "GET", listUrl(web.id))).statusCode).toBe(404);
  expect((await callAs(app, admin, "GET", listUrl(foreign.id))).statusCode).toBe(404);

  expect((await callAs(app, admin, "DELETE", itemUrl(web.id, created.id))).statusCode).toBe(204);
  expect((await callAs(app, admin, "DELETE", itemUrl(web.id, created.id))).statusCode).toBe(404);
  expect(await db.auditEvent.count({ where: { targetId: created.id } })).toBe(4);
});

it("[SC-WH-001] refuses unsafe URLs, bad event lists and more than 10 webhooks per project", async () => {
  const { admin, web } = await prepare("webhook-validation");
  const invalid = [
    { ...hook, url: "http://hooks.example.com/x" },
    { ...hook, url: "https://127.0.0.1/x" },
    { ...hook, url: "https://[::1]/x" },
    { ...hook, url: "https://user:pass@hooks.example.com/x" },
    { ...hook, url: "https://localhost/x" },
    { ...hook, url: "https://metadata.google.internal/computeMetadata" },
    { ...hook, url: "https://printer.local/x" },
    { ...hook, events: [] },
    { ...hook, events: ["run.failed", "run.failed"] },
    { ...hook, events: ["user.deleted"] },
    { ...hook, secret: "mine" },
  ];
  for (const payload of invalid) {
    const response = await callAs(app, admin, "POST", listUrl(web.id), payload);
    expect(response.statusCode, JSON.stringify(payload)).toBe(400);
  }
  const first = (await callAs(app, admin, "POST", listUrl(web.id), hook)).json<{ data: CreatedWebhook }>().data;
  expect((await callAs(app, admin, "PATCH", itemUrl(web.id, first.id), {})).statusCode).toBe(400);
  expect(
    (await callAs(app, admin, "PATCH", itemUrl(web.id, first.id), { url: "https://x.internal/" })).statusCode,
  ).toBe(400);

  for (let i = 1; i < 10; i += 1) {
    expect(
      (await callAs(app, admin, "POST", listUrl(web.id), { ...hook, url: `https://hooks.example.com/${i}` }))
        .statusCode,
    ).toBe(201);
  }
  const eleventh = await callAs(app, admin, "POST", listUrl(web.id), hook);
  expect(eleventh.statusCode).toBe(409);
  expect(eleventh.json<{ error: { code: string } }>().error.code).toBe("CONFLICT");
});

it("[SC-WH-001] refuses to create or rotate secrets when the server has no encryption key", async () => {
  const { admin, web } = await prepare("webhook-unconfigured");
  const created = (await callAs(app, admin, "POST", listUrl(web.id), hook)).json<{ data: CreatedWebhook }>().data;
  const refused = await callAs(unconfigured, admin, "POST", listUrl(web.id), hook);
  expect(refused.statusCode).toBe(503);
  expect(refused.json<{ error: { code: string } }>().error.code).toBe("SERVICE_UNAVAILABLE");
  expect((await callAs(unconfigured, admin, "POST", `${itemUrl(web.id, created.id)}/rotate-secret`)).statusCode).toBe(
    503,
  );
  expect((await callAs(unconfigured, admin, "GET", listUrl(web.id))).json<{ data: Webhook[] }>().data).toHaveLength(1);
  expect((await callAs(unconfigured, admin, "PATCH", itemUrl(web.id, created.id), { active: false })).statusCode).toBe(
    200,
  );
});
