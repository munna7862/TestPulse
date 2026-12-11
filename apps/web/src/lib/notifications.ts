import {
  MarkNotificationsReadResponseSchema,
  NotificationListResponseSchema,
  type NotificationListResponse,
} from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();
export const NOTIFICATION_PAGE_SIZE = 10;
export const notificationsQueryKey = ["notifications", "bell"] as const;

export function readNotifications(signal?: AbortSignal): Promise<NotificationListResponse> {
  return request({
    path: `/api/v1/notifications?limit=${NOTIFICATION_PAGE_SIZE}`,
    schema: NotificationListResponseSchema,
    parseEnvelope: true,
    ...(signal ? { signal } : {}),
  });
}

export async function markNotificationRead(id: string): Promise<number> {
  const response = await request({
    path: "/api/v1/notifications/read",
    method: "POST",
    body: { ids: [id] },
    schema: MarkNotificationsReadResponseSchema,
    parseEnvelope: true,
  });
  return response.data.updated;
}

export async function markAllNotificationsRead(): Promise<number> {
  const response = await request({
    path: "/api/v1/notifications/read-all",
    method: "POST",
    body: {},
    schema: MarkNotificationsReadResponseSchema,
    parseEnvelope: true,
  });
  return response.data.updated;
}

/** The badge shows at most "9+" so it fits the bell. */
export function unreadBadgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

export function notificationBellLabel(count: number): string {
  return count > 0 ? `Notifications, ${count} unread` : "Notifications";
}

/** A short, plain age such as "just now", "5 min ago", "3 h ago" or "2 d ago". */
export function notificationAge(createdAt: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(createdAt)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/** Only in-app paths are followed, so a stored link can never send the user to another site. */
export function safeNotificationHref(linkPath: string): string | null {
  return linkPath.startsWith("/") && !linkPath.startsWith("//") && !linkPath.includes("\\") ? linkPath : null;
}
