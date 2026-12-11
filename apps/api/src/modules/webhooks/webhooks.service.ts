import crypto from "node:crypto";
import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  type CreatedWebhook,
  type CreateWebhookBody,
  MAX_WEBHOOKS_PER_PROJECT,
  rolesAtLeast,
  type UpdateWebhookBody,
  type Webhook,
  type WebhookEventPayload,
  WebhookEventTypeSchema,
} from "@testpulse/shared";
import { z } from "zod";
import { ApiError } from "../../lib/api-error";
import { encryptSecret } from "../../lib/secret-box";
import { projectIdOf, type TenantRequestContext } from "../../plugins/tenant-context";
import { recordAuditEvent } from "../audit";
import { isBlockedWebhookHost } from "./webhook-url";

const NOT_FOUND = "Webhook not found.";
const PROJECT_NOT_FOUND = "Project not found.";

const WEBHOOK_SELECT = {
  id: true,
  projectId: true,
  url: true,
  events: true,
  active: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
} as const;

interface WebhookRow {
  id: string;
  projectId: string;
  url: string;
  events: string[];
  active: boolean;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

type TenantTx = Parameters<Parameters<ReturnType<typeof createTenantDb>["$transaction"]>[0]>[0];

function toWebhook(row: WebhookRow): Webhook {
  return {
    ...row,
    // Unknown stored types (a type removed later) are left out rather than failing the whole list.
    events: row.events.flatMap((event) => {
      const parsed = WebhookEventTypeSchema.safeParse(event);
      return parsed.success ? [parsed.data] : [];
    }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** `whsec_` and 32 random bytes in base64url. */
export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(32).toString("base64url")}`;
}

function assertAllowedUrl(url: string | undefined): void {
  if (url !== undefined && isBlockedWebhookHost(url)) {
    throw new ApiError(400, "Webhook URLs must point to a public host.", "VALIDATION_ERROR");
  }
}

export class WebhookService {
  constructor(
    private readonly db: PrismaClient,
    private readonly encryptionKey: Buffer | undefined,
  ) {}

  private key(): Buffer {
    if (!this.encryptionKey) throw new ApiError(503, "Webhooks are not set up on this server yet.");
    return this.encryptionKey;
  }

  /** Re-checks the live project and the caller's role inside the transaction (the route policy checked them first). */
  private async verify(tx: TenantTx, ctx: TenantRequestContext, projectId: string): Promise<void> {
    const project = await tx.project.findFirst({
      where: { id: projectId, deletedAt: null, org: { deletedAt: null } },
      select: { id: true },
    });
    if (!project) throw new ApiError(404, PROJECT_NOT_FOUND);
    const allowed = await tx.orgMember.count({
      where: { userId: ctx.userId, role: { in: rolesAtLeast(ctx.minRole) } },
    });
    if (allowed !== 1) throw new ApiError(403, "Your role does not allow this action.");
  }

  async list(ctx: TenantRequestContext): Promise<Webhook[]> {
    const rows = await createTenantDb(this.db, ctx).webhook.findMany({
      select: WEBHOOK_SELECT,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map(toWebhook);
  }

  async create(ctx: TenantRequestContext, body: CreateWebhookBody): Promise<CreatedWebhook> {
    assertAllowedUrl(body.url);
    const projectId = projectIdOf(ctx);
    const secret = generateWebhookSecret();
    const secretCiphertext = encryptSecret(this.key(), secret, `webhook:${projectId}`);
    const row = await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.verify(tx, ctx, projectId);
      if ((await tx.webhook.count()) >= MAX_WEBHOOKS_PER_PROJECT) {
        throw new ApiError(409, `A project can have at most ${MAX_WEBHOOKS_PER_PROJECT} webhooks.`, "CONFLICT");
      }
      const created = await tx.webhook.create({
        data: {
          projectId,
          url: body.url,
          events: body.events,
          active: body.active,
          secretCiphertext,
          createdById: ctx.userId,
        },
        select: WEBHOOK_SELECT,
      });
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        projectId,
        actorUserId: ctx.userId,
        action: "webhook.created",
        targetType: "webhook",
        targetId: created.id,
        metadata: { host: new URL(created.url).host, events: created.events.join(",") },
      });
      return created;
    });
    return { ...toWebhook(row), secret };
  }

  async update(ctx: TenantRequestContext, webhookId: string, body: UpdateWebhookBody): Promise<Webhook> {
    assertAllowedUrl(body.url);
    const projectId = projectIdOf(ctx);
    if (!z.uuid().safeParse(webhookId).success) throw new ApiError(404, NOT_FOUND);
    return createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.verify(tx, ctx, projectId);
      const updated = await tx.webhook.updateMany({
        where: { id: webhookId },
        data: {
          ...(body.url === undefined ? {} : { url: body.url }),
          ...(body.events === undefined ? {} : { events: body.events }),
          ...(body.active === undefined ? {} : { active: body.active }),
        },
      });
      if (updated.count !== 1) throw new ApiError(404, NOT_FOUND);
      const row = await tx.webhook.findFirst({ where: { id: webhookId }, select: WEBHOOK_SELECT });
      if (!row) throw new ApiError(404, NOT_FOUND);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        projectId,
        actorUserId: ctx.userId,
        action: "webhook.updated",
        targetType: "webhook",
        targetId: webhookId,
        metadata: { changed: Object.keys(body).sort().join(","), active: row.active },
      });
      return toWebhook(row);
    });
  }

  async remove(ctx: TenantRequestContext, webhookId: string): Promise<void> {
    const projectId = projectIdOf(ctx);
    if (!z.uuid().safeParse(webhookId).success) throw new ApiError(404, NOT_FOUND);
    await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.verify(tx, ctx, projectId);
      const deleted = await tx.webhook.deleteMany({ where: { id: webhookId } });
      if (deleted.count !== 1) throw new ApiError(404, NOT_FOUND);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        projectId,
        actorUserId: ctx.userId,
        action: "webhook.deleted",
        targetType: "webhook",
        targetId: webhookId,
      });
    });
  }

  /** Replaces the signing secret at once; the old secret stops verifying with the next delivery. */
  async rotateSecret(ctx: TenantRequestContext, webhookId: string): Promise<string> {
    const projectId = projectIdOf(ctx);
    if (!z.uuid().safeParse(webhookId).success) throw new ApiError(404, NOT_FOUND);
    const secret = generateWebhookSecret();
    const secretCiphertext = encryptSecret(this.key(), secret, `webhook:${projectId}`);
    await createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.verify(tx, ctx, projectId);
      const updated = await tx.webhook.updateMany({ where: { id: webhookId }, data: { secretCiphertext } });
      if (updated.count !== 1) throw new ApiError(404, NOT_FOUND);
      await recordAuditEvent(tx, {
        orgId: ctx.orgId,
        projectId,
        actorUserId: ctx.userId,
        action: "webhook.secret_rotated",
        targetType: "webhook",
        targetId: webhookId,
      });
    });
    return secret;
  }

  /**
   * Queues a signed `webhook.test` delivery to an active webhook. It goes through the same delivery path, so the
   * result shows up like any other delivery.
   */
  async sendTestEvent(ctx: TenantRequestContext, webhookId: string): Promise<{ deliveryId: string; eventId: string }> {
    const projectId = projectIdOf(ctx);
    if (!z.uuid().safeParse(webhookId).success) throw new ApiError(404, NOT_FOUND);
    this.key();
    return createTenantDb(this.db, ctx).$transaction(async (tx) => {
      await this.verify(tx, ctx, projectId);
      const webhook = await tx.webhook.findFirst({ where: { id: webhookId }, select: { active: true } });
      if (!webhook) throw new ApiError(404, NOT_FOUND);
      if (!webhook.active) throw new ApiError(409, "Turn the webhook on before sending a test event.");
      const eventId = crypto.randomUUID();
      const payload = {
        id: eventId,
        type: "webhook.test",
        createdAt: new Date().toISOString(),
        data: { projectId, webhookId, message: "This is a test event from TestPulse." },
      } satisfies WebhookEventPayload;
      const delivery = await tx.webhookDelivery.create({
        data: { projectId, webhookId, eventId, eventType: payload.type, payload },
        select: { id: true },
      });
      return { deliveryId: delivery.id, eventId };
    });
  }
}
