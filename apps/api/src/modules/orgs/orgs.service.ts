import { createTenantDb, type PrismaClient, type TenantTransaction } from "@testpulse/db";
import {
  type AssignableOrgRole,
  type CreateOrgBody,
  isRoleDowngrade,
  type Org,
  OrgIdSchema,
  type OrgMember,
  type OrgUsage,
  type OrgRole,
  PLAN_LIMITS,
  type PermissionAction,
  rolesAtLeast,
  rolesWithPermission,
  slugify,
} from "@testpulse/shared";
import { ApiError, isUniqueViolation } from "../../lib/api-error";
import type { TenantRequestContext } from "../../plugins/tenant-context";
import type { QueueClient } from "../../queues/registry";
import { recordAuditEvent } from "../audit";

/** Org domain error; the shared error handler maps its status to the envelope code. */
export class OrgError extends ApiError {
  constructor(statusCode: 400 | 403 | 404 | 409, message: string) {
    super(statusCode, message);
    this.name = "OrgError";
  }
}

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  planTier: Org["planTier"];
  createdAt: Date;
}

function toOrg(org: OrgRow, role: OrgRole): Org {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    planTier: org.planTier,
    role,
    createdAt: org.createdAt.toISOString(),
  };
}

/** Called under the live organization row lock held by membership mutations. */
async function bumpRealtimeAccessVersion(tx: Pick<TenantTransaction, "organization">): Promise<void> {
  const { count } = await tx.organization.updateMany({
    where: { deletedAt: null },
    data: { realtimeAccessVersion: { increment: 1 } },
  });
  if (count !== 1) throw new OrgError(409, "Organization access changed; try again.");
}

export class OrgService {
  constructor(
    private readonly db: PrismaClient,
    private readonly queueClient?: QueueClient,
    private readonly onEnqueueError?: (error: unknown) => void,
  ) {}

  /**
   * Creates the org and its single OWNER membership in one statement. The tenant does not exist yet, so this is
   * the one write that uses the system client (MODEL_SCOPE: Organization is created via systemDb).
   */
  async create(userId: string, body: CreateOrgBody): Promise<Org> {
    try {
      const org = await this.db.organization.create({
        data: {
          name: body.name,
          slug: body.slug ?? slugify(body.name),
          members: { create: { userId, role: "OWNER" } },
        },
      });
      return toOrg(org, "OWNER");
    } catch (error) {
      if (isUniqueViolation(error)) throw new OrgError(409, "That organization slug is already taken.");
      throw error;
    }
  }

