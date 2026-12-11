import { createTenantDb } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import type { NotificationPreference } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applyNotificationPreferences } from "../../src/modules/notifications/notification-preference-routing";
import { callAs, createOrgTestApp, createUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
beforeAll(async () => {
  app = await createOrgTestApp(database.db);
});
afterAll(async () => {
  await app.close();
});

type Body = { success: true; data: NotificationPreference[] };
const defaultsUrl = (projectId: string) => `/api/v1/projects/${projectId}/notification-defaults`;
const preferencesUrl = (projectId: string) => `/api/v1/projects/${projectId}/notification-preferences`;
const byType = (body: Body) => new Map(body.data.map((item) => [item.eventType, item]));

async function prepare(slug: string) {
  const { db } = database;
  const admin = await createUser(app, db, `${slug}-admin@example.test`);
  const member = await createUser(app, db, `${slug}-member@example.test`);
  const viewer = await createUser(app, db, `${slug}-viewer@example.test`);
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: admin.id, role: "ADMIN" },
      { orgId: org.id, userId: member.id, role: "MEMBER" },
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
    ],
  });
  const web = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const api = await db.project.create({ data: { orgId: org.id, name: "Api", slug: "api" } });
  return { db, org, admin, member, viewer, web, api };
}

it("[SC-NOT-023] lets admins set project defaults that members without a choice follow", async () => {
  const { admin, member, viewer, web, api } = await prepare("defaults-api");
  const before = (await callAs(app, viewer, "GET", defaultsUrl(web.id))).json<Body>();
  expect(before.data.every((item) => item.isDefault && item.channels.join() === "IN_APP,EMAIL")).toBe(true);

  const saved = await callAs(app, admin, "PUT", defaultsUrl(web.id), {
    preferences: [
      { eventType: "quarantine.sla_warning", channels: ["IN_APP"] },
      { eventType: "quarantine.overdue", channels: ["EMAIL", "IN_APP"] },
    ],
  });
  expect(saved.statusCode).toBe(200);
  expect(byType(saved.json<Body>()).get("quarantine.sla_warning")).toEqual({
    eventType: "quarantine.sla_warning",
    channels: ["IN_APP"],
    isDefault: false,
  });
  expect(byType(saved.json<Body>()).get("quarantine.overdue")?.channels).toEqual(["IN_APP", "EMAIL"]);

  for (const user of [member, viewer]) {
    const refused = await callAs(app, user, "PUT", defaultsUrl(web.id), {
      preferences: [{ eventType: "quarantine.sla_warning", channels: [] }],
    });
    expect(refused.statusCode).toBe(403);
  }

  // A member without a choice sees the project default; their own choice wins over it.
  const followed = byType((await callAs(app, member, "GET", preferencesUrl(web.id))).json<Body>());
  expect(followed.get("quarantine.sla_warning")).toEqual({
    eventType: "quarantine.sla_warning",
    channels: ["IN_APP"],
    isDefault: true,
  });
  await callAs(app, member, "PUT", preferencesUrl(web.id), {
    preferences: [{ eventType: "quarantine.sla_warning", channels: ["EMAIL"] }],
  });
  const own = byType((await callAs(app, member, "GET", preferencesUrl(web.id))).json<Body>());
  expect(own.get("quarantine.sla_warning")).toEqual({
    eventType: "quarantine.sla_warning",
    channels: ["EMAIL"],
    isDefault: false,
  });

  // Defaults belong to one project.
  const other = (await callAs(app, admin, "GET", defaultsUrl(api.id))).json<Body>();
  expect(other.data.every((item) => item.isDefault)).toBe(true);
});

it("[SC-NOT-006] routes a member who turned email off to in-app only, and another member by the project defaults", async () => {
  const { db, org, admin, member, viewer, web } = await prepare("defaults-route");
  await callAs(app, admin, "PUT", defaultsUrl(web.id), {
    preferences: [{ eventType: "quarantine.sla_warning", channels: ["EMAIL"] }],
  });
  await callAs(app, member, "PUT", preferencesUrl(web.id), {
    preferences: [{ eventType: "quarantine.sla_warning", channels: ["IN_APP"] }],
  });
  const now = new Date("2026-12-12T03:00:00.000Z");
  const row = (userId: string, type: string) => ({
    orgId: org.id,
    projectId: web.id,
    userId,
    type,
    title: "t",
    body: "b",
    linkPath: "/o/acme/p/web",
    dedupeKey: `${userId}:${type}`,
  });
  const routed = await createTenantDb(db, { orgId: org.id, projectId: web.id }).$transaction((tx) =>
    applyNotificationPreferences(
      tx,
      [
        row(member.id, "quarantine.sla_warning"),
        row(viewer.id, "quarantine.sla_warning"),
        row(viewer.id, "quarantine.overdue"),
      ],
      now,
    ),
  );
  expect(routed.map((r) => [r.userId === member.id ? "member" : "viewer", r.type, r.inApp, r.emailHandledAt])).toEqual([
    ["member", "quarantine.sla_warning", true, now],
    ["viewer", "quarantine.sla_warning", false, null],
    ["viewer", "quarantine.overdue", true, null],
  ]);
});
