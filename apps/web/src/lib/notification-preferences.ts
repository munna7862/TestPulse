import {
  NotificationPreferencesResponseSchema,
  type NotificationChannel,
  type NotificationEventType,
  type NotificationPreference,
} from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

export const notificationPreferencesQueryKey = (projectId: string) => ["notification-preferences", projectId] as const;
export const notificationDefaultsQueryKey = (projectId: string) => ["notification-defaults", projectId] as const;

/** Plain names for each notification type, in the order the API lists them. */
export const NOTIFICATION_TYPE_LABELS: Record<NotificationEventType, { label: string; hint: string }> = {
  "quarantine.created": { label: "Quarantine assigned to me", hint: "A test is quarantined and assigned to you." },
  "quarantine.closed": {
    label: "My quarantine closed",
    hint: "A quarantine assigned to you is resolved or dismissed.",
  },
  "quarantine.sla_warning": { label: "SLA warning", hint: "A quarantine assigned to you is close to its due date." },
  "quarantine.sla_escalated": {
    label: "SLA reached",
    hint: "A quarantine reached its due date (assignee and admins).",
  },
  "quarantine.overdue": {
    label: "Quarantine overdue",
    hint: "A quarantine is past its due date (assignee and admins).",
  },
  "annotation.mentioned": { label: "Mentions", hint: "Someone mentions you in a comment." },
};

export const CHANNEL_LABELS: Record<NotificationChannel, string> = { IN_APP: "In app", EMAIL: "Email" };

type Collection = "notification-preferences" | "notification-defaults";

function readCollection(collection: Collection, projectId: string, signal?: AbortSignal) {
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/${collection}`,
    schema: NotificationPreferencesResponseSchema,
    parseEnvelope: true,
    ...(signal ? { signal } : {}),
  });
}

function saveCollection(collection: Collection, projectId: string, preferences: readonly NotificationPreference[]) {
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/${collection}`,
    method: "PUT",
    body: { preferences: preferences.map(({ eventType, channels }) => ({ eventType, channels })) },
    schema: NotificationPreferencesResponseSchema,
    parseEnvelope: true,
  });
}

/** The signed-in member's own channels in a project. */
export const readNotificationPreferences = (projectId: string, signal?: AbortSignal) =>
  readCollection("notification-preferences", projectId, signal);
export const saveNotificationPreferences = (projectId: string, preferences: readonly NotificationPreference[]) =>
  saveCollection("notification-preferences", projectId, preferences);

/** The project's defaults, which members without their own choice follow (changed by Admin+ only). */
export const readNotificationDefaults = (projectId: string, signal?: AbortSignal) =>
  readCollection("notification-defaults", projectId, signal);
export const saveNotificationDefaults = (projectId: string, preferences: readonly NotificationPreference[]) =>
  saveCollection("notification-defaults", projectId, preferences);

/** Turns one channel on or off for one type, keeping the API's channel order. */
export function toggleChannel(
  preferences: readonly NotificationPreference[],
  eventType: NotificationEventType,
  channel: NotificationChannel,
  on: boolean,
): NotificationPreference[] {
  return preferences.map((item) => {
    if (item.eventType !== eventType) return item;
    const wanted = new Set(item.channels);
    if (on) wanted.add(channel);
    else wanted.delete(channel);
    const channels = (["IN_APP", "EMAIL"] as const).filter((c) => wanted.has(c));
    return { ...item, channels, isDefault: false };
  });
}

/** The types whose channels differ from what was last saved, so a save sends only real changes. */
export function changedPreferences(
  saved: readonly NotificationPreference[],
  draft: readonly NotificationPreference[],
): NotificationPreference[] {
  const before = new Map(saved.map((item) => [item.eventType, item.channels.join()]));
  return draft.filter((item) => before.get(item.eventType) !== item.channels.join());
}
