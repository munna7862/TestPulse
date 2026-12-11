import {
  NotificationPreferencesResponseSchema,
  type NotificationChannel,
  type NotificationEventType,
  type NotificationPreference,
} from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

export const notificationPreferencesQueryKey = (projectId: string) => ["notification-preferences", projectId] as const;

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

export function readNotificationPreferences(projectId: string, signal?: AbortSignal) {
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/notification-preferences`,
    schema: NotificationPreferencesResponseSchema,
    parseEnvelope: true,
    ...(signal ? { signal } : {}),
  });
}

export function saveNotificationPreferences(projectId: string, preferences: readonly NotificationPreference[]) {
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/notification-preferences`,
    method: "PUT",
    body: { preferences: preferences.map(({ eventType, channels }) => ({ eventType, channels })) },
    schema: NotificationPreferencesResponseSchema,
    parseEnvelope: true,
  });
}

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
