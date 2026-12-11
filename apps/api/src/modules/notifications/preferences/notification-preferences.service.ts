import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  DEFAULT_NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENT_TYPES,
  type NotificationChannel,
  type NotificationPreference,
  type UpdateNotificationPreferencesBody,
} from "@testpulse/shared";
import { ApiError } from "../../../lib/api-error";

interface Scope {
  orgId: string;
  projectId: string;
  userId: string;
}

type TenantTx = Parameters<Parameters<ReturnType<typeof createTenantDb>["$transaction"]>[0]>[0];

const CHANNEL_ORDER: readonly NotificationChannel[] = ["IN_APP", "EMAIL"];

function ordered(channels: readonly NotificationChannel[]): NotificationChannel[] {
  return CHANNEL_ORDER.filter((channel) => channels.includes(channel));
}

async function assertActiveProject(tx: TenantTx, scope: Scope) {
  const project = await tx.project.findFirst({
    where: {
      id: scope.projectId,
      deletedAt: null,
      org: {
        id: scope.orgId,
        deletedAt: null,
        members: { some: { userId: scope.userId, user: { deletedAt: null } } },
      },
    },
    select: { id: true },
  });
  if (!project) throw new ApiError(404, "Project not found.", "NOT_FOUND");
}

async function projectDefaults(tx: TenantTx, projectId: string) {
  const rows = await tx.projectNotificationDefault.findMany({
    where: { projectId },
    select: { eventType: true, channels: true },
  });
  return new Map(rows.map((row) => [row.eventType, row.channels]));
}

/** The project's defaults for every type: its own choice where an admin set one, else the built-in defaults. */
async function readProjectDefaults(tx: TenantTx, projectId: string): Promise<NotificationPreference[]> {
  const chosen = await projectDefaults(tx, projectId);
  return NOTIFICATION_EVENT_TYPES.map((eventType) => {
    const channels = chosen.get(eventType);
    return channels
      ? { eventType, channels: ordered(channels), isDefault: false }
      : { eventType, channels: [...DEFAULT_NOTIFICATION_CHANNELS], isDefault: true };
  });
}

/** The member's channels for every type; `isDefault` types follow the project defaults. */
async function readOwn(tx: TenantTx, scope: Scope): Promise<NotificationPreference[]> {
  const [rows, defaults] = await Promise.all([
    tx.notificationPreference.findMany({
      where: { projectId: scope.projectId, userId: scope.userId },
      select: { eventType: true, channels: true },
    }),
    readProjectDefaults(tx, scope.projectId),
  ]);
  const chosen = new Map(rows.map((row) => [row.eventType, row.channels]));
  return defaults.map(({ eventType, channels: fallback }) => {
    const channels = chosen.get(eventType);
    return channels
      ? { eventType, channels: ordered(channels), isDefault: false }
      : { eventType, channels: fallback, isDefault: true };
  });
}

/** The signed-in member's channels for every notification type in this project, defaults filled in. */
export function readNotificationPreferences(db: PrismaClient, scope: Scope) {
  return createTenantDb(db, scope).$transaction(async (tx) => {
    await assertActiveProject(tx, scope);
    return { success: true as const, data: await readOwn(tx, scope) };
  });
}

/**
 * Saves the member's channels for the listed types and returns the full set. Only the caller's own rows change,
 * so the route needs read access to the project only. Replacing the rows keeps the write to tenant-scoped
 * operations (the tenant client bans `upsert`).
 */
export function updateNotificationPreferences(db: PrismaClient, scope: Scope, body: UpdateNotificationPreferencesBody) {
  return createTenantDb(db, scope).$transaction(async (tx) => {
    await assertActiveProject(tx, scope);
    const eventTypes = body.preferences.map((item) => item.eventType);
    await tx.notificationPreference.deleteMany({
      where: { projectId: scope.projectId, userId: scope.userId, eventType: { in: eventTypes } },
    });
    await tx.notificationPreference.createMany({
      data: body.preferences.map((item) => ({
        projectId: scope.projectId,
        userId: scope.userId,
        eventType: item.eventType,
        channels: ordered(item.channels),
      })),
    });
    return { success: true as const, data: await readOwn(tx, scope) };
  });
}

/** The project's notification defaults (any member may read them, so the settings page can show what applies). */
export function readNotificationDefaults(db: PrismaClient, scope: Scope) {
  return createTenantDb(db, scope).$transaction(async (tx) => {
    await assertActiveProject(tx, scope);
    return { success: true as const, data: await readProjectDefaults(tx, scope.projectId) };
  });
}

/** Sets the project's defaults for the listed types (Admin+, enforced by the route policy). */
export function updateNotificationDefaults(db: PrismaClient, scope: Scope, body: UpdateNotificationPreferencesBody) {
  return createTenantDb(db, scope).$transaction(async (tx) => {
    await assertActiveProject(tx, scope);
    await tx.projectNotificationDefault.deleteMany({
      where: { projectId: scope.projectId, eventType: { in: body.preferences.map((item) => item.eventType) } },
    });
    await tx.projectNotificationDefault.createMany({
      data: body.preferences.map((item) => ({
        projectId: scope.projectId,
        eventType: item.eventType,
        channels: ordered(item.channels),
      })),
    });
    return { success: true as const, data: await readProjectDefaults(tx, scope.projectId) };
  });
}
