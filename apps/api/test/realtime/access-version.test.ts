import type { PrismaClient } from "@testpulse/db";
import { describe, expect, it, vi } from "vitest";
import { OrgService } from "../../src/modules/orgs/orgs.service";
import type { TenantRequestContext } from "../../src/plugins/tenant-context";

const { tenantDb } = vi.hoisted(() => ({ tenantDb: vi.fn() }));
vi.mock("@testpulse/db", () => ({ createTenantDb: tenantDb }));

const owner = { orgId: "org", userId: "owner", role: "OWNER", minRole: "OWNER" } satisfies TenantRequestContext;
const memberId = "4d72f905-7576-45ff-9c52-7e2f3c3783db";

type OrgUpdate = {
  where: { deletedAt: Date | null };
  data: { deletedAt?: Date; realtimeAccessVersion?: { increment: number } };
};

function fixture() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: owner.orgId }]),
    organization: {
      updateMany: vi.fn<(args: OrgUpdate) => Promise<{ count: number }>>().mockResolvedValue({ count: 1 }),
    },
    auditEvent: { create: vi.fn().mockResolvedValue({}) },
    orgMember: {
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue({
        role: "MEMBER",
        userId: memberId,
        createdAt: new Date(0),
        user: { name: "Member", email: "member@example.test" },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const $transaction = vi.fn(async (action: (value: typeof tx) => Promise<unknown>) => action(tx));
  tenantDb.mockReset().mockReturnValue({ $transaction });
  return { tx, service: new OrgService({} as PrismaClient, undefined) };
}

describe("realtime access version", () => {
  it("increments inside the tenant transaction when a member is removed or downgraded", async () => {
    for (const action of ["remove", "downgrade"] as const) {
      const { service, tx } = fixture();
      if (action === "remove") await service.removeMember(owner, memberId);
      else await service.changeMemberRole(owner, memberId, "VIEWER");
      expect(tx.organization.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { deletedAt: null },
        data: { realtimeAccessVersion: { increment: 1 } },
      });
      expect(tenantDb).toHaveBeenCalledExactlyOnceWith(expect.anything(), owner);
    }
  });

  it("does not increment on a promotion, unchanged role, or failed mutation", async () => {
    const { service, tx } = fixture();
    await service.changeMemberRole(owner, memberId, "ADMIN");
    await service.changeMemberRole(owner, memberId, "MEMBER");
    tx.orgMember.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.removeMember(owner, memberId)).rejects.toThrow("role changed");
    expect(tx.organization.updateMany).not.toHaveBeenCalled();
  });

  it("increments when organization access is closed", async () => {
    const { service, tx } = fixture();
    await service.softDelete(owner);
    expect(tx.organization.updateMany).toHaveBeenCalledTimes(1);
    const update = tx.organization.updateMany.mock.calls[0]?.[0];
    expect(update?.where.deletedAt).toBeNull();
    expect(update?.data.deletedAt).toBeInstanceOf(Date);
    expect(update?.data.realtimeAccessVersion).toEqual({ increment: 1 });
  });
});