  /**
   * The caller's own memberships across orgs. Keyed by the authenticated user, so it cannot use a tenant client
   * (ADR-006 amendment 1); it returns only rows where `userId` is the caller.
   */
  async listForUser(userId: string, slug?: string): Promise<Org[]> {
    const memberships = await this.db.orgMember.findMany({
      where: { userId, org: { deletedAt: null, ...(slug === undefined ? {} : { slug }) } },
      include: { org: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return memberships.map((membership) => toOrg(membership.org, membership.role));
  }

  async get(ctx: TenantRequestContext): Promise<Org> {
    const org = await createTenantDb(this.db, ctx).organization.findFirst({ where: { deletedAt: null } });
    if (!org) throw new OrgError(404, "Organization not found.");
    return toOrg(org, ctx.role);
  }

  /**
   * Plan limits and what counts against them now (FR-PLAN-02), read the same way the limits are enforced: the
   * run counter only for the current UTC month, members plus active invitations, and live projects.
   */
  async usage(ctx: TenantRequestContext, now: Date = new Date()): Promise<OrgUsage> {
    const db = createTenantDb(this.db, ctx);
    const org = await db.organization.findFirst({
      where: { deletedAt: null },
      select: { planTier: true, runQuotaMonth: true, runQuotaCount: true },
    });
    if (!org) throw new OrgError(404, "Organization not found.");
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const runsUsed = org.runQuotaMonth?.getTime() === periodStart.getTime() ? org.runQuotaCount : 0;
    const [memberCount, pendingCount, projectCount] = await Promise.all([
      db.orgMember.count(),
      db.invitation.count({ where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } } }),
      db.project.count({ where: { deletedAt: null } }),
    ]);
    const limits = PLAN_LIMITS[org.planTier];
    return {
      planTier: org.planTier,
      runs: {
        used: runsUsed,
        limit: limits.runsPerMonth,
        periodStart: periodStart.toISOString(),
        resetsAt: resetsAt.toISOString(),
      },
      members: { used: memberCount + pendingCount, limit: limits.membersPerOrg },
      projects: { used: projectCount, limit: limits.projectsPerOrg },
      retentionDays: limits.retentionDays,
    };
  }

  /**
   * Writes to the org row are conditional on the caller still holding the route's minimum role, so a role lost
   * between the tenant check and the write (a transfer, later a demotion) is not used.
   */
  private stillAllowed(ctx: TenantRequestContext) {
    return { deletedAt: null, members: { some: { userId: ctx.userId, role: { in: rolesAtLeast(ctx.minRole) } } } };
  }

  /** 403 while the org is live (the caller's role changed), 404 once it is gone. */
  private async refusal(
    ctx: TenantRequestContext,
    reader: Pick<ReturnType<typeof createTenantDb>, "organization"> = createTenantDb(this.db, ctx),
  ): Promise<OrgError> {
    const live = await reader.organization.count({ where: { deletedAt: null } });
    return live === 1
      ? new OrgError(403, "Your role does not allow this action.")
      : new OrgError(404, "Organization not found.");
  }

  async rename(ctx: TenantRequestContext, name: string): Promise<Org> {
    const { count } = await createTenantDb(this.db, ctx).organization.updateMany({
      where: this.stillAllowed(ctx),
      data: { name },
    });
    if (count !== 1) throw await this.refusal(ctx);
    return this.get(ctx);
  }

  /** Soft delete: every org route returns 404 from now on; the purge job (S-003) removes the data. */
  async softDelete(ctx: TenantRequestContext): Promise<void> {
    await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      const { count } = await tx.organization.updateMany({
        where: this.stillAllowed(ctx),
        data: { deletedAt: new Date(), realtimeAccessVersion: { increment: 1 } },
      });
      if (count !== 1) throw await this.refusal(ctx, tx);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: "org.deleted",
        targetType: "organization",
        targetId: ctx.orgId,
      });
    });
    if (this.queueClient) {
      try {
        await this.queueClient.enqueue("tenant.purge-org", { orgId: ctx.orgId }, { jobId: `purge-org_${ctx.orgId}` });
      } catch (error) {
        // Sweep job catches up if Redis is temporarily unreachable (master plan §4.4).
        this.onEnqueueError?.(error);
      }
    }
  }

  async listMembers(ctx: TenantRequestContext): Promise<OrgMember[]> {
    const members = await createTenantDb(this.db, ctx).orgMember.findMany({
      include: { user: { select: { name: true, email: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return members.map((member) => ({
      userId: member.userId,
      name: member.user.name,
      email: member.user.email,
      role: member.role,
      joinedAt: member.createdAt.toISOString(),
    }));
  }

  /**
   * Owner → Admin and Admin → Owner in one transaction. Locks the live Organization row first so concurrent
   * soft-deletes and concurrent transfers serialize cleanly (`deletedAt IS NULL`), then atomically swaps roles.
   */
  async transferOwnership(ctx: TenantRequestContext, targetUserId: string): Promise<Org> {
    if (targetUserId === ctx.userId) {
      throw new OrgError(400, "Ownership can only be transferred to another member who is an Admin.");
    }
    await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      const lockedOrg = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Organization" WHERE "id" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE`;
      if (lockedOrg.length !== 1) throw new OrgError(404, "Organization not found.");

      const demoted = await tx.orgMember.updateMany({
        where: { userId: ctx.userId, role: "OWNER" },
        data: { role: "ADMIN" },
      });
      if (demoted.count !== 1) throw new OrgError(403, "Your role does not allow this action.");

      const target = await tx.orgMember.findFirst({ where: { userId: targetUserId }, select: { role: true } });
      if (!target) throw new OrgError(404, "Member not found.");
      if (target.role !== "ADMIN") {
        throw new OrgError(400, "Ownership can only be transferred to another member who is an Admin.");
      }

      const promoted = await tx.orgMember.updateMany({
        where: { userId: targetUserId, role: "ADMIN" },
        data: { role: "OWNER" },
      });
      if (promoted.count !== 1) {
        const latest = await tx.orgMember.findFirst({ where: { userId: targetUserId }, select: { role: true } });
        if (!latest) throw new OrgError(404, "Member not found.");
        if (latest.role !== "ADMIN") {
          throw new OrgError(400, "Ownership can only be transferred to another member who is an Admin.");
        }
        throw new OrgError(409, "The member's role changed; try again.");
      }
      await bumpRealtimeAccessVersion(tx);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: "org.ownership_transferred",
        targetType: "organization",
        targetId: ctx.orgId,
        metadata: { previousOwnerId: ctx.userId, newOwnerId: targetUserId },
      });
    });
    return this.get({ ...ctx, role: "ADMIN" });
  }

  private async requireLiveOrgAndRole(
    tx: Pick<ReturnType<typeof createTenantDb>, "$queryRaw" | "orgMember">,
    ctx: TenantRequestContext,
    action?: PermissionAction,
  ): Promise<void> {
    const lockedOrg = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Organization" WHERE "id" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (lockedOrg.length !== 1) throw new OrgError(404, "Organization not found.");
    if (!action) return;
    const allowed = await tx.orgMember.count({
      where: { userId: ctx.userId, role: { in: [...rolesWithPermission(action)] } },
    });
    if (allowed !== 1) throw new OrgError(403, "Your role does not allow this action.");
  }

  private async enqueueAccessChanged(
    orgId: string,
    userId: string,
    reason: "removed" | "left" | "role_changed",
    previousRole: OrgRole,
    newRole: OrgRole | null,
  ): Promise<void> {
    if (!this.queueClient) return;
    try {
      await this.queueClient.enqueue("member.access_changed", { orgId, userId, reason, previousRole, newRole });
    } catch (error) {
      this.onEnqueueError?.(error);
    }
  }

  /**
   * Changes a non-Owner member's role among ADMIN | MEMBER | VIEWER. Re-checks caller permissions inside the
   * transaction and emits `member.access_changed` after commit on privilege downgrades.
   */
  async changeMemberRole(
    ctx: TenantRequestContext,
    targetUserId: string,
    newRole: AssignableOrgRole,
  ): Promise<OrgMember> {
    if (targetUserId === ctx.userId) {
      throw new OrgError(400, "You cannot change your own role.");
    }
    if (!OrgIdSchema.safeParse(targetUserId).success) {
      throw new OrgError(404, "Member not found.");
    }

    const result = await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.requireLiveOrgAndRole(tx, ctx, "member.changeRole");
      const target = await tx.orgMember.findFirst({
        where: { userId: targetUserId },
        include: { user: { select: { name: true, email: true } } },
      });
      if (!target) throw new OrgError(404, "Member not found.");
      if (target.role === "OWNER") {
        throw new OrgError(403, "The Owner's role can only be changed by transferring ownership.");
      }

      const updated = await tx.orgMember.updateMany({
        where: { userId: targetUserId, role: { not: "OWNER" } },
        data: { role: newRole },
      });
      if (updated.count !== 1) throw new OrgError(409, "The member's role changed; try again.");

      if (isRoleDowngrade(target.role, newRole)) await bumpRealtimeAccessVersion(tx);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: "member.role_changed",
        targetType: "org_member",
        targetId: targetUserId,
        metadata: { previousRole: target.role, newRole },
      });

      return {
        previousRole: target.role,
        member: {
          userId: target.userId,
          name: target.user.name,
          email: target.user.email,
          role: newRole,
          joinedAt: target.createdAt.toISOString(),
        },
      };
    });

    if (isRoleDowngrade(result.previousRole, newRole)) {
      await this.enqueueAccessChanged(ctx.orgId, targetUserId, "role_changed", result.previousRole, newRole);
    }
    return result.member;
  }

  /**
   * Removes another non-Owner member or allows a non-Owner member to leave the organization (self-leave).
   * Enqueues `member.access_changed` after commit so real-time rooms can evict the user (P05-S01).
   */
  async removeMember(ctx: TenantRequestContext, targetUserId: string): Promise<void> {
    if (!OrgIdSchema.safeParse(targetUserId).success) {
      throw new OrgError(404, "Member not found.");
    }
    const isSelf = targetUserId === ctx.userId;

    const previousRole = await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.requireLiveOrgAndRole(tx, ctx, isSelf ? undefined : "member.remove");
      const target = await tx.orgMember.findFirst({ where: { userId: targetUserId }, select: { role: true } });
      if (!target) throw new OrgError(404, "Member not found.");
      if (target.role === "OWNER") {
        throw new OrgError(
          403,
          isSelf
            ? "Transfer ownership before leaving the organization."
            : "The Owner cannot be removed from the organization.",
        );
      }

      const deleted = await tx.orgMember.deleteMany({
        where: { userId: targetUserId, role: { not: "OWNER" } },
      });
      if (deleted.count !== 1) throw new OrgError(409, "The member's role changed; try again.");
      await bumpRealtimeAccessVersion(tx);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: isSelf ? "member.left" : "member.removed",
        targetType: "org_member",
        targetId: targetUserId,
        metadata: { previousRole: target.role },
      });
      return target.role;
    });

    await this.enqueueAccessChanged(ctx.orgId, targetUserId, isSelf ? "left" : "removed", previousRole, null);
  }
}
