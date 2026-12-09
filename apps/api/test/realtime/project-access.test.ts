import type { PrismaClient } from "@testpulse/db";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { resolveProjectAccess } from "../../src/plugins/tenant-context";

const projectId = "4adbb55e-6514-430e-a862-26c0721889dd";
const orgId = "8740563a-03f5-4dba-9580-ff410161bcf6";
const userId = "4d72f905-7576-45ff-9c52-7e2f3c3783db";

function fixture() {
  const findFirst = vi.fn();
  const db = { orgMember: { findFirst } } as unknown as Pick<PrismaClient, "orgMember">;
  return { db, findFirst };
}

describe("shared project authorization", () => {
  it("looks up only the signed-in user's membership in a live project and organization", async () => {
    const { db, findFirst } = fixture();
    findFirst.mockResolvedValue({ orgId, role: "VIEWER" });
    await expect(
      resolveProjectAccess(db, { projectId, orgId: "other", userId: "other" }, userId, "project.read"),
    ).resolves.toEqual({ kind: "allowed", membership: { orgId, projectId, role: "VIEWER" } });
    expect(findFirst).toHaveBeenCalledExactlyOnceWith({
      where: { userId, org: { deletedAt: null, projects: { some: { id: projectId, deletedAt: null } } } },
      select: { role: true, orgId: true },
    });
  });

  it("maps omitted, malformed, foreign or missing projects to the same not-found decision", async () => {
    const { db, findFirst } = fixture();
    findFirst.mockResolvedValue(null);
    for (const params of [undefined, {}, { projectId: "invalid" }, { projectId: "\0" }, { projectId }]) {
      await expect(resolveProjectAccess(db, params, userId, "project.read")).resolves.toEqual({ kind: "not_found" });
    }
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it("rechecks permission every time, including after role changes or revoked membership", async () => {
    const { db, findFirst } = fixture();
    findFirst
      .mockResolvedValueOnce({ orgId, role: "ADMIN" })
      .mockResolvedValueOnce({ orgId, role: "VIEWER" })
      .mockResolvedValueOnce(null);
    const authorize = () => resolveProjectAccess(db, { projectId }, userId, "project.delete");
    await expect(authorize()).resolves.toMatchObject({ kind: "allowed" });
    await expect(authorize()).resolves.toEqual({ kind: "forbidden" });
    await expect(authorize()).resolves.toEqual({ kind: "not_found" });
  });

  it("does not turn a database failure into an allowed decision", async () => {
    const { db, findFirst } = fixture();
    findFirst.mockRejectedValue(new Error("database unavailable"));
    await expect(resolveProjectAccess(db, { projectId }, userId, "project.read")).rejects.toThrow(
      "database unavailable",
    );
  });
});

it("preserves REST's 404 for missing membership and 403 for insufficient project role", async () => {
  const env = loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: "https://dashboard.testpulse.test" });
  const { db, findFirst } = fixture();
  const session = {
    id: "session",
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: { id: userId, deletedAt: null, emailVerifiedAt: new Date() },
  };
  const app = await buildApp({
    db: { ...db, session: { findUnique: vi.fn().mockResolvedValue(session) } } as unknown as PrismaClient,
    env,
    logger: false,
  });
  try {
    const access = app.jwt.sign({ sub: userId, sid: session.id });
    const request = () =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/projects/${projectId}`,
        headers: { cookie: `tp_access=${access}`, origin: env.WEB_ORIGIN },
        payload: { name: "Updated name" },
      });
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ orgId, role: "VIEWER" });
    const missing = await request();
    const forbidden = await request();
    expect(missing.statusCode).toBe(404);
    expect(missing.json<{ error: { message: string } }>().error.message).toBe("Project not found.");
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json<{ error: { message: string } }>().error.message).toBe(
      "Your role does not allow this action.",
    );
  } finally {
    await app.close();
  }
});
