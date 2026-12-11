import { useTestDatabase } from "@testpulse/db/testing";
import type { NotificationPreference } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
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
const url = (projectId: string) => `/api/v1/projects/${projectId}/notification-preferences`;

async function prepare(slug: string) {
  const { db } = database;
  const alice = await createUser(app, db, `${slug}-alice@example.test`);
  const bob = await createUser(app, db, `${slug}-bob@example.test`);
  const outsider = await createUser(app, db, `${slug}-eve@example.test`);
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: alice.id, role: "VIEWER" },
      { orgId: org.id, userId: bob.id, role: "MEMBER" },
    ],
  });
  const web = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const api = await db.project.create({ data: { orgId: org.id, name: "Api", slug: "api" } });
  return { db, alice, bob, outsider, web, api };
}

it("[SC-NOT-020] lists every notification type with the default channels until the member chooses", async () => {
  const { alice, web } = await prepare("pref-defaults");
  const response = await callAs(app, alice, "GET", url(web.id));
  expect(response.statusCode).toBe(200);
  const body = response.json<Body>();
  expect(body.data.map((item) => item.eventType)).toEqual([
    "quarantine.created",
    "quarantine.closed",
    "quarantine.sla_warning",
    "quarantine.sla_escalated",
    "quarantine.overdue",
    "annotation.mentioned",
  ]);
  expect(body.data.every((item) => item.isDefault && item.channels.join() === "IN_APP,EMAIL")).toBe(true);
});

it("[SC-NOT-020] saves a member's own channels per project and type without touching anyone else's", async () => {
  const { db, alice, bob, web, api } = await prepare("pref-save");
  const saved = await callAs(app, alice, "PUT", url(web.id), {
    preferences: [
      { eventType: "quarantine.sla_warning", channels: ["IN_APP"] },
      { eventType: "annotation.mentioned", channels: ["EMAIL", "IN_APP"] },
      { eventType: "quarantine.closed", channels: [] },
    ],
  });
  expect(saved.statusCode).toBe(200);
  const byType = new Map(saved.json<Body>().data.map((item) => [item.eventType, item]));
  expect(byType.get("quarantine.sla_warning")).toEqual({
    eventType: "quarantine.sla_warning",
    channels: ["IN_APP"],
    isDefault: false,
  });
  expect(byType.get("annotation.mentioned")?.channels).toEqual(["IN_APP", "EMAIL"]);
  expect(byType.get("quarantine.closed")?.channels).toEqual([]);
  expect(byType.get("quarantine.created")?.isDefault).toBe(true);

  // Saving again replaces only the listed type.
  const again = await callAs(app, alice, "PUT", url(web.id), {
    preferences: [{ eventType: "quarantine.sla_warning", channels: ["EMAIL"] }],
  });
  const afterAgain = new Map(again.json<Body>().data.map((item) => [item.eventType, item.channels]));
  expect(afterAgain.get("quarantine.sla_warning")).toEqual(["EMAIL"]);
  expect(afterAgain.get("quarantine.closed")).toEqual([]);

  const otherProject = (await callAs(app, alice, "GET", url(api.id))).json<Body>();
  expect(otherProject.data.every((item) => item.isDefault)).toBe(true);
  const otherMember = (await callAs(app, bob, "GET", url(web.id))).json<Body>();
  expect(otherMember.data.every((item) => item.isDefault)).toBe(true);
  expect(await db.notificationPreference.count({ where: { userId: alice.id } })).toBe(3);
});

it("[SC-NOT-020] refuses outsiders, deleted projects and malformed choices", async () => {
  const { db, alice, outsider, web, api } = await prepare("pref-refuse");
  expect((await callAs(app, outsider, "GET", url(web.id))).statusCode).toBe(404);
  expect(
    (
      await callAs(app, outsider, "PUT", url(web.id), {
        preferences: [{ eventType: "quarantine.created", channels: [] }],
      })
    ).statusCode,
  ).toBe(404);
  expect((await callAs(app, null, "GET", url(web.id))).statusCode).toBe(401);

  for (const payload of [
    { preferences: [] },
    { preferences: [{ eventType: "run.failed", channels: ["EMAIL"] }] },
    { preferences: [{ eventType: "quarantine.created", channels: ["EMAIL", "EMAIL"] }] },
    { preferences: [{ eventType: "quarantine.created", channels: ["SMS"] }] },
    {
      preferences: [
        { eventType: "quarantine.created", channels: [] },
        { eventType: "quarantine.created", channels: ["EMAIL"] },
      ],
    },
  ]) {
    expect((await callAs(app, alice, "PUT", url(web.id), payload)).statusCode).toBe(400);
  }

  await db.project.update({ where: { id: api.id }, data: { deletedAt: new Date() } });
  expect((await callAs(app, alice, "GET", url(api.id))).statusCode).toBe(404);
  expect(await db.notificationPreference.count({ where: { projectId: { in: [web.id, api.id] } } })).toBe(0);
});
