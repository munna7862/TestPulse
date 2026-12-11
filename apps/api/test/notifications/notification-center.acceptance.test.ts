import { useTestDatabase } from "@testpulse/db/testing";
import type { NotificationListResponse } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
beforeAll(async () => {
  app = await createOrgTestApp(database.db);
});
afterAll(async () => {
  await app.close();
});

type Updated = { success: true; data: { updated: number } };
const titles = (body: NotificationListResponse) => body.data.map((n) => n.title);

const at = (minute: number) => new Date(Date.UTC(2026, 11, 11, 9, minute));

async function prepare(slug: string) {
  const { db } = database;
  const alice = await createUser(app, db, `${slug}-alice@example.test`);
  const bob = await createUser(app, db, `${slug}-bob@example.test`);
  const org = async (name: string) => {
    const row = await db.organization.create({ data: { name, slug: `${slug}-${name}` } });
    await db.orgMember.createMany({
      data: [
        { orgId: row.id, userId: alice.id, role: "MEMBER" },
        { orgId: row.id, userId: bob.id, role: "MEMBER" },
      ],
    });
    return row.id;
  };
  const acme = await org("acme");
  const beta = await org("beta");
  const notify = async (user: TestUser, orgId: string, minute: number, readAt: Date | null = null) =>
    (
      await db.notification.create({
        data: {
          orgId,
          userId: user.id,
          type: "quarantine.sla_warning",
          title: `Note ${minute}`,
          body: "Body",
          linkPath: "/o/acme",
          dedupeKey: `${slug}-${minute}:${user.id}`,
          createdAt: at(minute),
          readAt,
        },
      })
    ).id;
  return { db, alice, bob, acme, beta, notify };
}

it("[SC-NOT-010] lists only the user's own notifications, newest first, with filters and a cursor", async () => {
  const { db, alice, bob, acme, beta, notify } = await prepare("not-list");
  await notify(alice, acme, 1, at(2));
  await notify(alice, beta, 2);
  await notify(alice, acme, 3);
  await notify(bob, acme, 4);

  const first = await callAs(app, alice, "GET", "/api/v1/notifications?limit=2");
  expect(first.statusCode).toBe(200);
  const firstBody = first.json<NotificationListResponse>();
  expect(titles(firstBody)).toEqual(["Note 3", "Note 2"]);
  expect(firstBody.meta).toMatchObject({ limit: 2, unreadCount: 2 });
  const second = (
    await callAs(app, alice, "GET", `/api/v1/notifications?limit=2&cursor=${firstBody.meta.cursor ?? ""}`)
  ).json<NotificationListResponse>();
  expect(titles(second)).toEqual(["Note 1"]);
  expect(second.meta.cursor).toBeNull();

  const unreadAcme = (
    await callAs(app, alice, "GET", `/api/v1/notifications?orgId=${acme}&unread=true`)
  ).json<NotificationListResponse>();
  expect(titles(unreadAcme)).toEqual(["Note 3"]);
  expect(unreadAcme.meta.unreadCount).toBe(1);

  await db.orgMember.delete({ where: { orgId_userId: { orgId: beta, userId: alice.id } } });
  await db.organization.update({ where: { id: acme }, data: { deletedAt: at(5) } });
  const after = await callAs(app, alice, "GET", "/api/v1/notifications");
  expect(after.json<NotificationListResponse>()).toMatchObject({ data: [], meta: { unreadCount: 0 } });

  expect((await callAs(app, null, "GET", "/api/v1/notifications")).statusCode).toBe(401);
  expect((await callAs(app, alice, "GET", "/api/v1/notifications?cursor=not-a-cursor")).statusCode).toBe(400);
});

it("[SC-NOT-011] marks one or all of the user's own notifications read and never another user's", async () => {
  const { db, alice, bob, acme, beta, notify } = await prepare("not-read");
  const mine = await notify(alice, acme, 1);
  const other = await notify(alice, beta, 2);
  const third = await notify(alice, acme, 3);
  const bobs = await notify(bob, acme, 4);

  const read = await callAs(app, alice, "POST", "/api/v1/notifications/read", { ids: [mine, bobs] });
  expect(read.json<Updated>()).toEqual({ success: true, data: { updated: 1 } });
  const again = await callAs(app, alice, "POST", "/api/v1/notifications/read", { ids: [mine] });
  expect(again.json<Updated>().data.updated).toBe(0);
  expect((await db.notification.findUniqueOrThrow({ where: { id: bobs } })).readAt).toBeNull();

  const acmeOnly = await callAs(app, alice, "POST", "/api/v1/notifications/read-all", { orgId: acme });
  expect(acmeOnly.json<Updated>().data.updated).toBe(1);
  expect((await db.notification.findUniqueOrThrow({ where: { id: third } })).readAt).not.toBeNull();
  expect((await db.notification.findUniqueOrThrow({ where: { id: other } })).readAt).toBeNull();
  const all = await callAs(app, alice, "POST", "/api/v1/notifications/read-all", {});
  expect(all.json<Updated>().data.updated).toBe(1);
  expect((await db.notification.findUniqueOrThrow({ where: { id: bobs } })).readAt).toBeNull();

  const noOrigin = await app.inject({
    method: "POST",
    url: "/api/v1/notifications/read-all",
    cookies: { tp_access: bob.accessToken },
    payload: {},
  });
  expect(noOrigin.statusCode).toBe(403);
  expect((await callAs(app, bob, "POST", "/api/v1/notifications/read", { ids: [] })).statusCode).toBe(400);
  expect((await db.notification.findUniqueOrThrow({ where: { id: bobs } })).readAt).toBeNull();
});
