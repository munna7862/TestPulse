import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { createProjectRoomAccess, resolveProjectRoomVersion } from "../../src/plugins/tenant-context";

const testDb = useTestDatabase();

it("[SC-RT-004] resolves one authorized room version and rejects foreign or deleted routing targets", async () => {
  const db = testDb.db;
  const org = await db.organization.create({ data: { name: "Realtime", slug: crypto.randomUUID() } });
  const other = await db.organization.create({ data: { name: "Other", slug: crypto.randomUUID() } });
  const project = await db.project.create({ data: { name: "Project", slug: "project", orgId: org.id } });
  const user = await db.user.create({ data: { name: "Viewer", email: `${crypto.randomUUID()}@example.test` } });
  await db.orgMember.create({ data: { userId: user.id, orgId: org.id, role: "VIEWER" } });
  const authorize = createProjectRoomAccess(db);

  await expect(authorize(user.id, project.id)).resolves.toEqual({
    projectId: project.id,
    orgId: org.id,
    role: "VIEWER",
    realtimeAccessVersion: 0,
  });
  await expect(resolveProjectRoomVersion(db, org.id, project.id)).resolves.toBe(0);
  await expect(resolveProjectRoomVersion(db, other.id, project.id)).resolves.toBeNull();

  await db.$transaction([
    db.orgMember.deleteMany({ where: { orgId: org.id, userId: user.id } }),
    db.organization.update({ where: { id: org.id }, data: { realtimeAccessVersion: { increment: 1 } } }),
  ]);
  await expect(authorize(user.id, project.id)).resolves.toBeNull();
  await expect(resolveProjectRoomVersion(db, org.id, project.id)).resolves.toBe(1);

  await db.project.update({ where: { id: project.id }, data: { deletedAt: new Date() } });
  await expect(resolveProjectRoomVersion(db, org.id, project.id)).resolves.toBeNull();
  await db.project.update({ where: { id: project.id }, data: { deletedAt: null } });
  await db.organization.update({ where: { id: org.id }, data: { deletedAt: new Date() } });
  await expect(resolveProjectRoomVersion(db, org.id, project.id)).resolves.toBeNull();
});
