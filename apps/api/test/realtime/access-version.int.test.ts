import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { OrgService } from "../../src/modules/orgs/orgs.service";
import type { TenantRequestContext } from "../../src/plugins/tenant-context";

const testDb = useTestDatabase();

it("persists each concurrent membership revocation without losing a version increment", async () => {
  const db = testDb.db;
  const org = await db.organization.create({ data: { name: "Realtime", slug: crypto.randomUUID() } });
  const users = await Promise.all(
    ["Owner", "First", "Second"].map((name) =>
      db.user.create({ data: { name, email: `${crypto.randomUUID()}@example.test` } }),
    ),
  );
  const [owner, first, second] = users;
  if (!owner || !first || !second) throw new Error("Missing test users");
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: owner.id, role: "OWNER" },
      { orgId: org.id, userId: first.id, role: "MEMBER" },
      { orgId: org.id, userId: second.id, role: "MEMBER" },
    ],
  });
  const ctx = { orgId: org.id, userId: owner.id, role: "OWNER", minRole: "OWNER" } satisfies TenantRequestContext;
  const service = new OrgService(db);
  const version = async () =>
    (await db.organization.findUniqueOrThrow({ where: { id: org.id }, select: { realtimeAccessVersion: true } }))
      .realtimeAccessVersion;

  expect(await version()).toBe(0);
  await Promise.all([service.removeMember(ctx, first.id), service.changeMemberRole(ctx, second.id, "VIEWER")]);
  expect(await version()).toBe(2);
  await service.changeMemberRole(ctx, second.id, "ADMIN");
  expect(await version()).toBe(2);
  await service.transferOwnership(ctx, second.id);
  expect(await version()).toBe(3);
  await expect(service.removeMember(ctx, second.id)).rejects.toThrow();
  expect(await version()).toBe(3);
});
